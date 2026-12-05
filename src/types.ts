export interface PublicUser {
  id: string;
  username: string;
  displayName: string;
  friendCode: string;
  avatarColor: string;
  avatarUrl?: string | null;
  bio: string;
  online: boolean;
  createdAt: string;
  lastSeenAt: string;
}

export interface FriendRequest {
  id: string;
  fromUserId: string;
  toUserId: string;
  fromUser?: PublicUser;
  toUser?: PublicUser;
  status: 'pending' | 'accepted' | 'rejected';
  createdAt: string;
}

export interface ChatServer {
  id: string;
  name: string;
  description: string;
  inviteCode: string;
  isPrivate: boolean;
  ownerId: string;
  ownerName: string;
  memberIds: string[];
  members?: PublicUser[];
  imageLimit: number;
  imageCount: number;
  createdAt: string;
}

export type MessageType = 'text' | 'audio' | 'image';
export type ChannelType = 'server' | 'dm';

export interface ChatMessage {
  id: string;
  channelType: ChannelType;
  channelId: string;
  senderId: string;
  senderName: string;
  senderAvatarColor: string;
  type: MessageType;
  text?: string;
  mediaUrl?: string;
  mediaMime?: string;
  mediaSize?: number;
  audioDuration?: number;
  createdAt: string;
}

export interface BootstrapPayload {
  user: PublicUser;
  friends: PublicUser[];
  incomingRequests: FriendRequest[];
  outgoingRequests: FriendRequest[];
  myServers: ChatServer[];
  publicServers: ChatServer[];
}
