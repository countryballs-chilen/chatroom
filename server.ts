import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import dotenv from 'dotenv';
import express from 'express';
import type { Request, Response, NextFunction } from 'express';
import { WebSocketServer, WebSocket } from 'ws';
import type {
  ChatMessage,
  ChatServer,
  FriendRequest,
  PublicUser,
} from './src/types.ts';

dotenv.config();

const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';

const DATA_DIR = path.resolve(process.cwd(), '.data');
const MEDIA_DIR = path.resolve(DATA_DIR, 'media');
const DB_PATH = path.resolve(DATA_DIR, 'store.json');

fs.mkdirSync(MEDIA_DIR, { recursive: true });

// Ephemeral fallback signing key if SESSION_SECRET env var is not configured
const RUNTIME_SESSION_SECRET = crypto.randomBytes(32).toString('hex');
function getSessionSecret(): string {
  return process.env.SESSION_SECRET && process.env.SESSION_SECRET.length >= 16
    ? process.env.SESSION_SECRET
    : RUNTIME_SESSION_SECRET;
}

interface StoredUser {
  id: string;
  username: string;
  usernameLower: string;
  displayName: string;
  email?: string;
  emailLower?: string;
  friendCode: string;
  passwordHash: string;
  passwordSalt: string;
  avatarColor: string;
  avatarUrl?: string | null;
  bio: string;
  friendIds: string[];
  createdAt: string;
  lastSeenAt: string;
}

interface StoreState {
  users: StoredUser[];
  friendRequests: FriendRequest[];
  servers: ChatServer[];
  messages: ChatMessage[];
}

const AVATAR_PALETTE = [
  '#3B82F6',
  '#10B981',
  '#F59E0B',
  '#EC4899',
  '#8B5CF6',
  '#06B6D4',
  '#F97316',
  '#14B8A6',
];

const ALLOWED_IMAGE_MIMES: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
};

const ALLOWED_AUDIO_MIMES: Record<string, string> = {
  'audio/webm': 'webm',
  'audio/ogg': 'ogg',
  'audio/mp4': 'm4a',
  'audio/x-m4a': 'm4a',
  'audio/mpeg': 'mp3',
  'audio/wav': 'wav',
};

const MAX_IMAGE_BYTES = 3 * 1024 * 1024; // 3 MB
const MAX_AUDIO_BYTES = 5 * 1024 * 1024; // 5 MB
const DM_IMAGE_LIMIT = 20;
const ALLOWED_SERVER_IMAGE_LIMITS = new Set([5, 10, 20, 50]);

function loadStore(): StoreState {
  if (!fs.existsSync(DB_PATH)) {
    return { users: [], friendRequests: [], servers: [], messages: [] };
  }
  try {
    const raw = fs.readFileSync(DB_PATH, 'utf8');
    const parsed = JSON.parse(raw) as Partial<StoreState>;
    return {
      users: Array.isArray(parsed.users) ? parsed.users : [],
      friendRequests: Array.isArray(parsed.friendRequests)
        ? parsed.friendRequests
        : [],
      servers: Array.isArray(parsed.servers) ? parsed.servers : [],
      messages: Array.isArray(parsed.messages) ? parsed.messages : [],
    };
  } catch {
    return { users: [], friendRequests: [], servers: [], messages: [] };
  }
}

let store: StoreState = loadStore();

function saveStore(): void {
  const tempPath = `${DB_PATH}.tmp`;
  fs.writeFileSync(tempPath, JSON.stringify(store, null, 2), 'utf8');
  fs.renameSync(tempPath, DB_PATH);
}

// Active WebSocket connections mapped by userId
const activeSockets = new Map<string, Set<WebSocket>>();

function isUserOnline(userId: string): boolean {
  const set = activeSockets.get(userId);
  return Boolean(set && set.size > 0);
}

function toPublicUser(user: StoredUser): PublicUser {
  return {
    id: user.id,
    username: user.username,
    displayName: user.displayName || user.username,
    friendCode: user.friendCode,
    avatarColor: user.avatarColor,
    avatarUrl: user.avatarUrl || null,
    bio: user.bio,
    online: isUserOnline(user.id),
    createdAt: user.createdAt,
    lastSeenAt: user.lastSeenAt,
  };
}

function enrichServer(server: ChatServer): ChatServer {
  const members = server.memberIds
    .map((id) => store.users.find((u) => u.id === id))
    .filter((u): u is StoredUser => Boolean(u))
    .map(toPublicUser);
  return {
    ...server,
    members,
  };
}

function getDmChannelId(userA: string, userB: string): string {
  return userA < userB ? `dm:${userA}:${userB}` : `dm:${userB}:${userA}`;
}

function parseDmParticipants(channelId: string): [string, string] | null {
  if (!channelId.startsWith('dm:')) return null;
  const parts = channelId.split(':');
  if (parts.length !== 3 || !parts[1] || !parts[2]) return null;
  return [parts[1], parts[2]];
}

function hashPassword(password: string, salt: string): string {
  return crypto.scryptSync(password, salt, 64).toString('hex');
}

function verifyPassword(
  password: string,
  salt: string,
  expectedHash: string
): boolean {
  const computed = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(expectedHash, 'hex');
  if (computed.length !== expected.length) return false;
  return crypto.timingSafeEqual(computed, expected);
}

function createSessionToken(userId: string): string {
  const exp = Date.now() + 1000 * 60 * 60 * 24 * 14; // 14 days
  const payload = Buffer.from(JSON.stringify({ uid: userId, exp })).toString(
    'base64url'
  );
  const sig = crypto
    .createHmac('sha256', getSessionSecret())
    .update(payload)
    .digest('base64url');
  return `${payload}.${sig}`;
}

function verifySessionToken(token: string): string | null {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payload, sig] = parts;
  if (!payload || !sig) return null;
  const expectedSig = crypto
    .createHmac('sha256', getSessionSecret())
    .update(payload)
    .digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length) return null;
  if (!crypto.timingSafeEqual(sigBuf, expBuf)) return null;
  try {
    const decoded = JSON.parse(
      Buffer.from(payload, 'base64url').toString('utf8')
    ) as { uid?: string; exp?: number };
    if (!decoded.uid || !decoded.exp || decoded.exp < Date.now()) return null;
    const userExists = store.users.some((u) => u.id === decoded.uid);
    return userExists ? decoded.uid : null;
  } catch {
    return null;
  }
}

function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) {
      try {
        out[key] = decodeURIComponent(val);
      } catch {
        out[key] = val;
      }
    }
  }
  return out;
}

const SESSION_COOKIE = 'chatroom_sid';

function setSessionCookie(req: Request, res: Response, token: string): void {
  const forwardedProto = String(req.headers['x-forwarded-proto'] || '');
  const host = String(req.headers.host || '');
  const isHttps = req.secure || forwardedProto.includes('https');
  const isLocalhost =
    host.startsWith('localhost') || host.startsWith('127.0.0.1');

  const attrs = [
    `${SESSION_COOKIE}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    `Max-Age=${60 * 60 * 24 * 14}`,
  ];
  if (isHttps) {
    attrs.push('Secure', 'SameSite=None', 'Partitioned');
  } else if (isLocalhost) {
    attrs.push('SameSite=Lax');
  } else {
    attrs.push('SameSite=Lax');
  }
  res.setHeader('Set-Cookie', attrs.join('; '));
}

function clearSessionCookie(req: Request, res: Response): void {
  const forwardedProto = String(req.headers['x-forwarded-proto'] || '');
  const isHttps = req.secure || forwardedProto.includes('https');
  const attrs = [`${SESSION_COOKIE}=`, 'Path=/', 'HttpOnly', 'Max-Age=0'];
  if (isHttps) {
    attrs.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    attrs.push('SameSite=Lax');
  }
  res.setHeader('Set-Cookie', attrs.join('; '));
}

interface AuthedRequest extends Request {
  userId?: string;
}

function verifyMutationCsrf(req: Request): boolean {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return true;
  if (req.headers.authorization?.startsWith('Bearer ')) return true;
  if (req.headers['x-requested-with'] === 'ChatRoom') return true;
  const origin = req.headers.origin;
  const host = req.headers['x-forwarded-host'] || req.headers.host;
  if (origin && host) {
    try {
      const originHost = new URL(origin).host;
      if (originHost === host) return true;
    } catch {
      return false;
    }
  }
  return false;
}

function requireAuth(
  req: AuthedRequest,
  res: Response,
  next: NextFunction
): void {
  const authHeader = req.headers.authorization;
  let token: string | undefined;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    token = authHeader.slice(7).trim();
  } else {
    const cookies = parseCookies(req.headers.cookie);
    token = cookies[SESSION_COOKIE];
    if (token && !verifyMutationCsrf(req)) {
      res.status(403).json({ error: 'Solicitud no autorizada (CSRF).' });
      return;
    }
  }

  const userId = token ? verifySessionToken(token) : null;
  if (!userId) {
    res.status(401).json({ error: 'Sesión inválida o expirada.' });
    return;
  }
  req.userId = userId;
  next();
}

function generateFriendCode(): string {
  for (let i = 0; i < 20; i++) {
    const code = `CR-${crypto.randomInt(1000, 9999)}`;
    if (!store.users.some((u) => u.friendCode === code)) return code;
  }
  return `CR-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
}

function generateInviteCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  for (let i = 0; i < 20; i++) {
    let code = 'SALA-';
    for (let j = 0; j < 4; j++) {
      code += chars[crypto.randomInt(0, chars.length)];
    }
    if (!store.servers.some((s) => s.inviteCode === code)) return code;
  }
  return `SALA-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
}

function sendToUsers(userIds: Iterable<string>, event: unknown): void {
  const payload = JSON.stringify(event);
  for (const uid of new Set(userIds)) {
    const sockets = activeSockets.get(uid);
    if (!sockets) continue;
    for (const ws of sockets) {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(payload);
      }
    }
  }
}

function broadcastAll(event: unknown): void {
  const payload = JSON.stringify(event);
  for (const sockets of activeSockets.values()) {
    for (const ws of sockets) {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(payload);
      }
    }
  }
}

function notifyPresence(userId: string): void {
  const user = store.users.find((u) => u.id === userId);
  if (!user) return;
  const targets = new Set<string>(user.friendIds);
  for (const srv of store.servers) {
    if (srv.memberIds.includes(userId)) {
      for (const m of srv.memberIds) {
        if (m !== userId) targets.add(m);
      }
    }
  }
  sendToUsers(targets, {
    type: 'presence:update',
    userId,
    online: isUserOnline(userId),
    lastSeenAt: user.lastSeenAt,
  });
}

function removeMediaFileIfLocal(mediaUrl?: string): void {
  if (!mediaUrl || !mediaUrl.startsWith('/api/media/')) return;
  const filename = mediaUrl.slice('/api/media/'.length);
  if (
    !/^[0-9a-f-]{36}\.(png|jpg|webp|gif|webm|ogg|m4a|mp3|wav)$/i.test(filename)
  ) {
    return;
  }
  const resolved = path.resolve(MEDIA_DIR, filename);
  if (!resolved.startsWith(MEDIA_DIR + path.sep)) return;
  try {
    if (fs.existsSync(resolved)) fs.unlinkSync(resolved);
  } catch {
    // ignore cleanup failure
  }
}

function buildBootstrap(userId: string) {
  const user = store.users.find((u) => u.id === userId);
  if (!user) return null;

  const friends = user.friendIds
    .map((id) => store.users.find((u) => u.id === id))
    .filter((u): u is StoredUser => Boolean(u))
    .map(toPublicUser);

  const incomingRequests = store.friendRequests
    .filter((r) => r.toUserId === userId && r.status === 'pending')
    .map((r) => {
      const fromUser = store.users.find((u) => u.id === r.fromUserId);
      return {
        ...r,
        fromUser: fromUser ? toPublicUser(fromUser) : undefined,
      };
    });

  const outgoingRequests = store.friendRequests
    .filter((r) => r.fromUserId === userId && r.status === 'pending')
    .map((r) => {
      const toUser = store.users.find((u) => u.id === r.toUserId);
      return {
        ...r,
        toUser: toUser ? toPublicUser(toUser) : undefined,
      };
    });

  const myServers = store.servers
    .filter((s) => s.memberIds.includes(userId))
    .map(enrichServer);

  const publicServers = store.servers
    .filter((s) => !s.isPrivate && !s.memberIds.includes(userId))
    .map(enrichServer);

  return {
    user: toPublicUser(user),
    friends,
    incomingRequests,
    outgoingRequests,
    myServers,
    publicServers,
  };
}

async function startServer(): Promise<void> {
  const app = express();
  app.set('trust proxy', 1);

  app.use(express.json({ limit: '10mb' }));

  // Auth routes
  app.post('/api/auth/register', (req: Request, res: Response) => {
    const rawUsername =
      typeof req.body?.username === 'string' ? req.body.username.trim() : '';
    const rawEmail =
      typeof req.body?.email === 'string' ? req.body.email.trim() : '';
    const password =
      typeof req.body?.password === 'string' ? req.body.password : '';
    const bio =
      typeof req.body?.bio === 'string'
        ? req.body.bio.trim().slice(0, 160)
        : '';

    if (rawUsername.length < 2 || rawUsername.length > 24) {
      res.status(400).json({
        error: 'El nombre de usuario debe tener entre 2 y 24 caracteres.',
      });
      return;
    }
    if (!/^[\p{L}\p{N}_ .-]+$/u.test(rawUsername)) {
      res.status(400).json({
        error: 'El nombre solo puede contener letras, números, espacios, _ o -.',
      });
      return;
    }
    if (rawEmail && !/^\S+@\S+\.\S+$/.test(rawEmail)) {
      res.status(400).json({ error: 'Escribe un correo válido.' });
      return;
    }
    if (password.length < 4 || password.length > 100) {
      res.status(400).json({
        error: 'La contraseña debe tener al menos 4 caracteres.',
      });
      return;
    }

    const lower = rawUsername.toLowerCase();
    if (store.users.some((u) => u.usernameLower === lower)) {
      res
        .status(409)
        .json({ error: 'Ese nombre de usuario ya está en uso.' });
      return;
    }

    const emailLower = rawEmail ? rawEmail.toLowerCase() : undefined;
    if (emailLower && store.users.some((u) => u.emailLower === emailLower)) {
      res
        .status(409)
        .json({ error: 'Ya existe una cuenta con ese correo.' });
      return;
    }

    const salt = crypto.randomBytes(16).toString('hex');
    const now = new Date().toISOString();
    const newUser: StoredUser = {
      id: crypto.randomUUID(),
      username: rawUsername,
      usernameLower: lower,
      displayName: rawUsername,
      email: rawEmail || undefined,
      emailLower,
      friendCode: generateFriendCode(),
      passwordHash: hashPassword(password, salt),
      passwordSalt: salt,
      avatarColor:
        AVATAR_PALETTE[crypto.randomInt(0, AVATAR_PALETTE.length)],
      avatarUrl: null,
      bio,
      friendIds: [],
      createdAt: now,
      lastSeenAt: now,
    };

    store.users.push(newUser);
    saveStore();

    const token = createSessionToken(newUser.id);
    setSessionCookie(req, res, token);
    res.status(201).json({
      user: toPublicUser(newUser),
      token,
    });
  });

  app.post('/api/auth/login', (req: Request, res: Response) => {
    const rawUsername =
      typeof req.body?.username === 'string' ? req.body.username.trim() : '';
    const password =
      typeof req.body?.password === 'string' ? req.body.password : '';

    if (!rawUsername || !password) {
      res
        .status(400)
        .json({ error: 'Ingresa tu correo, usuario o código y tu contraseña.' });
      return;
    }

    const lower = rawUsername.toLowerCase();
    const user = store.users.find(
      (u) =>
        u.usernameLower === lower ||
        u.emailLower === lower ||
        u.friendCode.toLowerCase() === lower
    );

    if (!user || !verifyPassword(password, user.passwordSalt, user.passwordHash)) {
      res
        .status(401)
        .json({ error: 'Credenciales o contraseña incorrectas.' });
      return;
    }

    user.lastSeenAt = new Date().toISOString();
    saveStore();

    const token = createSessionToken(user.id);
    setSessionCookie(req, res, token);
    res.json({
      user: toPublicUser(user),
      token,
    });
  });

  app.post('/api/auth/logout', (req: Request, res: Response) => {
    clearSessionCookie(req, res);
    res.json({ ok: true });
  });

  // Bootstrap state for authenticated user
  app.get('/api/bootstrap', requireAuth, (req: AuthedRequest, res: Response) => {
    const data = buildBootstrap(req.userId!);
    if (!data) {
      res.status(401).json({ error: 'Usuario no encontrado.' });
      return;
    }
    res.json(data);
  });

  app.patch('/api/profile', requireAuth, (req: AuthedRequest, res: Response) => {
    const user = store.users.find((u) => u.id === req.userId);
    if (!user) {
      res.status(404).json({ error: 'Usuario no encontrado.' });
      return;
    }
    if (typeof req.body?.displayName === 'string') {
      const dn = req.body.displayName.trim();
      if (dn.length < 1 || dn.length > 40) {
        res.status(400).json({
          error: 'El nombre visible debe tener entre 1 y 40 caracteres.',
        });
        return;
      }
      user.displayName = dn;
    }
    if (typeof req.body?.bio === 'string') {
      user.bio = req.body.bio.trim().slice(0, 160);
    }
    if (
      typeof req.body?.avatarColor === 'string' &&
      AVATAR_PALETTE.includes(req.body.avatarColor)
    ) {
      user.avatarColor = req.body.avatarColor;
    }
    saveStore();
    res.json({ user: toPublicUser(user) });
  });

  app.post(
    '/api/profile/avatar',
    requireAuth,
    (req: AuthedRequest, res: Response) => {
      const user = store.users.find((u) => u.id === req.userId);
      if (!user) {
        res.status(404).json({ error: 'Usuario no encontrado.' });
        return;
      }
      const mimeRaw =
        typeof req.body?.mimeType === 'string'
          ? req.body.mimeType.split(';')[0].trim().toLowerCase()
          : '';
      const dataBase64 =
        typeof req.body?.dataBase64 === 'string' ? req.body.dataBase64 : '';

      const allowedAvatarMimes: Record<string, string> = {
        'image/png': 'png',
        'image/jpeg': 'jpg',
        'image/jpg': 'jpg',
        'image/webp': 'webp',
      };
      const ext = allowedAvatarMimes[mimeRaw];
      if (!ext) {
        res
          .status(400)
          .json({ error: 'Usa una imagen JPG, PNG o WebP.' });
        return;
      }

      const cleanBase64 = dataBase64.includes(',')
        ? dataBase64.split(',')[1]
        : dataBase64;
      if (!cleanBase64) {
        res.status(400).json({ error: 'Imagen vacía.' });
        return;
      }
      let buffer: Buffer;
      try {
        buffer = Buffer.from(cleanBase64, 'base64');
      } catch {
        res.status(400).json({ error: 'Imagen inválida.' });
        return;
      }
      if (buffer.length === 0 || buffer.length > 2 * 1024 * 1024) {
        res
          .status(413)
          .json({ error: 'La imagen no puede pesar más de 2 MB.' });
        return;
      }

      const safeFilename = `${crypto.randomUUID()}.${ext}`;
      const targetPath = path.resolve(MEDIA_DIR, safeFilename);
      if (!targetPath.startsWith(MEDIA_DIR + path.sep)) {
        res.status(400).json({ error: 'Ruta de archivo inválida.' });
        return;
      }
      fs.writeFileSync(targetPath, buffer);
      if (user.avatarUrl) {
        removeMediaFileIfLocal(user.avatarUrl);
      }
      user.avatarUrl = `/api/media/${safeFilename}`;
      saveStore();
      res.json({ user: toPublicUser(user) });
    }
  );

  // User search for adding friends
  app.get(
    '/api/users/search',
    requireAuth,
    (req: AuthedRequest, res: Response) => {
      const q =
        typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';
      if (!q) {
        res.json({ users: [] });
        return;
      }
      const matches = store.users
        .filter(
          (u) =>
            u.id !== req.userId &&
            (u.usernameLower.includes(q) ||
              u.friendCode.toLowerCase().includes(q))
        )
        .slice(0, 12)
        .map(toPublicUser);
      res.json({ users: matches });
    }
  );

  // Friends API
  app.post(
    '/api/friends/request',
    requireAuth,
    (req: AuthedRequest, res: Response) => {
      const me = store.users.find((u) => u.id === req.userId);
      if (!me) {
        res.status(404).json({ error: 'Usuario no encontrado.' });
        return;
      }

      const rawTarget =
        typeof req.body?.target === 'string' ? req.body.target.trim() : '';
      if (!rawTarget) {
        res
          .status(400)
          .json({ error: 'Ingresa un nombre de usuario o código de amigo.' });
        return;
      }

      const lower = rawTarget.toLowerCase();
      const target = store.users.find(
        (u) =>
          u.id === rawTarget ||
          u.friendCode.toLowerCase() === lower ||
          u.usernameLower === lower
      );

      if (!target) {
        res
          .status(404)
          .json({ error: 'No encontramos ningún usuario con ese nombre o código.' });
        return;
      }

      if (target.id === me.id) {
        res
          .status(400)
          .json({ error: 'No puedes agregarte a ti mismo como amigo.' });
        return;
      }

      if (me.friendIds.includes(target.id)) {
        res.status(409).json({ error: `${target.username} ya es tu amigo.` });
        return;
      }

      // Check if target already sent a pending request to me -> auto-accept
      const reverseReq = store.friendRequests.find(
        (r) =>
          r.fromUserId === target.id &&
          r.toUserId === me.id &&
          r.status === 'pending'
      );

      if (reverseReq) {
        reverseReq.status = 'accepted';
        if (!me.friendIds.includes(target.id)) me.friendIds.push(target.id);
        if (!target.friendIds.includes(me.id)) target.friendIds.push(me.id);
        saveStore();

        sendToUsers([me.id, target.id], {
          type: 'friend:accepted',
          requestId: reverseReq.id,
          users: [toPublicUser(me), toPublicUser(target)],
        });
        res.json({ status: 'accepted', friend: toPublicUser(target) });
        return;
      }

      const existingPending = store.friendRequests.find(
        (r) =>
          r.fromUserId === me.id &&
          r.toUserId === target.id &&
          r.status === 'pending'
      );
      if (existingPending) {
        res.status(409).json({
          error: `Ya enviaste una solicitud a ${target.username}.`,
        });
        return;
      }

      const newReq: FriendRequest = {
        id: crypto.randomUUID(),
        fromUserId: me.id,
        toUserId: target.id,
        status: 'pending',
        createdAt: new Date().toISOString(),
      };
      store.friendRequests.push(newReq);
      saveStore();

      const enrichedForTarget: FriendRequest = {
        ...newReq,
        fromUser: toPublicUser(me),
      };
      const enrichedForSender: FriendRequest = {
        ...newReq,
        toUser: toPublicUser(target),
      };

      sendToUsers([target.id], {
        type: 'friend:request',
        request: enrichedForTarget,
      });

      res.status(201).json({
        status: 'pending',
        request: enrichedForSender,
      });
    }
  );

  app.post(
    '/api/friends/respond',
    requireAuth,
    (req: AuthedRequest, res: Response) => {
      const requestId =
        typeof req.body?.requestId === 'string' ? req.body.requestId : '';
      const action = req.body?.action;
      if (action !== 'accept' && action !== 'reject') {
        res.status(400).json({ error: 'Acción inválida.' });
        return;
      }

      const freq = store.friendRequests.find(
        (r) => r.id === requestId && r.toUserId === req.userId
      );
      if (!freq || freq.status !== 'pending') {
        res.status(404).json({ error: 'Solicitud no encontrada.' });
        return;
      }

      const me = store.users.find((u) => u.id === req.userId);
      const from = store.users.find((u) => u.id === freq.fromUserId);
      if (!me || !from) {
        res.status(404).json({ error: 'Usuario no encontrado.' });
        return;
      }

      freq.status = action === 'accept' ? 'accepted' : 'rejected';
      if (action === 'accept') {
        if (!me.friendIds.includes(from.id)) me.friendIds.push(from.id);
        if (!from.friendIds.includes(me.id)) from.friendIds.push(me.id);
      }
      saveStore();

      if (action === 'accept') {
        sendToUsers([me.id, from.id], {
          type: 'friend:accepted',
          requestId: freq.id,
          users: [toPublicUser(me), toPublicUser(from)],
        });
      } else {
        sendToUsers([from.id], {
          type: 'friend:rejected',
          requestId: freq.id,
        });
      }

      res.json({ ok: true, status: freq.status });
    }
  );

  app.delete(
    '/api/friends/:friendId',
    requireAuth,
    (req: AuthedRequest, res: Response) => {
      const friendId = req.params.friendId;
      const me = store.users.find((u) => u.id === req.userId);
      const friend = store.users.find((u) => u.id === friendId);
      if (!me || !friend) {
        res.status(404).json({ error: 'Amigo no encontrado.' });
        return;
      }

      me.friendIds = me.friendIds.filter((id) => id !== friendId);
      friend.friendIds = friend.friendIds.filter((id) => id !== me.id);
      saveStore();

      sendToUsers([me.id, friend.id], {
        type: 'friend:removed',
        userIds: [me.id, friend.id],
      });

      res.json({ ok: true });
    }
  );

  // Servers (Rooms) API
  app.post(
    '/api/servers',
    requireAuth,
    (req: AuthedRequest, res: Response) => {
      const owner = store.users.find((u) => u.id === req.userId);
      if (!owner) {
        res.status(404).json({ error: 'Usuario no encontrado.' });
        return;
      }

      const name =
        typeof req.body?.name === 'string' ? req.body.name.trim() : '';
      const description =
        typeof req.body?.description === 'string'
          ? req.body.description.trim().slice(0, 140)
          : '';
      const isPrivate = Boolean(req.body?.isPrivate);
      const requestedLimit = Number(req.body?.imageLimit);
      const imageLimit = ALLOWED_SERVER_IMAGE_LIMITS.has(requestedLimit)
        ? requestedLimit
        : 10;

      if (name.length < 2 || name.length > 40) {
        res.status(400).json({
          error: 'El nombre del servidor debe tener entre 2 y 40 caracteres.',
        });
        return;
      }

      const newServer: ChatServer = {
        id: crypto.randomUUID(),
        name,
        description,
        inviteCode: generateInviteCode(),
        isPrivate,
        ownerId: owner.id,
        ownerName: owner.username,
        memberIds: [owner.id],
        imageLimit,
        imageCount: 0,
        createdAt: new Date().toISOString(),
      };

      store.servers.push(newServer);
      saveStore();

      const enriched = enrichServer(newServer);
      if (!newServer.isPrivate) {
        broadcastAll({
          type: 'server:created',
          server: enriched,
        });
      }

      res.status(201).json({ server: enriched });
    }
  );

  app.post(
    '/api/servers/join',
    requireAuth,
    (req: AuthedRequest, res: Response) => {
      const user = store.users.find((u) => u.id === req.userId);
      if (!user) {
        res.status(404).json({ error: 'Usuario no encontrado.' });
        return;
      }

      const serverId =
        typeof req.body?.serverId === 'string' ? req.body.serverId.trim() : '';
      const inviteCode =
        typeof req.body?.inviteCode === 'string'
          ? req.body.inviteCode.trim().toUpperCase()
          : '';

      const server = inviteCode
        ? store.servers.find((s) => s.inviteCode === inviteCode)
        : store.servers.find((s) => s.id === serverId && !s.isPrivate);

      if (!server) {
        res.status(404).json({
          error: inviteCode
            ? 'Código de servidor inválido o el servidor fue cerrado.'
            : 'Servidor público no encontrado.',
        });
        return;
      }

      if (!server.memberIds.includes(user.id)) {
        server.memberIds.push(user.id);
        saveStore();

        sendToUsers(server.memberIds, {
          type: 'server:member_joined',
          serverId: server.id,
          member: toPublicUser(user),
        });
      }

      res.json({ server: enrichServer(server) });
    }
  );

  app.post(
    '/api/servers/:id/leave',
    requireAuth,
    (req: AuthedRequest, res: Response) => {
      const server = store.servers.find((s) => s.id === req.params.id);
      if (!server) {
        res.status(404).json({ error: 'Servidor no encontrado.' });
        return;
      }

      if (server.ownerId === req.userId) {
        res.status(400).json({
          error:
            'Eres el dueño de este servidor. Solo tú puedes cerrarlo definitivamente.',
        });
        return;
      }

      server.memberIds = server.memberIds.filter((id) => id !== req.userId);
      saveStore();

      sendToUsers([...server.memberIds, req.userId!], {
        type: 'server:member_left',
        serverId: server.id,
        userId: req.userId,
      });

      res.json({ ok: true });
    }
  );

  // ONLY the server owner can close/delete the server
  app.delete(
    '/api/servers/:id',
    requireAuth,
    (req: AuthedRequest, res: Response) => {
      const serverIndex = store.servers.findIndex((s) => s.id === req.params.id);
      if (serverIndex === -1) {
        res.status(404).json({ error: 'Servidor no encontrado.' });
        return;
      }

      const server = store.servers[serverIndex];
      if (server.ownerId !== req.userId) {
        res.status(403).json({
          error: 'Solo el dueño del servidor tiene permiso para cerrarlo.',
        });
        return;
      }

      const affectedMembers = [...server.memberIds];
      const serverMessages = store.messages.filter(
        (m) => m.channelType === 'server' && m.channelId === server.id
      );

      for (const msg of serverMessages) {
        removeMediaFileIfLocal(msg.mediaUrl);
      }

      store.messages = store.messages.filter(
        (m) => !(m.channelType === 'server' && m.channelId === server.id)
      );
      store.servers.splice(serverIndex, 1);
      saveStore();

      const closeEvent = {
        type: 'server:closed',
        serverId: server.id,
        serverName: server.name,
        ownerName: server.ownerName,
      };
      if (server.isPrivate) {
        sendToUsers(affectedMembers, closeEvent);
      } else {
        broadcastAll(closeEvent);
      }

      res.json({ ok: true });
    }
  );

  // Channel authorization helper
  function authorizeChannel(
    userId: string,
    channelType: string,
    channelId: string
  ): { ok: true; recipients: string[]; server?: ChatServer } | { ok: false; status: number; error: string } {
    if (channelType === 'server') {
      const server = store.servers.find((s) => s.id === channelId);
      if (!server) {
        return { ok: false, status: 404, error: 'El servidor no existe o fue cerrado por su dueño.' };
      }
      if (!server.memberIds.includes(userId)) {
        return { ok: false, status: 403, error: 'No eres miembro de este servidor.' };
      }
      return { ok: true, recipients: server.memberIds, server };
    }

    if (channelType === 'dm') {
      const pair = parseDmParticipants(channelId);
      if (!pair || !pair.includes(userId)) {
        return { ok: false, status: 403, error: 'Canal directo no autorizado.' };
      }
      const otherId = pair[0] === userId ? pair[1] : pair[0];
      const me = store.users.find((u) => u.id === userId);
      if (!me || !me.friendIds.includes(otherId)) {
        return {
          ok: false,
          status: 403,
          error: 'Deben ser amigos para conversar en chat directo.',
        };
      }
      return { ok: true, recipients: pair };
    }

    return { ok: false, status: 400, error: 'Tipo de canal inválido.' };
  }

  // Get messages for a server or DM
  app.get(
    '/api/channels/:channelType/:channelId/messages',
    requireAuth,
    (req: AuthedRequest, res: Response) => {
      const channelType = String(req.params.channelType);
      const channelId = String(req.params.channelId);
      const authz = authorizeChannel(req.userId!, channelType, channelId);
      if (!authz.ok) {
        res.status(authz.status).json({ error: authz.error });
        return;
      }

      const messages = store.messages
        .filter(
          (m) => m.channelType === channelType && m.channelId === channelId
        )
        .slice(-200);

      const imageCount =
        channelType === 'server' && authz.server
          ? authz.server.imageCount
          : messages.filter((m) => m.type === 'image').length;
      const imageLimit =
        channelType === 'server' && authz.server
          ? authz.server.imageLimit
          : DM_IMAGE_LIMIT;

      res.json({ messages, imageCount, imageLimit });
    }
  );

  // Send text message
  app.post(
    '/api/channels/:channelType/:channelId/messages',
    requireAuth,
    (req: AuthedRequest, res: Response) => {
      const channelType = String(req.params.channelType);
      const channelId = String(req.params.channelId);
      const authz = authorizeChannel(req.userId!, channelType, channelId);
      if (!authz.ok) {
        res.status(authz.status).json({ error: authz.error });
        return;
      }

      const sender = store.users.find((u) => u.id === req.userId);
      if (!sender) {
        res.status(404).json({ error: 'Usuario no encontrado.' });
        return;
      }

      const text =
        typeof req.body?.text === 'string' ? req.body.text.trim() : '';
      if (!text || text.length > 2000) {
        res.status(400).json({
          error: 'El mensaje debe tener entre 1 y 2000 caracteres.',
        });
        return;
      }

      const msg: ChatMessage = {
        id: crypto.randomUUID(),
        channelType: channelType as 'server' | 'dm',
        channelId,
        senderId: sender.id,
        senderName: sender.username,
        senderAvatarColor: sender.avatarColor,
        type: 'text',
        text,
        createdAt: new Date().toISOString(),
      };

      store.messages.push(msg);
      saveStore();

      sendToUsers(authz.recipients, {
        type: 'message:new',
        message: msg,
      });

      res.status(201).json({ message: msg });
    }
  );

  // Upload image or audio message
  app.post(
    '/api/channels/:channelType/:channelId/media',
    requireAuth,
    (req: AuthedRequest, res: Response) => {
      const channelType = String(req.params.channelType);
      const channelId = String(req.params.channelId);
      const authz = authorizeChannel(req.userId!, channelType, channelId);
      if (!authz.ok) {
        res.status(authz.status).json({ error: authz.error });
        return;
      }

      const sender = store.users.find((u) => u.id === req.userId);
      if (!sender) {
        res.status(404).json({ error: 'Usuario no encontrado.' });
        return;
      }

      const mediaType = req.body?.type;
      const mimeRaw =
        typeof req.body?.mimeType === 'string'
          ? req.body.mimeType.split(';')[0].trim().toLowerCase()
          : '';
      const dataBase64 =
        typeof req.body?.dataBase64 === 'string' ? req.body.dataBase64 : '';
      const caption =
        typeof req.body?.caption === 'string'
          ? req.body.caption.trim().slice(0, 400)
          : '';
      const audioDuration =
        typeof req.body?.audioDuration === 'number' &&
        Number.isFinite(req.body.audioDuration)
          ? Math.max(0, Math.min(300, Math.round(req.body.audioDuration)))
          : undefined;

      if (mediaType !== 'image' && mediaType !== 'audio') {
        res.status(400).json({ error: 'Tipo de archivo no soportado.' });
        return;
      }

      const cleanBase64 = dataBase64.includes(',')
        ? dataBase64.split(',')[1]
        : dataBase64;
      if (!cleanBase64) {
        res.status(400).json({ error: 'Archivo vacío.' });
        return;
      }

      let buffer: Buffer;
      try {
        buffer = Buffer.from(cleanBase64, 'base64');
      } catch {
        res.status(400).json({ error: 'Contenido base64 inválido.' });
        return;
      }

      if (buffer.length === 0) {
        res.status(400).json({ error: 'Archivo vacío.' });
        return;
      }

      let ext: string | undefined;
      if (mediaType === 'image') {
        ext = ALLOWED_IMAGE_MIMES[mimeRaw];
        if (!ext) {
          res.status(400).json({
            error: 'Formato de imagen no permitido. Usa PNG, JPG, WEBP o GIF.',
          });
          return;
        }
        if (buffer.length > MAX_IMAGE_BYTES) {
          res.status(413).json({
            error: 'La imagen supera el máximo permitido de 3 MB.',
          });
          return;
        }

        // Enforce finite image quota
        if (channelType === 'server' && authz.server) {
          if (authz.server.imageCount >= authz.server.imageLimit) {
            res.status(409).json({
              error: `Este servidor alcanzó su límite de ${authz.server.imageLimit} imágenes. El dueño puede liberar espacio o crear otro servidor.`,
              code: 'IMAGE_QUOTA_EXCEEDED',
              imageCount: authz.server.imageCount,
              imageLimit: authz.server.imageLimit,
            });
            return;
          }
        } else if (channelType === 'dm') {
          const dmImageCount = store.messages.filter(
            (m) =>
              m.channelType === 'dm' &&
              m.channelId === channelId &&
              m.type === 'image'
          ).length;
          if (dmImageCount >= DM_IMAGE_LIMIT) {
            res.status(409).json({
              error: `Este chat directo alcanzó su límite de ${DM_IMAGE_LIMIT} imágenes.`,
              code: 'IMAGE_QUOTA_EXCEEDED',
              imageCount: dmImageCount,
              imageLimit: DM_IMAGE_LIMIT,
            });
            return;
          }
        }
      } else {
        ext = ALLOWED_AUDIO_MIMES[mimeRaw];
        if (!ext) {
          res.status(400).json({
            error: 'Formato de audio no soportado.',
          });
          return;
        }
        if (buffer.length > MAX_AUDIO_BYTES) {
          res.status(413).json({
            error: 'El audio supera el máximo permitido de 5 MB.',
          });
          return;
        }
      }

      const safeFilename = `${crypto.randomUUID()}.${ext}`;
      const targetPath = path.resolve(MEDIA_DIR, safeFilename);
      if (!targetPath.startsWith(MEDIA_DIR + path.sep)) {
        res.status(400).json({ error: 'Ruta de archivo inválida.' });
        return;
      }

      fs.writeFileSync(targetPath, buffer);

      const msg: ChatMessage = {
        id: crypto.randomUUID(),
        channelType: channelType as 'server' | 'dm',
        channelId,
        senderId: sender.id,
        senderName: sender.username,
        senderAvatarColor: sender.avatarColor,
        type: mediaType,
        text: caption || undefined,
        mediaUrl: `/api/media/${safeFilename}`,
        mediaMime: mimeRaw,
        mediaSize: buffer.length,
        audioDuration,
        createdAt: new Date().toISOString(),
      };

      store.messages.push(msg);

      let updatedImageCount: number | undefined;
      let updatedImageLimit: number | undefined;
      if (channelType === 'server' && authz.server && mediaType === 'image') {
        authz.server.imageCount += 1;
        updatedImageCount = authz.server.imageCount;
        updatedImageLimit = authz.server.imageLimit;
      } else if (channelType === 'dm' && mediaType === 'image') {
        updatedImageCount = store.messages.filter(
          (m) =>
            m.channelType === 'dm' &&
            m.channelId === channelId &&
            m.type === 'image'
        ).length;
        updatedImageLimit = DM_IMAGE_LIMIT;
      }

      saveStore();

      sendToUsers(authz.recipients, {
        type: 'message:new',
        message: msg,
      });

      if (
        mediaType === 'image' &&
        updatedImageCount !== undefined &&
        updatedImageLimit !== undefined
      ) {
        sendToUsers(authz.recipients, {
          type: 'channel:quota_updated',
          channelType,
          channelId,
          imageCount: updatedImageCount,
          imageLimit: updatedImageLimit,
        });
      }

      res.status(201).json({
        message: msg,
        imageCount: updatedImageCount,
        imageLimit: updatedImageLimit,
      });
    }
  );

  // Delete a message (sender OR server owner — allows owner to free image slots!)
  app.delete(
    '/api/channels/:channelType/:channelId/messages/:messageId',
    requireAuth,
    (req: AuthedRequest, res: Response) => {
      const channelType = String(req.params.channelType);
      const channelId = String(req.params.channelId);
      const messageId = String(req.params.messageId);
      const authz = authorizeChannel(req.userId!, channelType, channelId);
      if (!authz.ok) {
        res.status(authz.status).json({ error: authz.error });
        return;
      }

      const msgIndex = store.messages.findIndex(
        (m) =>
          m.id === messageId &&
          m.channelType === channelType &&
          m.channelId === channelId
      );
      if (msgIndex === -1) {
        res.status(404).json({ error: 'Mensaje no encontrado.' });
        return;
      }

      const msg = store.messages[msgIndex];
      const isServerOwner =
        channelType === 'server' &&
        authz.server &&
        authz.server.ownerId === req.userId;
      if (msg.senderId !== req.userId && !isServerOwner) {
        res.status(403).json({
          error: 'Solo el autor o el dueño del servidor pueden eliminar este mensaje.',
        });
        return;
      }

      removeMediaFileIfLocal(msg.mediaUrl);
      store.messages.splice(msgIndex, 1);

      let updatedImageCount: number | undefined;
      let updatedImageLimit: number | undefined;
      if (msg.type === 'image') {
        if (channelType === 'server' && authz.server) {
          authz.server.imageCount = Math.max(0, authz.server.imageCount - 1);
          updatedImageCount = authz.server.imageCount;
          updatedImageLimit = authz.server.imageLimit;
        } else if (channelType === 'dm') {
          updatedImageCount = store.messages.filter(
            (m) =>
              m.channelType === 'dm' &&
              m.channelId === channelId &&
              m.type === 'image'
          ).length;
          updatedImageLimit = DM_IMAGE_LIMIT;
        }
      }

      saveStore();

      sendToUsers(authz.recipients, {
        type: 'message:deleted',
        channelType,
        channelId,
        messageId,
      });

      if (
        updatedImageCount !== undefined &&
        updatedImageLimit !== undefined
      ) {
        sendToUsers(authz.recipients, {
          type: 'channel:quota_updated',
          channelType,
          channelId,
          imageCount: updatedImageCount,
          imageLimit: updatedImageLimit,
        });
      }

      res.json({ ok: true });
    }
  );

  // Serve stored media securely
  app.get('/api/media/:filename', (req: Request, res: Response) => {
    const filename = String(req.params.filename || '');
    const match =
      /^[0-9a-f-]{36}\.(png|jpg|webp|gif|webm|ogg|m4a|mp3|wav)$/i.exec(
        filename
      );
    if (!match) {
      res.status(400).send('Invalid media filename');
      return;
    }
    const resolved = path.resolve(MEDIA_DIR, filename);
    if (!resolved.startsWith(MEDIA_DIR + path.sep) || !fs.existsSync(resolved)) {
      res.status(404).send('Not found');
      return;
    }

    const ext = match[1].toLowerCase();
    const mimeByExt: Record<string, string> = {
      png: 'image/png',
      jpg: 'image/jpeg',
      webp: 'image/webp',
      gif: 'image/gif',
      webm: 'audio/webm',
      ogg: 'audio/ogg',
      m4a: 'audio/mp4',
      mp3: 'audio/mpeg',
      wav: 'audio/wav',
    };

    res.setHeader('Content-Type', mimeByExt[ext] || 'application/octet-stream');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    res.sendFile(resolved);
  });

  // Frontend serving (Vite dev middleware or built dist/)
  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.resolve(distDir, 'index.html'));
    });
  }

  const httpServer = http.createServer(app);

  // Attach WebSocket server on /ws
  const wss = new WebSocketServer({ noServer: true });

  httpServer.on('upgrade', (request, socket, head) => {
    try {
      const url = new URL(request.url || '/', `http://${request.headers.host || 'localhost'}`);
      if (url.pathname !== '/ws') {
        socket.destroy();
        return;
      }
      wss.handleUpgrade(request, socket, head, (ws) => {
        wss.emit('connection', ws, request);
      });
    } catch {
      socket.destroy();
    }
  });

  wss.on('connection', (ws: WebSocket, req: http.IncomingMessage) => {
    let authedUserId: string | null = null;

    const bindUser = (uid: string) => {
      if (authedUserId === uid) return;
      authedUserId = uid;
      let set = activeSockets.get(uid);
      if (!set) {
        set = new Set();
        activeSockets.set(uid, set);
      }
      set.add(ws);
      const user = store.users.find((u) => u.id === uid);
      if (user) {
        user.lastSeenAt = new Date().toISOString();
      }
      ws.send(JSON.stringify({ type: 'ws:ready', userId: uid }));
      notifyPresence(uid);
    };

    // Check cookie on upgrade first
    const cookies = parseCookies(req.headers.cookie);
    const cookieUid = cookies[SESSION_COOKIE]
      ? verifySessionToken(cookies[SESSION_COOKIE])
      : null;
    if (cookieUid) {
      bindUser(cookieUid);
    }

    const authTimeout = setTimeout(() => {
      if (!authedUserId && ws.readyState === WebSocket.OPEN) {
        ws.close(4001, 'Authentication timeout');
      }
    }, 6000);

    ws.on('message', (raw) => {
      try {
        const data = JSON.parse(raw.toString()) as {
          type?: string;
          token?: string;
          channelType?: string;
          channelId?: string;
          isTyping?: boolean;
        };

        if (data.type === 'auth' && typeof data.token === 'string') {
          const uid = verifySessionToken(data.token);
          if (uid) {
            bindUser(uid);
          } else {
            ws.close(4001, 'Invalid token');
          }
          return;
        }

        if (!authedUserId) return;

        if (
          data.type === 'typing' &&
          typeof data.channelType === 'string' &&
          typeof data.channelId === 'string'
        ) {
          const authz = authorizeChannel(
            authedUserId,
            data.channelType,
            data.channelId
          );
          if (!authz.ok) return;
          const sender = store.users.find((u) => u.id === authedUserId);
          if (!sender) return;
          const targets = authz.recipients.filter((id) => id !== authedUserId);
          sendToUsers(targets, {
            type: 'typing',
            channelType: data.channelType,
            channelId: data.channelId,
            userId: authedUserId,
            username: sender.username,
            isTyping: Boolean(data.isTyping),
          });
        }
      } catch {
        // ignore malformed frames
      }
    });

    ws.on('close', () => {
      clearTimeout(authTimeout);
      if (!authedUserId) return;
      const set = activeSockets.get(authedUserId);
      if (set) {
        set.delete(ws);
        if (set.size === 0) {
          activeSockets.delete(authedUserId);
          const user = store.users.find((u) => u.id === authedUserId);
          if (user) {
            user.lastSeenAt = new Date().toISOString();
            saveStore();
          }
          notifyPresence(authedUserId);
        }
      }
    });
  });

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Chat Room server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start Chat Room server:', err);
  process.exit(1);
});
