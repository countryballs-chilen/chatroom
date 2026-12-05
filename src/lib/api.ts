import type {
  BootstrapPayload,
  ChannelType,
  ChatMessage,
  ChatServer,
  FriendRequest,
  PublicUser,
} from '../types';

let memoryToken: string | null = null;

export function setAuthToken(token: string | null): void {
  memoryToken = token;
}

export function getAuthToken(): string | null {
  return memoryToken;
}

export class ApiError extends Error {
  status: number;
  code?: string;
  constructor(message: string, status: number, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

async function request<T>(
  url: string,
  options: RequestInit = {}
): Promise<T> {
  const headers = new Headers(options.headers);
  headers.set('X-Requested-With', 'ChatRoom');
  if (options.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  if (memoryToken) {
    headers.set('Authorization', `Bearer ${memoryToken}`);
  }

  const res = await fetch(url, {
    ...options,
    headers,
    credentials: 'same-origin',
  });

  const contentType = res.headers.get('content-type') || '';
  const data = contentType.includes('application/json')
    ? await res.json()
    : null;

  if (!res.ok) {
    throw new ApiError(
      data?.error || `Error ${res.status}`,
      res.status,
      data?.code
    );
  }

  return data as T;
}

export const api = {
  register(username: string, password: string, email = '', bio = '') {
    return request<{ user: PublicUser; token: string }>('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({ username, password, email, bio }),
    });
  },

  login(username: string, password: string) {
    return request<{ user: PublicUser; token: string }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username, password }),
    });
  },

  logout() {
    return request<{ ok: boolean }>('/api/auth/logout', { method: 'POST' });
  },

  bootstrap() {
    return request<BootstrapPayload>('/api/bootstrap');
  },

  updateProfile(patch: { displayName?: string; bio?: string }) {
    return request<{ user: PublicUser }>('/api/profile', {
      method: 'PATCH',
      body: JSON.stringify(patch),
    });
  },

  uploadAvatar(mimeType: string, dataBase64: string) {
    return request<{ user: PublicUser }>('/api/profile/avatar', {
      method: 'POST',
      body: JSON.stringify({ mimeType, dataBase64 }),
    });
  },

  searchUsers(query: string) {
    return request<{ users: PublicUser[] }>(
      `/api/users/search?q=${encodeURIComponent(query)}`
    );
  },

  sendFriendRequest(target: string) {
    return request<{
      status: 'pending' | 'accepted';
      friend?: PublicUser;
      request?: FriendRequest;
    }>('/api/friends/request', {
      method: 'POST',
      body: JSON.stringify({ target }),
    });
  },

  respondFriendRequest(requestId: string, action: 'accept' | 'reject') {
    return request<{ ok: boolean; status: string }>('/api/friends/respond', {
      method: 'POST',
      body: JSON.stringify({ requestId, action }),
    });
  },

  removeFriend(friendId: string) {
    return request<{ ok: boolean }>(
      `/api/friends/${encodeURIComponent(friendId)}`,
      { method: 'DELETE' }
    );
  },

  createServer(payload: {
    name: string;
    description: string;
    isPrivate: boolean;
    imageLimit: number;
  }) {
    return request<{ server: ChatServer }>('/api/servers', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  joinServer(payload: { serverId?: string; inviteCode?: string }) {
    return request<{ server: ChatServer }>('/api/servers/join', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  leaveServer(serverId: string) {
    return request<{ ok: boolean }>(
      `/api/servers/${encodeURIComponent(serverId)}/leave`,
      { method: 'POST' }
    );
  },

  closeServer(serverId: string) {
    return request<{ ok: boolean }>(
      `/api/servers/${encodeURIComponent(serverId)}`,
      { method: 'DELETE' }
    );
  },

  getMessages(channelType: ChannelType, channelId: string) {
    return request<{
      messages: ChatMessage[];
      imageCount: number;
      imageLimit: number;
    }>(
      `/api/channels/${encodeURIComponent(channelType)}/${encodeURIComponent(channelId)}/messages`
    );
  },

  sendTextMessage(channelType: ChannelType, channelId: string, text: string) {
    return request<{ message: ChatMessage }>(
      `/api/channels/${encodeURIComponent(channelType)}/${encodeURIComponent(channelId)}/messages`,
      {
        method: 'POST',
        body: JSON.stringify({ text }),
      }
    );
  },

  sendMediaMessage(
    channelType: ChannelType,
    channelId: string,
    payload: {
      type: 'image' | 'audio';
      mimeType: string;
      dataBase64: string;
      caption?: string;
      audioDuration?: number;
    }
  ) {
    return request<{
      message: ChatMessage;
      imageCount?: number;
      imageLimit?: number;
    }>(
      `/api/channels/${encodeURIComponent(channelType)}/${encodeURIComponent(channelId)}/media`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    );
  },

  deleteMessage(channelType: ChannelType, channelId: string, messageId: string) {
    return request<{ ok: boolean }>(
      `/api/channels/${encodeURIComponent(channelType)}/${encodeURIComponent(channelId)}/messages/${encodeURIComponent(messageId)}`,
      { method: 'DELETE' }
    );
  },
};

export function getDmChannelId(userA: string, userB: string): string {
  return userA < userB ? `dm:${userA}:${userB}` : `dm:${userB}:${userA}`;
}
