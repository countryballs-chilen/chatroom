import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Check,
  Compass,
  Copy,
  Hash,
  Image as ImageIcon,
  KeyRound,
  Lock,
  MessageCircle,
  Mic,
  Moon,
  Plus,
  Power,
  Search,
  Send,
  Shield,
  Sun,
  Trash2,
  User,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { api, ApiError, getAuthToken, getDmChannelId, setAuthToken } from './lib/api';
import type {
  ChannelType,
  ChatMessage,
  ChatServer,
  FriendRequest,
  PublicUser,
} from './types';
import { AudioMessagePlayer } from './components/AudioMessagePlayer';
import { AudioRecorderBar } from './components/AudioRecorderBar';
import { AuthView } from './components/AuthView';
import { Avatar } from './components/Avatar';
import { CloseServerModal } from './components/CloseServerModal';
import { CreateServerModal } from './components/CreateServerModal';
import { FriendsModal } from './components/FriendsModal';
import { ImageMessageCard } from './components/ImageMessageCard';

type NavView = 'chats' | 'groups' | 'explore' | 'profile';

interface ActiveChannel {
  type: ChannelType;
  id: string;
}

interface PendingImageDraft {
  mimeType: string;
  dataBase64: string;
  previewUrl: string;
  filename: string;
}

interface NoticeBanner {
  id: string;
  tone: 'info' | 'warn' | 'error';
  text: string;
}

function formatClock(iso: string): string {
  try {
    return new Date(iso).toLocaleTimeString('es-ES', {
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '';
  }
}

function formatMemberSince(iso: string): string {
  try {
    return (
      'Miembro desde ' +
      new Date(iso).toLocaleDateString('es', {
        year: 'numeric',
        month: 'long',
        day: 'numeric',
      })
    );
  } catch {
    return '';
  }
}

function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      if (typeof reader.result === 'string') resolve(reader.result);
      else reject(new Error('No se pudo leer el archivo.'));
    };
    reader.onerror = () => reject(new Error('Error leyendo el archivo.'));
    reader.readAsDataURL(file);
  });
}

export default function App() {
  const [theme, setThemeState] = useState<'dark' | 'light'>(() => {
    try {
      const saved = localStorage.getItem('chatroom-theme');
      if (saved === 'light' || saved === 'dark') return saved;
    } catch {
      // ignore
    }
    return document.documentElement.dataset.theme === 'light' ? 'light' : 'dark';
  });

  const applyTheme = useCallback((next: 'dark' | 'light') => {
    setThemeState(next);
    document.documentElement.dataset.theme = next;
    try {
      localStorage.setItem('chatroom-theme', next);
    } catch {
      // ignore
    }
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) {
      meta.setAttribute('content', next === 'dark' ? '#090d1a' : '#eff1f7');
    }
  }, []);

  useEffect(() => {
    applyTheme(theme);
  }, [theme, applyTheme]);

  const [booting, setBooting] = useState(true);
  const [currentUser, setCurrentUser] = useState<PublicUser | null>(null);
  const [friends, setFriends] = useState<PublicUser[]>([]);
  const [incomingRequests, setIncomingRequests] = useState<FriendRequest[]>([]);
  const [outgoingRequests, setOutgoingRequests] = useState<FriendRequest[]>([]);
  const [myServers, setMyServers] = useState<ChatServer[]>([]);
  const [publicServers, setPublicServers] = useState<ChatServer[]>([]);

  const [navView, setNavView] = useState<NavView>('chats');
  const [searchQuery, setSearchQuery] = useState('');
  const [mobilePaneOpen, setMobilePaneOpen] = useState(false);

  const [wsState, setWsState] = useState<
    'connecting' | 'connected' | 'reconnecting'
  >('connecting');
  const [activeChannel, setActiveChannel] = useState<ActiveChannel | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [channelImageCount, setChannelImageCount] = useState(0);
  const [channelImageLimit, setChannelImageLimit] = useState(10);

  const [textInput, setTextInput] = useState('');
  const [sendingText, setSendingText] = useState(false);
  const [recordingAudio, setRecordingAudio] = useState(false);
  const [imageDraft, setImageDraft] = useState<PendingImageDraft | null>(null);
  const [imageCaption, setImageCaption] = useState('');
  const [uploadingImage, setUploadingImage] = useState(false);

  const [typingUsers, setTypingUsers] = useState<Record<string, string>>({});
  const [notices, setNotices] = useState<NoticeBanner[]>([]);

  // Explore invite code
  const [inviteInput, setInviteInput] = useState('');
  const [joiningKey, setJoiningKey] = useState<string | null>(null);
  const [exploreError, setExploreError] = useState<string | null>(null);

  // Profile form state
  const [displayNameInput, setDisplayNameInput] = useState('');
  const [bioInput, setBioInput] = useState('');
  const [profileMsg, setProfileMsg] = useState<{
    kind: 'ok' | 'err' | '';
    text: string;
  }>({ kind: '', text: '' });
  const [savingProfile, setSavingProfile] = useState(false);

  // Modals & overlays
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [showFriendsModal, setShowFriendsModal] = useState(false);
  const [serverToClose, setServerToClose] = useState<ChatServer | null>(null);
  const [membersDrawerOpen, setMembersDrawerOpen] = useState(false);
  const [lightboxImage, setLightboxImage] = useState<{
    src: string;
    caption?: string;
  } | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const wsRef = useRef<WebSocket | null>(null);
  const activeChannelRef = useRef<ActiveChannel | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const avatarInputRef = useRef<HTMLInputElement | null>(null);
  const lastTypingSentRef = useRef<number>(0);

  activeChannelRef.current = activeChannel;

  const pushNotice = useCallback(
    (text: string, tone: 'info' | 'warn' | 'error' = 'info') => {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      setNotices((prev) => [...prev.slice(-2), { id, tone, text }]);
      setTimeout(() => {
        setNotices((prev) => prev.filter((n) => n.id !== id));
      }, 5000);
    },
    []
  );

  const refreshBootstrap = useCallback(async () => {
    const data = await api.bootstrap();
    setCurrentUser(data.user);
    setFriends(data.friends);
    setIncomingRequests(data.incomingRequests);
    setOutgoingRequests(data.outgoingRequests);
    setMyServers(data.myServers);
    setPublicServers(data.publicServers);
    setDisplayNameInput(data.user.displayName || data.user.username);
    setBioInput(data.user.bio || '');
    return data;
  }, []);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const data = await refreshBootstrap();
        if (!active) return;
        if (data.myServers.length > 0) {
          setNavView('groups');
          setActiveChannel({ type: 'server', id: data.myServers[0].id });
        } else if (data.friends.length > 0) {
          setNavView('chats');
          setActiveChannel({
            type: 'dm',
            id: getDmChannelId(data.user.id, data.friends[0].id),
          });
        }
      } catch {
        // Not signed in yet
      } finally {
        if (active) setBooting(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [refreshBootstrap]);

  const loadChannelMessages = useCallback(
    async (channel: ActiveChannel) => {
      setLoadingMessages(true);
      try {
        const res = await api.getMessages(channel.type, channel.id);
        setMessages(res.messages);
        setChannelImageCount(res.imageCount);
        setChannelImageLimit(res.imageLimit);
      } catch (err) {
        if (err instanceof ApiError) pushNotice(err.message, 'error');
        setMessages([]);
      } finally {
        setLoadingMessages(false);
      }
    },
    [pushNotice]
  );

  useEffect(() => {
    if (!currentUser || !activeChannel) {
      setMessages([]);
      return;
    }
    setTypingUsers({});
    setRecordingAudio(false);
    setImageDraft(null);
    setMembersDrawerOpen(false);
    loadChannelMessages(activeChannel);
  }, [currentUser, activeChannel, loadChannelMessages]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, activeChannel?.id]);

  // WebSocket connection & auto-reconnect
  useEffect(() => {
    if (!currentUser) {
      wsRef.current?.close();
      wsRef.current = null;
      return;
    }

    let closedIntentionally = false;
    let reconnectTimer: number | null = null;
    let attempt = 0;

    const connect = () => {
      if (closedIntentionally) return;
      setWsState(attempt === 0 ? 'connecting' : 'reconnecting');
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const ws = new WebSocket(`${proto}//${window.location.host}/ws`);
      wsRef.current = ws;

      ws.onopen = () => {
        attempt = 0;
        setWsState('connected');
        const token = getAuthToken();
        if (token) {
          ws.send(JSON.stringify({ type: 'auth', token }));
        }
        refreshBootstrap().catch(() => {});
        if (activeChannelRef.current) {
          loadChannelMessages(activeChannelRef.current).catch(() => {});
        }
      };

      ws.onmessage = (event) => {
        try {
          const data = JSON.parse(event.data as string) as Record<
            string,
            unknown
          >;
          const eventType = data.type;

          if (eventType === 'message:new') {
            const msg = data.message as ChatMessage;
            const current = activeChannelRef.current;
            if (
              current &&
              msg.channelType === current.type &&
              msg.channelId === current.id
            ) {
              setMessages((prev) =>
                prev.some((m) => m.id === msg.id) ? prev : [...prev, msg]
              );
              setTypingUsers((prev) => {
                if (!prev[msg.senderId]) return prev;
                const copy = { ...prev };
                delete copy[msg.senderId];
                return copy;
              });
            }
          } else if (eventType === 'message:deleted') {
            const channelType = data.channelType as ChannelType;
            const channelId = data.channelId as string;
            const messageId = data.messageId as string;
            const current = activeChannelRef.current;
            if (
              current &&
              current.type === channelType &&
              current.id === channelId
            ) {
              setMessages((prev) => prev.filter((m) => m.id !== messageId));
            }
          } else if (eventType === 'channel:quota_updated') {
            const channelType = data.channelType as ChannelType;
            const channelId = data.channelId as string;
            const imageCount = Number(data.imageCount);
            const imageLimit = Number(data.imageLimit);

            if (channelType === 'server') {
              setMyServers((prev) =>
                prev.map((s) =>
                  s.id === channelId ? { ...s, imageCount, imageLimit } : s
                )
              );
            }
            const current = activeChannelRef.current;
            if (
              current &&
              current.type === channelType &&
              current.id === channelId
            ) {
              setChannelImageCount(imageCount);
              setChannelImageLimit(imageLimit);
            }
          } else if (eventType === 'typing') {
            const channelType = data.channelType as ChannelType;
            const channelId = data.channelId as string;
            const userId = data.userId as string;
            const username = data.username as string;
            const isTyping = Boolean(data.isTyping);
            const current = activeChannelRef.current;
            if (
              current &&
              current.type === channelType &&
              current.id === channelId
            ) {
              setTypingUsers((prev) => {
                const copy = { ...prev };
                if (isTyping) copy[userId] = username;
                else delete copy[userId];
                return copy;
              });
              if (isTyping) {
                setTimeout(() => {
                  setTypingUsers((prev) => {
                    if (!prev[userId]) return prev;
                    const copy = { ...prev };
                    delete copy[userId];
                    return copy;
                  });
                }, 3500);
              }
            }
          } else if (eventType === 'presence:update') {
            const userId = data.userId as string;
            const online = Boolean(data.online);
            const lastSeenAt = data.lastSeenAt as string;
            setFriends((prev) =>
              prev.map((f) =>
                f.id === userId ? { ...f, online, lastSeenAt } : f
              )
            );
            setMyServers((prev) =>
              prev.map((srv) => ({
                ...srv,
                members: srv.members?.map((m) =>
                  m.id === userId ? { ...m, online, lastSeenAt } : m
                ),
              }))
            );
          } else if (eventType === 'server:created') {
            const server = data.server as ChatServer;
            if (server.ownerId !== currentUser.id) {
              setPublicServers((prev) =>
                prev.some((s) => s.id === server.id) ? prev : [...prev, server]
              );
            }
          } else if (eventType === 'server:member_joined') {
            const serverId = data.serverId as string;
            const member = data.member as PublicUser;
            setMyServers((prev) =>
              prev.map((s) => {
                if (s.id !== serverId) return s;
                const memberIds = s.memberIds.includes(member.id)
                  ? s.memberIds
                  : [...s.memberIds, member.id];
                const members = s.members?.some((m) => m.id === member.id)
                  ? s.members
                  : [...(s.members || []), member];
                return { ...s, memberIds, members };
              })
            );
          } else if (eventType === 'server:member_left') {
            const serverId = data.serverId as string;
            const leftUserId = data.userId as string;
            setMyServers((prev) =>
              prev.map((s) => {
                if (s.id !== serverId) return s;
                return {
                  ...s,
                  memberIds: s.memberIds.filter((id) => id !== leftUserId),
                  members: s.members?.filter((m) => m.id !== leftUserId),
                };
              })
            );
          } else if (eventType === 'server:closed') {
            const serverId = data.serverId as string;
            const serverName = data.serverName as string;
            const ownerName = data.ownerName as string;
            setMyServers((prev) => {
              const wasMember = prev.some((s) => s.id === serverId);
              if (wasMember) {
                pushNotice(
                  `El servidor "${serverName}" fue cerrado por su dueño (${ownerName}).`,
                  'warn'
                );
              }
              return prev.filter((s) => s.id !== serverId);
            });
            setPublicServers((prev) => prev.filter((s) => s.id !== serverId));
            if (
              activeChannelRef.current?.type === 'server' &&
              activeChannelRef.current.id === serverId
            ) {
              setActiveChannel(null);
              setMobilePaneOpen(false);
            }
          } else if (eventType === 'friend:request') {
            const freq = data.request as FriendRequest;
            setIncomingRequests((prev) =>
              prev.some((r) => r.id === freq.id) ? prev : [...prev, freq]
            );
            pushNotice(
              `${freq.fromUser?.displayName || freq.fromUser?.username || 'Alguien'} te envió una solicitud de amistad.`,
              'info'
            );
          } else if (
            eventType === 'friend:accepted' ||
            eventType === 'friend:removed' ||
            eventType === 'friend:rejected'
          ) {
            refreshBootstrap().catch(() => {});
          }
        } catch {
          // ignore malformed WS frames
        }
      };

      ws.onclose = () => {
        if (closedIntentionally) return;
        setWsState('reconnecting');
        const delay = Math.min(8000, 1000 * Math.pow(1.5, attempt));
        attempt += 1;
        reconnectTimer = window.setTimeout(connect, delay);
      };
    };

    connect();

    return () => {
      closedIntentionally = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      wsRef.current?.close();
      wsRef.current = null;
    };
  }, [currentUser, loadChannelMessages, pushNotice, refreshBootstrap]);

  const activeServer = useMemo(() => {
    if (!activeChannel || activeChannel.type !== 'server') return null;
    return myServers.find((s) => s.id === activeChannel.id) || null;
  }, [activeChannel, myServers]);

  const activeDmFriend = useMemo(() => {
    if (!activeChannel || activeChannel.type !== 'dm' || !currentUser) {
      return null;
    }
    return (
      friends.find(
        (f) => getDmChannelId(currentUser.id, f.id) === activeChannel.id
      ) || null
    );
  }, [activeChannel, friends, currentUser]);

  const isServerOwner = Boolean(
    activeServer && currentUser && activeServer.ownerId === currentUser.id
  );

  const imageQuotaFull = channelImageCount >= channelImageLimit;

  const filteredFriends = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return friends;
    return friends.filter(
      (f) =>
        f.username.toLowerCase().includes(q) ||
        f.displayName.toLowerCase().includes(q) ||
        f.friendCode.toLowerCase().includes(q)
    );
  }, [friends, searchQuery]);

  const filteredMyServers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return myServers;
    return myServers.filter(
      (s) =>
        s.name.toLowerCase().includes(q) ||
        s.description.toLowerCase().includes(q)
    );
  }, [myServers, searchQuery]);

  const filteredPublicServers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return publicServers;
    return publicServers.filter(
      (s) =>
        s.name.toLowerCase().includes(q) ||
        s.description.toLowerCase().includes(q) ||
        s.ownerName.toLowerCase().includes(q)
    );
  }, [publicServers, searchQuery]);

  function openChannel(channel: ActiveChannel) {
    setActiveChannel(channel);
    setMobilePaneOpen(true);
  }

  function emitTyping(isTyping: boolean) {
    if (!activeChannel || !wsRef.current) return;
    if (wsRef.current.readyState !== WebSocket.OPEN) return;
    const now = Date.now();
    if (isTyping && now - lastTypingSentRef.current < 1500) return;
    lastTypingSentRef.current = now;
    wsRef.current.send(
      JSON.stringify({
        type: 'typing',
        channelType: activeChannel.type,
        channelId: activeChannel.id,
        isTyping,
      })
    );
  }

  async function handleSendText(e: React.FormEvent) {
    e.preventDefault();
    if (!activeChannel || sendingText) return;
    const trimmed = textInput.trim();
    if (!trimmed) return;
    setSendingText(true);
    emitTyping(false);
    try {
      const res = await api.sendTextMessage(
        activeChannel.type,
        activeChannel.id,
        trimmed
      );
      setMessages((prev) =>
        prev.some((m) => m.id === res.message.id) ? prev : [...prev, res.message]
      );
      setTextInput('');
    } catch (err) {
      pushNotice(
        err instanceof ApiError ? err.message : 'No se pudo enviar el mensaje.',
        'error'
      );
    } finally {
      setSendingText(false);
    }
  }

  async function handlePickImage(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    if (imageQuotaFull) {
      pushNotice(
        `Capacidad de imágenes completa (${channelImageCount}/${channelImageLimit}).`,
        'warn'
      );
      return;
    }

    const allowed = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'];
    if (!allowed.includes(file.type)) {
      pushNotice('Formato no permitido. Usa PNG, JPG, WEBP o GIF.', 'error');
      return;
    }
    if (file.size > 3 * 1024 * 1024) {
      pushNotice('La imagen supera el máximo de 3 MB.', 'error');
      return;
    }

    try {
      const dataUrl = await fileToDataUrl(file);
      setImageDraft({
        mimeType: file.type,
        dataBase64: dataUrl,
        previewUrl: dataUrl,
        filename: file.name,
      });
      setImageCaption('');
    } catch {
      pushNotice('No se pudo cargar la imagen seleccionada.', 'error');
    }
  }

  async function handleSendImageDraft(e: React.FormEvent) {
    e.preventDefault();
    if (!activeChannel || !imageDraft || uploadingImage) return;
    setUploadingImage(true);
    try {
      const res = await api.sendMediaMessage(
        activeChannel.type,
        activeChannel.id,
        {
          type: 'image',
          mimeType: imageDraft.mimeType,
          dataBase64: imageDraft.dataBase64,
          caption: imageCaption.trim() || undefined,
        }
      );
      setMessages((prev) =>
        prev.some((m) => m.id === res.message.id) ? prev : [...prev, res.message]
      );
      if (typeof res.imageCount === 'number') setChannelImageCount(res.imageCount);
      if (typeof res.imageLimit === 'number') setChannelImageLimit(res.imageLimit);
      setImageDraft(null);
      setImageCaption('');
    } catch (err) {
      pushNotice(
        err instanceof ApiError ? err.message : 'No se pudo subir la imagen.',
        'error'
      );
    } finally {
      setUploadingImage(false);
    }
  }

  async function handleSendAudio(payload: {
    mimeType: string;
    dataBase64: string;
    duration: number;
  }) {
    if (!activeChannel) return;
    const res = await api.sendMediaMessage(
      activeChannel.type,
      activeChannel.id,
      {
        type: 'audio',
        mimeType: payload.mimeType,
        dataBase64: payload.dataBase64,
        audioDuration: payload.duration,
      }
    );
    setMessages((prev) =>
      prev.some((m) => m.id === res.message.id) ? prev : [...prev, res.message]
    );
  }

  async function handleDeleteMessage(msg: ChatMessage) {
    if (!activeChannel) return;
    try {
      await api.deleteMessage(activeChannel.type, activeChannel.id, msg.id);
      setMessages((prev) => prev.filter((m) => m.id !== msg.id));
    } catch (err) {
      pushNotice(
        err instanceof ApiError ? err.message : 'No se pudo eliminar.',
        'error'
      );
    }
  }

  async function handleLeaveServer(server: ChatServer) {
    try {
      await api.leaveServer(server.id);
      await refreshBootstrap();
      if (activeChannel?.type === 'server' && activeChannel.id === server.id) {
        setActiveChannel(null);
        setMobilePaneOpen(false);
      }
      pushNotice(`Saliste de "${server.name}".`, 'info');
    } catch (err) {
      pushNotice(
        err instanceof ApiError ? err.message : 'No se pudo salir.',
        'error'
      );
    }
  }

  async function handleJoinByCode(e: React.FormEvent) {
    e.preventDefault();
    if (!inviteInput.trim()) return;
    setExploreError(null);
    setJoiningKey('code');
    try {
      const res = await api.joinServer({ inviteCode: inviteInput.trim() });
      setInviteInput('');
      await refreshBootstrap();
      setNavView('groups');
      openChannel({ type: 'server', id: res.server.id });
    } catch (err) {
      setExploreError(
        err instanceof ApiError ? err.message : 'Código inválido.'
      );
    } finally {
      setJoiningKey(null);
    }
  }

  async function handleJoinPublic(serverId: string) {
    setExploreError(null);
    setJoiningKey(serverId);
    try {
      const res = await api.joinServer({ serverId });
      await refreshBootstrap();
      setNavView('groups');
      openChannel({ type: 'server', id: res.server.id });
    } catch (err) {
      setExploreError(
        err instanceof ApiError ? err.message : 'No se pudo unir al servidor.'
      );
    } finally {
      setJoiningKey(null);
    }
  }

  async function handleSaveProfile(e: React.FormEvent) {
    e.preventDefault();
    const dn = displayNameInput.trim();
    const b = bioInput.trim();
    if (!dn || dn.length > 40) {
      setProfileMsg({
        kind: 'err',
        text: 'El nombre visible debe tener entre 1 y 40 caracteres.',
      });
      return;
    }
    setSavingProfile(true);
    setProfileMsg({ kind: '', text: '' });
    try {
      const res = await api.updateProfile({ displayName: dn, bio: b });
      setCurrentUser(res.user);
      setProfileMsg({ kind: 'ok', text: 'Perfil guardado.' });
    } catch (err) {
      setProfileMsg({
        kind: 'err',
        text: err instanceof ApiError ? err.message : 'No se pudo guardar.',
      });
    } finally {
      setSavingProfile(false);
    }
  }

  async function handleAvatarChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      setProfileMsg({ kind: 'err', text: 'Usa una imagen JPG, PNG o WebP.' });
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      setProfileMsg({
        kind: 'err',
        text: 'La imagen no puede pesar más de 2 MB.',
      });
      return;
    }
    setProfileMsg({ kind: '', text: 'Subiendo foto…' });
    try {
      const dataUrl = await fileToDataUrl(file);
      const res = await api.uploadAvatar(file.type, dataUrl);
      setCurrentUser(res.user);
      setProfileMsg({ kind: 'ok', text: 'Foto actualizada.' });
    } catch (err) {
      setProfileMsg({
        kind: 'err',
        text:
          err instanceof ApiError
            ? err.message
            : 'No se pudo subir la foto.',
      });
    }
  }

  async function handleCopy(key: string, value: string) {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 1800);
    } catch {
      // ignore
    }
  }

  async function handleLogout() {
    try {
      await api.logout();
    } catch {
      // ignore
    }
    setAuthToken(null);
    wsRef.current?.close();
    setCurrentUser(null);
    setActiveChannel(null);
    setMobilePaneOpen(false);
    setMyServers([]);
    setPublicServers([]);
    setFriends([]);
    setMessages([]);
    setNavView('chats');
  }

  async function handleRespondFriend(
    requestId: string,
    action: 'accept' | 'reject'
  ) {
    try {
      await api.respondFriendRequest(requestId, action);
      await refreshBootstrap();
    } catch {
      // ignore
    }
  }

  async function handleAddFriendFromMember(member: PublicUser) {
    try {
      const res = await api.sendFriendRequest(member.id);
      await refreshBootstrap();
      pushNotice(
        res.status === 'accepted'
          ? `¡${member.displayName || member.username} ahora es tu amigo!`
          : `Solicitud enviada a ${member.displayName || member.username}.`,
        'info'
      );
    } catch (err) {
      pushNotice(
        err instanceof ApiError ? err.message : 'No se pudo enviar solicitud.',
        'error'
      );
    }
  }

  if (booting) {
    return (
      <div
        style={{ background: 'var(--bg)', color: 'var(--muted)' }}
        className="min-h-screen w-full flex items-center justify-center gap-3 text-sm"
      >
        <div className="cr-brand !mb-0 !w-9 !h-9">
          <MessageCircle className="w-4 h-4" />
        </div>
        <span>Conectando con ChatRoom...</span>
      </div>
    );
  }

  if (!currentUser) {
    return (
      <AuthView
        onAuthenticated={async (user) => {
          setCurrentUser(user);
          const data = await refreshBootstrap();
          if (data.myServers.length > 0) {
            setNavView('groups');
            setActiveChannel({ type: 'server', id: data.myServers[0].id });
          } else {
            setNavView('chats');
          }
        }}
      />
    );
  }

  const typingList = Object.values(typingUsers);

  const viewMeta: Record<NavView, { title: string; ph: string }> = {
    chats: { title: 'Chats', ph: 'Buscar conversaciones' },
    groups: { title: 'Grupos', ph: 'Buscar en tus grupos' },
    explore: { title: 'Explorar', ph: 'Buscar grupos por nombre' },
    profile: { title: 'Perfil y ajustes', ph: '' },
  };

  return (
    <div className={`cr-app ${mobilePaneOpen ? 'open' : ''}`}>
      {/* Left Navigation Rail */}
      <nav className="cr-nav" aria-label="Principal">
        <div className="cr-brand" aria-hidden="true">
          <MessageCircle className="w-5 h-5" />
        </div>

        <button
          type="button"
          className={`cr-nav-btn ${navView === 'chats' ? 'on' : ''}`}
          aria-current={navView === 'chats' ? 'page' : undefined}
          onClick={() => {
            setNavView('chats');
            setSearchQuery('');
            setMobilePaneOpen(false);
          }}
        >
          <MessageCircle className="w-[22px] h-[22px]" />
          <span>Chats</span>
          {incomingRequests.length > 0 && (
            <span
              style={{ background: 'var(--accent)', color: 'var(--on)' }}
              className="absolute top-1.5 right-3 text-[10px] font-mono font-bold px-1.5 rounded-full"
            >
              {incomingRequests.length}
            </span>
          )}
        </button>

        <button
          type="button"
          className={`cr-nav-btn ${navView === 'groups' ? 'on' : ''}`}
          aria-current={navView === 'groups' ? 'page' : undefined}
          onClick={() => {
            setNavView('groups');
            setSearchQuery('');
            setMobilePaneOpen(false);
          }}
        >
          <Users className="w-[22px] h-[22px]" />
          <span>Grupos</span>
        </button>

        <button
          type="button"
          className={`cr-nav-btn ${navView === 'explore' ? 'on' : ''}`}
          aria-current={navView === 'explore' ? 'page' : undefined}
          onClick={() => {
            setNavView('explore');
            setSearchQuery('');
            setMobilePaneOpen(false);
          }}
        >
          <Compass className="w-[22px] h-[22px]" />
          <span>Explorar</span>
        </button>

        <button
          type="button"
          className={`cr-nav-btn ${navView === 'profile' ? 'on' : ''}`}
          aria-current={navView === 'profile' ? 'page' : undefined}
          onClick={() => {
            setNavView('profile');
            setMobilePaneOpen(false);
          }}
        >
          <User className="w-[22px] h-[22px]" />
          <span>Perfil</span>
        </button>

        <button
          type="button"
          className="cr-nav-btn cr-theme-btn"
          aria-label="Cambiar tema"
          onClick={() => applyTheme(theme === 'dark' ? 'light' : 'dark')}
        >
          {theme === 'dark' ? (
            <Sun className="w-[22px] h-[22px]" />
          ) : (
            <Moon className="w-[22px] h-[22px]" />
          )}
        </button>
      </nav>

      {/* Middle Column: Lists or Profile Settings */}
      <section className="cr-list">
        <header className="cr-list-header">
          <div className="min-w-0">
            <h1>{viewMeta[navView].title}</h1>
            <div
              style={{ color: 'var(--muted)' }}
              className="text-[11px] flex items-center gap-1.5 mt-0.5"
            >
              <span
                className={`w-1.5 h-1.5 rounded-full ${
                  wsState === 'connected'
                    ? 'bg-emerald-500'
                    : 'bg-amber-400 animate-pulse'
                }`}
              />
              <span>
                {wsState === 'connected' ? 'Conectado en vivo' : 'Reconectando'}
              </span>
            </div>
          </div>

          {navView === 'chats' && (
            <button
              type="button"
              onClick={() => setShowFriendsModal(true)}
              style={{ background: 'var(--s2)', color: 'var(--text)' }}
              className="px-3 py-1.5 rounded-xl text-xs font-medium flex items-center gap-1.5 whitespace-nowrap shrink-0 hover:opacity-85"
            >
              <UserPlus className="w-3.5 h-3.5" />
              <span>Amigos</span>
            </button>
          )}

          {navView === 'groups' && (
            <button
              type="button"
              onClick={() => setShowCreateModal(true)}
              style={{ background: 'var(--accent)', color: 'var(--on)' }}
              className="px-3 py-1.5 rounded-xl text-xs font-semibold flex items-center gap-1 whitespace-nowrap shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Crear</span>
            </button>
          )}
        </header>

        {navView !== 'profile' && (
          <label className="cr-search">
            <Search className="w-4 h-4 shrink-0" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={viewMeta[navView].ph}
              autoComplete="off"
            />
          </label>
        )}

        {/* Tab 1: Chats (Friends & Direct Messages) */}
        {navView === 'chats' && (
          <div className="cr-items space-y-2">
            {incomingRequests.length > 0 && (
              <div className="mb-3 space-y-1.5">
                <p
                  style={{ color: 'var(--muted)' }}
                  className="text-xs font-semibold px-1"
                >
                  Solicitudes de amistad ({incomingRequests.length})
                </p>
                {incomingRequests.map((req) => (
                  <div
                    key={req.id}
                    style={{
                      background: 'var(--s2)',
                      borderColor: 'var(--line)',
                    }}
                    className="p-2.5 rounded-xl border flex items-center justify-between gap-2"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <Avatar
                        name={
                          req.fromUser?.displayName ||
                          req.fromUser?.username ||
                          '?'
                        }
                        avatarUrl={req.fromUser?.avatarUrl}
                        size="sm"
                      />
                      <span className="text-xs font-medium truncate">
                        {req.fromUser?.displayName || req.fromUser?.username}
                      </span>
                    </div>
                    <div className="flex gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => handleRespondFriend(req.id, 'accept')}
                        style={{ background: 'var(--accent)', color: 'var(--on)' }}
                        className="px-2 py-1 rounded-lg text-[11px] font-semibold"
                      >
                        Aceptar
                      </button>
                      <button
                        type="button"
                        onClick={() => handleRespondFriend(req.id, 'reject')}
                        style={{ background: 'var(--surface)', color: 'var(--muted)' }}
                        className="px-2 py-1 rounded-lg text-[11px]"
                      >
                        No
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {filteredFriends.length === 0 ? (
              <div className="cr-empty">
                <MessageCircle
                  className="w-10 h-10"
                  style={{ color: 'var(--accent-ink)' }}
                />
                <h3>Aún no tienes conversaciones</h3>
                <p>
                  Agrega amigos con su código ({currentUser.friendCode}) para
                  chatear en tiempo real.
                </p>
                <button
                  type="button"
                  onClick={() => setShowFriendsModal(true)}
                  style={{ background: 'var(--accent)', color: 'var(--on)' }}
                  className="mt-2 px-4 py-2 rounded-xl text-xs font-semibold"
                >
                  Agregar amigo
                </button>
              </div>
            ) : (
              filteredFriends.map((friend) => {
                const dmId = getDmChannelId(currentUser.id, friend.id);
                const selected =
                  activeChannel?.type === 'dm' && activeChannel.id === dmId;
                return (
                  <button
                    key={friend.id}
                    type="button"
                    onClick={() => openChannel({ type: 'dm', id: dmId })}
                    style={{
                      background: selected
                        ? 'color-mix(in srgb, var(--accent) 16%, transparent)'
                        : 'transparent',
                      borderColor: selected ? 'var(--accent)' : 'transparent',
                    }}
                    className="w-full p-2.5 rounded-xl border text-left flex items-center gap-3 transition-colors hover:bg-[var(--s2)]"
                  >
                    <Avatar
                      name={friend.displayName || friend.username}
                      avatarUrl={friend.avatarUrl}
                      online={friend.online}
                      showPresence
                    />
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-medium truncate">
                        {friend.displayName || friend.username}
                      </div>
                      <div
                        style={{ color: 'var(--muted)' }}
                        className="text-xs truncate"
                      >
                        {friend.online ? 'En línea' : 'Desconectado'} ·{' '}
                        <span className="font-mono">{friend.friendCode}</span>
                      </div>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        )}

        {/* Tab 2: Grupos (My Servers) */}
        {navView === 'groups' && (
          <div className="cr-items space-y-2">
            {filteredMyServers.length === 0 ? (
              <div className="cr-empty">
                <Users
                  className="w-10 h-10"
                  style={{ color: 'var(--accent-ink)' }}
                />
                <h3>Aún no tienes grupos</h3>
                <p>
                  Crea un servidor propio donde solo tú puedes cerrarlo, o únete
                  en Explorar.
                </p>
                <div className="flex gap-2 mt-2">
                  <button
                    type="button"
                    onClick={() => setShowCreateModal(true)}
                    style={{ background: 'var(--accent)', color: 'var(--on)' }}
                    className="px-4 py-2 rounded-xl text-xs font-semibold"
                  >
                    Crear servidor
                  </button>
                  <button
                    type="button"
                    onClick={() => setNavView('explore')}
                    style={{ background: 'var(--s2)', color: 'var(--text)' }}
                    className="px-4 py-2 rounded-xl text-xs font-medium"
                  >
                    Explorar
                  </button>
                </div>
              </div>
            ) : (
              filteredMyServers.map((srv) => {
                const selected =
                  activeChannel?.type === 'server' && activeChannel.id === srv.id;
                const owner = srv.ownerId === currentUser.id;
                return (
                  <button
                    key={srv.id}
                    type="button"
                    onClick={() => openChannel({ type: 'server', id: srv.id })}
                    style={{
                      background: selected
                        ? 'color-mix(in srgb, var(--accent) 16%, transparent)'
                        : 'transparent',
                      borderColor: selected ? 'var(--accent)' : 'transparent',
                    }}
                    className="w-full p-2.5 rounded-xl border text-left flex items-center justify-between gap-2.5 transition-colors hover:bg-[var(--s2)]"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="cr-av">
                        {srv.isPrivate ? (
                          <Lock className="w-4 h-4" />
                        ) : (
                          <Hash className="w-4 h-4" />
                        )}
                      </div>
                      <div className="min-w-0">
                        <div className="text-sm font-medium truncate">
                          {srv.name}
                        </div>
                        <div
                          style={{ color: 'var(--muted)' }}
                          className="text-xs font-mono truncate"
                        >
                          {srv.memberIds.length} miem · {srv.imageCount}/
                          {srv.imageLimit} img
                        </div>
                      </div>
                    </div>
                    {owner && (
                      <span
                        style={{ color: 'var(--accent-ink)' }}
                        className="text-[11px] font-semibold shrink-0"
                      >
                        Dueño
                      </span>
                    )}
                  </button>
                );
              })
            )}
          </div>
        )}

        {/* Tab 3: Explorar (Join by code or public servers) */}
        {navView === 'explore' && (
          <div className="cr-items space-y-4">
            <form onSubmit={handleJoinByCode} className="space-y-2">
              <div className="flex gap-2">
                <div
                  style={{ background: 'var(--s2)', borderColor: 'var(--line)' }}
                  className="flex-1 rounded-xl border flex items-center px-3 gap-2"
                >
                  <KeyRound
                    className="w-4 h-4 shrink-0"
                    style={{ color: 'var(--muted)' }}
                  />
                  <input
                    type="text"
                    value={inviteInput}
                    onChange={(e) => setInviteInput(e.target.value.toUpperCase())}
                    placeholder="Código SALA-7K2P"
                    className="w-full py-2 bg-transparent text-xs font-mono outline-none"
                  />
                </div>
                <button
                  type="submit"
                  disabled={!inviteInput.trim() || joiningKey === 'code'}
                  style={{ background: 'var(--accent)', color: 'var(--on)' }}
                  className="px-3.5 py-2 rounded-xl text-xs font-semibold whitespace-nowrap disabled:opacity-50"
                >
                  Unirse
                </button>
              </div>
              {exploreError && (
                <p style={{ color: 'var(--err)' }} className="text-xs">
                  {exploreError}
                </p>
              )}
            </form>

            {filteredPublicServers.length === 0 ? (
              <div className="cr-empty">
                <Compass
                  className="w-10 h-10"
                  style={{ color: 'var(--accent-ink)' }}
                />
                <h3>Todavía no hay grupos públicos</h3>
                <p>
                  Crea un grupo público para que otros puedan unirse o usa un
                  código privado arriba.
                </p>
              </div>
            ) : (
              <div className="space-y-2">
                {filteredPublicServers.map((srv) => (
                  <div
                    key={srv.id}
                    style={{
                      background: 'var(--s2)',
                      borderColor: 'var(--line)',
                    }}
                    className="p-3 rounded-xl border flex items-center justify-between gap-2.5"
                  >
                    <div className="min-w-0">
                      <div className="text-sm font-medium truncate">
                        {srv.name}
                      </div>
                      {srv.description && (
                        <p
                          style={{ color: 'var(--muted)' }}
                          className="text-xs truncate mt-0.5"
                        >
                          {srv.description}
                        </p>
                      )}
                      <div
                        style={{ color: 'var(--muted)' }}
                        className="text-[11px] font-mono mt-1"
                      >
                        {srv.memberIds.length} miem · {srv.imageCount}/
                        {srv.imageLimit} img · {srv.ownerName}
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={joiningKey === srv.id}
                      onClick={() => handleJoinPublic(srv.id)}
                      style={{ background: 'var(--accent)', color: 'var(--on)' }}
                      className="px-3 py-1.5 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0"
                    >
                      {joiningKey === srv.id ? '...' : 'Unirse'}
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Tab 4: Perfil y ajustes (matches attached #settings) */}
        {navView === 'profile' && (
          <div className="cr-settings">
            <h3
              style={{ color: 'var(--muted)' }}
              className="text-sm font-semibold mt-2 mb-2"
            >
              Apariencia
            </h3>
            <div className="cr-seg">
              <button
                type="button"
                className={theme === 'dark' ? 'on' : ''}
                onClick={() => applyTheme('dark')}
              >
                Oscuro
              </button>
              <button
                type="button"
                className={theme === 'light' ? 'on' : ''}
                onClick={() => applyTheme('light')}
              >
                Claro
              </button>
            </div>

            <h3
              style={{ color: 'var(--muted)' }}
              className="text-sm font-semibold mt-5 mb-3"
            >
              Tu perfil
            </h3>
            <div className="flex items-center gap-3.5 mb-3">
              <Avatar
                name={currentUser.displayName || currentUser.username}
                avatarUrl={currentUser.avatarUrl}
                size="lg"
              />
              <div className="min-w-0">
                <b className="block text-sm font-semibold truncate">
                  {currentUser.displayName || currentUser.username}
                </b>
                <small
                  style={{ color: 'var(--muted)' }}
                  className="block text-xs truncate"
                >
                  @{currentUser.username}
                </small>
                <small
                  style={{ color: 'var(--muted)' }}
                  className="block text-xs mt-0.5"
                >
                  {formatMemberSince(currentUser.createdAt)}
                </small>
              </div>
            </div>

            <div
              style={{ background: 'var(--s2)', borderColor: 'var(--line)' }}
              className="px-3 py-2 rounded-xl border flex items-center justify-between text-xs mb-2"
            >
              <span style={{ color: 'var(--muted)' }}>
                Código de amigo:{' '}
                <strong className="font-mono" style={{ color: 'var(--text)' }}>
                  {currentUser.friendCode}
                </strong>
              </span>
              <button
                type="button"
                onClick={() => handleCopy('myCode', currentUser.friendCode)}
                style={{ color: 'var(--accent-ink)' }}
                className="flex items-center gap-1 font-medium"
              >
                {copiedKey === 'myCode' ? (
                  <>
                    <Check className="w-3.5 h-3.5" />
                    <span>Copiado</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    <span>Copiar</span>
                  </>
                )}
              </button>
            </div>

            <input
              ref={avatarInputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              className="hidden"
              onChange={handleAvatarChange}
            />
            <button
              type="button"
              onClick={() => avatarInputRef.current?.click()}
              className="cr-btn ghost !mt-2"
            >
              Cambiar foto
            </button>

            <form onSubmit={handleSaveProfile} noValidate>
              <label className="cr-field">
                Nombre visible
                <input
                  name="display_name"
                  maxLength={40}
                  value={displayNameInput}
                  onChange={(e) => setDisplayNameInput(e.target.value)}
                />
              </label>
              <label className="cr-field">
                Biografía
                <textarea
                  name="bio"
                  rows={3}
                  maxLength={160}
                  value={bioInput}
                  onChange={(e) => setBioInput(e.target.value)}
                />
              </label>
              <button
                type="submit"
                disabled={savingProfile}
                className="cr-btn"
              >
                {savingProfile ? 'Guardando...' : 'Guardar cambios'}
              </button>
            </form>

            <p
              role="status"
              style={{
                color:
                  profileMsg.kind === 'err'
                    ? 'var(--err)'
                    : profileMsg.kind === 'ok'
                    ? 'var(--accent-ink)'
                    : 'var(--muted)',
              }}
              className="min-h-[1.4em] text-xs mt-2.5"
            >
              {profileMsg.text}
            </p>

            <button
              type="button"
              onClick={handleLogout}
              className="cr-btn ghost !mt-3"
            >
              Cerrar sesión
            </button>
          </div>
        )}
      </section>

      {/* Right Conversation Pane */}
      <section className="cr-pane">
        {(activeServer || activeDmFriend) && (
          <header className="cr-phead">
            <div className="flex items-center gap-3 min-w-0">
              <button
                type="button"
                onClick={() => setMobilePaneOpen(false)}
                aria-label="Volver"
                style={{ color: 'var(--muted)' }}
                className="cr-back p-2 rounded-xl"
              >
                <ArrowLeft className="w-5 h-5" />
              </button>

              {activeServer ? (
                <>
                  <div className="cr-av">
                    {activeServer.name.trim().charAt(0).toUpperCase()}
                  </div>
                  <div className="min-w-0">
                    <b className="block text-sm sm:text-base font-semibold truncate">
                      {activeServer.name}
                    </b>
                    <small
                      style={{ color: 'var(--muted)' }}
                      className="block text-xs font-mono truncate"
                    >
                      {activeServer.memberIds.length} miem · {channelImageCount}/
                      {channelImageLimit} img · Dueño: {activeServer.ownerName}
                    </small>
                  </div>
                </>
              ) : (
                activeDmFriend && (
                  <>
                    <Avatar
                      name={activeDmFriend.displayName || activeDmFriend.username}
                      avatarUrl={activeDmFriend.avatarUrl}
                      online={activeDmFriend.online}
                      showPresence
                    />
                    <div className="min-w-0">
                      <b className="block text-sm sm:text-base font-semibold truncate">
                        {activeDmFriend.displayName || activeDmFriend.username}
                      </b>
                      <small
                        style={{ color: 'var(--muted)' }}
                        className="block text-xs truncate"
                      >
                        {activeDmFriend.online ? 'En línea' : 'Desconectado'} ·{' '}
                        <span className="font-mono">
                          {channelImageCount}/{channelImageLimit} img
                        </span>
                      </small>
                    </div>
                  </>
                )
              )}
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {activeServer && (
                <>
                  <button
                    type="button"
                    onClick={() =>
                      handleCopy('invite', activeServer.inviteCode)
                    }
                    style={{ background: 'var(--s2)', color: 'var(--text)' }}
                    className="hidden sm:flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-mono whitespace-nowrap"
                  >
                    {copiedKey === 'invite' ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-emerald-400" />
                        <span>Copiado</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" />
                        <span>{activeServer.inviteCode}</span>
                      </>
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={() => setMembersDrawerOpen((v) => !v)}
                    style={{
                      background: membersDrawerOpen
                        ? 'color-mix(in srgb, var(--accent) 18%, transparent)'
                        : 'var(--s2)',
                      color: membersDrawerOpen
                        ? 'var(--accent-ink)'
                        : 'var(--text)',
                    }}
                    className="px-2.5 py-1.5 rounded-xl text-xs font-medium flex items-center gap-1.5 whitespace-nowrap"
                  >
                    <Users className="w-3.5 h-3.5" />
                    <span className="hidden md:inline">Miembros</span>
                  </button>

                  {isServerOwner ? (
                    <button
                      type="button"
                      onClick={() => setServerToClose(activeServer)}
                      style={{
                        background:
                          'color-mix(in srgb, var(--err) 16%, transparent)',
                        color: 'var(--err)',
                      }}
                      className="px-3 py-1.5 rounded-xl text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap"
                    >
                      <Power className="w-3.5 h-3.5" />
                      <span>Cerrar servidor</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => handleLeaveServer(activeServer)}
                      style={{ background: 'var(--s2)', color: 'var(--muted)' }}
                      className="px-3 py-1.5 rounded-xl text-xs font-medium whitespace-nowrap"
                    >
                      Salir
                    </button>
                  )}
                </>
              )}
            </div>
          </header>
        )}

        {/* Ephemeral notices */}
        {notices.length > 0 && (
          <div className="px-4 pt-2 space-y-1.5 shrink-0">
            {notices.map((n) => (
              <div
                key={n.id}
                role="status"
                style={{
                  background: 'var(--s2)',
                  borderColor:
                    n.tone === 'error'
                      ? 'var(--err)'
                      : n.tone === 'warn'
                      ? 'var(--accent)'
                      : 'var(--line)',
                  color: n.tone === 'error' ? 'var(--err)' : 'var(--text)',
                }}
                className="px-3.5 py-2 rounded-xl border text-xs flex items-center justify-between gap-2"
              >
                <span>{n.text}</span>
                <button
                  type="button"
                  onClick={() =>
                    setNotices((prev) => prev.filter((item) => item.id !== n.id))
                  }
                  style={{ color: 'var(--muted)' }}
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}

        {/* Conversation Body + Optional Members Drawer */}
        <div className="flex-1 flex min-h-0 overflow-hidden relative">
          <div className="flex-1 flex flex-col min-w-0 min-h-0">
            <div className="cr-msgs">
              {!activeChannel ? (
                <div className="cr-empty">
                  <MessageCircle
                    className="w-10 h-10"
                    style={{ color: 'var(--accent-ink)' }}
                  />
                  <h3>Elige una conversación</h3>
                  <p>
                    Tus mensajes de texto, audios e imágenes se mostrarán aquí en
                    tiempo real.
                  </p>
                </div>
              ) : loadingMessages ? (
                <p
                  style={{ color: 'var(--muted)' }}
                  className="text-xs text-center py-8"
                >
                  Cargando mensajes...
                </p>
              ) : messages.length === 0 ? (
                <div className="cr-empty">
                  <MessageCircle
                    className="w-10 h-10"
                    style={{ color: 'var(--accent-ink)' }}
                  />
                  <h3>
                    {activeServer
                      ? activeServer.name
                      : activeDmFriend?.displayName || activeDmFriend?.username}
                  </h3>
                  <p>
                    Envía un mensaje de texto, graba un audio o comparte una
                    imagen (límite de {channelImageLimit} imágenes).
                  </p>
                </div>
              ) : (
                messages.map((msg) => {
                  const isOwn = msg.senderId === currentUser.id;
                  const senderIsOwner =
                    activeServer && msg.senderId === activeServer.ownerId;
                  const canDelete = isOwn || isServerOwner;

                  return (
                    <div
                      key={msg.id}
                      className={`group cr-msg ${isOwn ? 'me' : ''}`}
                    >
                      <div className="cr-msg-meta">
                        <span className="font-semibold">{msg.senderName}</span>
                        {senderIsOwner && <span>· Dueño</span>}
                        <span className="font-mono">
                          {formatClock(msg.createdAt)}
                        </span>
                        {canDelete && (
                          <button
                            type="button"
                            onClick={() => handleDeleteMessage(msg)}
                            title={
                              msg.type === 'image' && isServerOwner && !isOwn
                                ? 'Eliminar imagen para liberar espacio'
                                : 'Eliminar mensaje'
                            }
                            aria-label="Eliminar mensaje"
                            className="ml-auto opacity-0 group-hover:opacity-100 focus:opacity-100 transition-opacity"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        )}
                      </div>

                      {msg.type === 'text' && (
                        <p className="text-[15px] leading-snug whitespace-pre-wrap break-words">
                          {msg.text}
                        </p>
                      )}

                      {msg.type === 'audio' && msg.mediaUrl && (
                        <AudioMessagePlayer
                          src={msg.mediaUrl}
                          initialDuration={msg.audioDuration}
                          isOwn={isOwn}
                        />
                      )}

                      {msg.type === 'image' && msg.mediaUrl && (
                        <ImageMessageCard
                          src={msg.mediaUrl}
                          caption={msg.text}
                          onExpand={(src, caption) =>
                            setLightboxImage({ src, caption })
                          }
                        />
                      )}
                    </div>
                  );
                })
              )}
              <div ref={messagesEndRef} />
            </div>

            {typingList.length > 0 && (
              <div className="cr-typing" aria-label="Escribiendo">
                <i></i>
                <i></i>
                <i></i>
                <span>
                  {typingList.length === 1
                    ? `${typingList[0]} está escribiendo`
                    : `${typingList.join(', ')} están escribiendo`}
                </span>
              </div>
            )}

            {/* Pending Image Preview */}
            {imageDraft && (
              <div
                style={{ background: 'var(--surface)', borderColor: 'var(--line)' }}
                className="mx-4 mb-2 p-3 rounded-2xl border"
              >
                <form
                  onSubmit={handleSendImageDraft}
                  className="flex flex-col sm:flex-row items-start sm:items-center gap-3"
                >
                  <img
                    src={imageDraft.previewUrl}
                    alt="Vista previa"
                    className="w-16 h-16 object-cover rounded-xl shrink-0"
                  />
                  <div className="flex-1 min-w-0 w-full space-y-1.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="truncate font-medium">
                        {imageDraft.filename}
                      </span>
                      <span
                        style={{ color: 'var(--muted)' }}
                        className="font-mono shrink-0"
                      >
                        {channelImageCount + 1}/{channelImageLimit} img
                      </span>
                    </div>
                    <input
                      type="text"
                      maxLength={400}
                      value={imageCaption}
                      onChange={(e) => setImageCaption(e.target.value)}
                      placeholder="Añade un comentario opcional..."
                      style={{ background: 'var(--s2)', borderColor: 'var(--line)' }}
                      className="w-full px-3 py-1.5 rounded-xl border text-xs outline-none"
                    />
                  </div>
                  <div className="flex items-center gap-2 shrink-0 self-end sm:self-center">
                    <button
                      type="button"
                      onClick={() => setImageDraft(null)}
                      style={{ color: 'var(--muted)' }}
                      className="px-3 py-1.5 text-xs"
                    >
                      Cancelar
                    </button>
                    <button
                      type="submit"
                      disabled={uploadingImage}
                      style={{ background: 'var(--accent)', color: 'var(--on)' }}
                      className="px-3.5 py-1.5 rounded-xl text-xs font-semibold whitespace-nowrap disabled:opacity-50"
                    >
                      {uploadingImage ? 'Subiendo...' : 'Enviar'}
                    </button>
                  </div>
                </form>
              </div>
            )}

            {/* Composer */}
            <div className="cr-composer-wrap">
              {activeChannel && (
                <div
                  style={{
                    color: imageQuotaFull ? 'var(--err)' : 'var(--muted)',
                  }}
                  className="flex items-center justify-between text-[11px] mb-1.5 px-1"
                >
                  <span>
                    {imageQuotaFull
                      ? `Límite de imágenes alcanzado (${channelImageCount}/${channelImageLimit}). Texto y audio disponibles.`
                      : `Imágenes en sala: ${channelImageCount}/${channelImageLimit}`}
                  </span>
                  <span className="font-mono">Máx 3 MB</span>
                </div>
              )}

              {recordingAudio && activeChannel ? (
                <AudioRecorderBar
                  onSendAudio={handleSendAudio}
                  onCancel={() => setRecordingAudio(false)}
                />
              ) : (
                <form className="cr-composer" onSubmit={handleSendText}>
                  <input
                    ref={imageInputRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp,image/gif"
                    className="hidden"
                    onChange={handlePickImage}
                  />
                  <button
                    type="button"
                    disabled={!activeChannel || imageQuotaFull}
                    onClick={() => imageInputRef.current?.click()}
                    aria-label="Enviar imagen"
                    title={
                      imageQuotaFull
                        ? 'Límite de imágenes alcanzado'
                        : 'Enviar imagen'
                    }
                    style={{ color: 'var(--muted)' }}
                    className="p-2.5 rounded-full hover:bg-[var(--s2)] disabled:opacity-40 shrink-0"
                  >
                    <ImageIcon className="w-5 h-5" />
                  </button>

                  <button
                    type="button"
                    disabled={!activeChannel}
                    onClick={() => setRecordingAudio(true)}
                    aria-label="Grabar o subir audio"
                    title="Grabar o subir audio"
                    style={{ color: 'var(--muted)' }}
                    className="p-2.5 rounded-full hover:bg-[var(--s2)] disabled:opacity-40 shrink-0"
                  >
                    <Mic className="w-5 h-5" />
                  </button>

                  <input
                    className="cr-composer-input"
                    value={textInput}
                    disabled={!activeChannel}
                    onChange={(e) => {
                      setTextInput(e.target.value);
                      if (e.target.value.trim()) emitTyping(true);
                    }}
                    placeholder={
                      activeChannel
                        ? 'Escribe un mensaje'
                        : 'Elige un chat o grupo para escribir'
                    }
                    aria-label="Mensaje"
                  />

                  <button
                    type="submit"
                    disabled={
                      !activeChannel || !textInput.trim() || sendingText
                    }
                    aria-label="Enviar"
                    className="cr-send"
                  >
                    <Send className="w-5 h-5" />
                  </button>
                </form>
              )}
            </div>
          </div>

          {/* Collapsible Server Members Drawer */}
          {activeServer && membersDrawerOpen && (
            <aside
              style={{
                background: 'var(--surface)',
                borderColor: 'var(--line)',
              }}
              className="w-64 border-l p-4 overflow-y-auto shrink-0"
            >
              <div
                style={{ borderColor: 'var(--line)' }}
                className="pb-3 mb-3 border-b"
              >
                <div className="flex items-center justify-between text-xs mb-1.5">
                  <span style={{ color: 'var(--muted)' }}>
                    Capacidad de imágenes
                  </span>
                  <span className="font-mono font-semibold">
                    {channelImageCount}/{channelImageLimit}
                  </span>
                </div>
                <div
                  style={{ background: 'var(--s2)' }}
                  className="h-1.5 w-full rounded-full overflow-hidden"
                >
                  <div
                    style={{
                      width: `${Math.min(
                        100,
                        Math.round(
                          (channelImageCount / Math.max(1, channelImageLimit)) *
                            100
                        )
                      )}%`,
                      background: imageQuotaFull
                        ? 'var(--err)'
                        : 'var(--accent)',
                    }}
                    className="h-full transition-all"
                  />
                </div>
                <p
                  style={{ color: 'var(--muted)' }}
                  className="text-[11px] mt-2 leading-relaxed"
                >
                  {isServerOwner
                    ? 'Solo tú puedes cerrar este servidor o borrar imágenes de otros para liberar cupo.'
                    : `Solo ${activeServer.ownerName} (dueño) puede cerrar este servidor.`}
                </p>
              </div>

              <p
                style={{ color: 'var(--muted)' }}
                className="text-xs font-semibold mb-2.5"
              >
                Miembros (
                {activeServer.members?.length || activeServer.memberIds.length})
              </p>

              <div className="space-y-2">
                {(activeServer.members || []).map((member) => {
                  const isOwner = member.id === activeServer.ownerId;
                  const isMe = member.id === currentUser.id;
                  const isFriend = friends.some((f) => f.id === member.id);

                  return (
                    <div
                      key={member.id}
                      className="flex items-center justify-between gap-2 py-1"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <Avatar
                          name={member.displayName || member.username}
                          avatarUrl={member.avatarUrl}
                          size="sm"
                          online={isMe ? wsState === 'connected' : member.online}
                          showPresence
                        />
                        <div className="min-w-0">
                          <div className="flex items-center gap-1">
                            <span className="text-xs font-medium truncate">
                              {member.displayName || member.username}
                            </span>
                            {isOwner && (
                              <Shield
                                className="w-3 h-3 shrink-0"
                                style={{ color: 'var(--accent-ink)' }}
                              />
                            )}
                          </div>
                          <span
                            style={{ color: 'var(--muted)' }}
                            className="block text-[11px]"
                          >
                            {isMe
                              ? 'Tú'
                              : member.online
                              ? 'En línea'
                              : 'Desconectado'}
                          </span>
                        </div>
                      </div>

                      {!isMe && !isFriend && (
                        <button
                          type="button"
                          onClick={() => handleAddFriendFromMember(member)}
                          title={`Agregar a ${member.username}`}
                          style={{ color: 'var(--accent-ink)' }}
                          className="p-1.5 rounded-lg hover:bg-[var(--s2)]"
                        >
                          <UserPlus className="w-3.5 h-3.5" />
                        </button>
                      )}
                      {!isMe && isFriend && (
                        <button
                          type="button"
                          onClick={() =>
                            openChannel({
                              type: 'dm',
                              id: getDmChannelId(currentUser.id, member.id),
                            })
                          }
                          title={`Chatear con ${member.username}`}
                          style={{ color: 'var(--muted)' }}
                          className="p-1.5 rounded-lg hover:bg-[var(--s2)]"
                        >
                          <MessageCircle className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            </aside>
          )}
        </div>
      </section>

      {/* Modals */}
      {showCreateModal && (
        <CreateServerModal
          onClose={() => setShowCreateModal(false)}
          onCreated={async (server) => {
            setShowCreateModal(false);
            await refreshBootstrap();
            setNavView('groups');
            openChannel({ type: 'server', id: server.id });
          }}
        />
      )}

      {showFriendsModal && (
        <FriendsModal
          currentUser={currentUser}
          friends={friends}
          incomingRequests={incomingRequests}
          outgoingRequests={outgoingRequests}
          onClose={() => setShowFriendsModal(false)}
          onRefresh={async () => {
            await refreshBootstrap();
          }}
          onOpenDm={(friendId) => {
            setNavView('chats');
            openChannel({
              type: 'dm',
              id: getDmChannelId(currentUser.id, friendId),
            });
          }}
        />
      )}

      {serverToClose && (
        <CloseServerModal
          server={serverToClose}
          onClose={() => setServerToClose(null)}
          onClosed={async (closedId) => {
            setServerToClose(null);
            await refreshBootstrap();
            if (
              activeChannel?.type === 'server' &&
              activeChannel.id === closedId
            ) {
              setActiveChannel(null);
              setMobilePaneOpen(false);
            }
            pushNotice('El servidor fue cerrado definitivamente.', 'info');
          }}
        />
      )}

      {lightboxImage && (
        <div
          className="fixed inset-0 z-50 bg-black/85 flex flex-col items-center justify-center p-4"
          onClick={() => setLightboxImage(null)}
          role="dialog"
          aria-modal="true"
        >
          <button
            type="button"
            onClick={() => setLightboxImage(null)}
            aria-label="Cerrar imagen"
            className="absolute top-4 right-4 p-2 rounded-lg bg-white/10 hover:bg-white/20 text-white"
          >
            <X className="w-5 h-5" />
          </button>
          <img
            src={lightboxImage.src}
            alt={lightboxImage.caption || 'Imagen ampliada'}
            referrerPolicy="no-referrer"
            onClick={(e) => e.stopPropagation()}
            className="max-h-[82vh] max-w-[92vw] object-contain rounded-xl border border-white/10"
          />
          {lightboxImage.caption && (
            <p className="mt-3 text-sm text-slate-200 max-w-xl text-center">
              {lightboxImage.caption}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
