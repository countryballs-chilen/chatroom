import React, { useState } from 'react';
import {
  Check,
  Copy,
  MessageSquare,
  Search,
  UserMinus,
  UserPlus,
  X,
} from 'lucide-react';
import { api, ApiError } from '../lib/api';
import type { FriendRequest, PublicUser } from '../types';
import { Avatar } from './Avatar';

interface FriendsModalProps {
  currentUser: PublicUser;
  friends: PublicUser[];
  incomingRequests: FriendRequest[];
  outgoingRequests: FriendRequest[];
  onClose: () => void;
  onRefresh: () => Promise<void>;
  onOpenDm: (friendId: string) => void;
}

export function FriendsModal({
  currentUser,
  friends,
  incomingRequests,
  outgoingRequests,
  onClose,
  onRefresh,
  onOpenDm,
}: FriendsModalProps) {
  const [targetInput, setTargetInput] = useState('');
  const [searchResults, setSearchResults] = useState<PublicUser[]>([]);
  const [searching, setSearching] = useState(false);
  const [feedback, setFeedback] = useState<{
    type: 'ok' | 'err';
    text: string;
  } | null>(null);
  const [copied, setCopied] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  async function handleCopyCode() {
    try {
      await navigator.clipboard.writeText(currentUser.friendCode);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // ignore
    }
  }

  async function handleSearch(q: string) {
    setTargetInput(q);
    if (q.trim().length < 2) {
      setSearchResults([]);
      return;
    }
    setSearching(true);
    try {
      const res = await api.searchUsers(q.trim());
      setSearchResults(res.users);
    } catch {
      setSearchResults([]);
    } finally {
      setSearching(false);
    }
  }

  async function handleSendRequest(target: string) {
    setFeedback(null);
    setBusyId(target);
    try {
      const res = await api.sendFriendRequest(target);
      await onRefresh();
      setFeedback({
        type: 'ok',
        text:
          res.status === 'accepted'
            ? `¡${res.friend?.displayName || res.friend?.username} ahora es tu amigo!`
            : 'Solicitud de amistad enviada.',
      });
      setTargetInput('');
      setSearchResults([]);
    } catch (err) {
      setFeedback({
        type: 'err',
        text:
          err instanceof ApiError
            ? err.message
            : 'No se pudo enviar la solicitud.',
      });
    } finally {
      setBusyId(null);
    }
  }

  async function handleRespond(requestId: string, action: 'accept' | 'reject') {
    setBusyId(requestId);
    setFeedback(null);
    try {
      await api.respondFriendRequest(requestId, action);
      await onRefresh();
    } catch (err) {
      setFeedback({
        type: 'err',
        text:
          err instanceof ApiError ? err.message : 'Error al procesar solicitud.',
      });
    } finally {
      setBusyId(null);
    }
  }

  async function handleRemoveFriend(friendId: string) {
    setBusyId(friendId);
    try {
      await api.removeFriend(friendId);
      await onRefresh();
    } catch {
      // ignore
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="friends-modal-title"
    >
      <div
        style={{
          background: 'var(--surface)',
          borderColor: 'var(--line)',
          color: 'var(--text)',
        }}
        className="w-full max-w-lg border rounded-2xl p-6 max-h-[88vh] flex flex-col"
      >
        <div className="flex items-center justify-between gap-4 mb-4">
          <div>
            <h2 id="friends-modal-title" className="text-lg font-semibold">
              Amigos y solicitudes
            </h2>
            <p style={{ color: 'var(--muted)' }} className="text-xs mt-0.5">
              Comparte tu código o busca por usuario para conversar en vivo.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar ventana"
            style={{ color: 'var(--muted)' }}
            className="p-2 rounded-xl hover:opacity-80"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* My friend code */}
        <div
          style={{ background: 'var(--s2)', borderColor: 'var(--line)' }}
          className="p-3.5 rounded-xl border flex items-center justify-between gap-3 mb-4"
        >
          <div>
            <span style={{ color: 'var(--muted)' }} className="block text-[11px]">
              Tu código de amigo
            </span>
            <span className="font-mono text-sm font-semibold">
              {currentUser.friendCode}
            </span>
          </div>
          <button
            type="button"
            onClick={handleCopyCode}
            style={{ background: 'var(--surface)', color: 'var(--text)' }}
            className="px-3 py-1.5 rounded-xl text-xs font-medium flex items-center gap-1.5 whitespace-nowrap"
          >
            {copied ? (
              <>
                <Check className="w-3.5 h-3.5 text-emerald-400" />
                <span>Copiado</span>
              </>
            ) : (
              <>
                <Copy className="w-3.5 h-3.5" />
                <span>Copiar código</span>
              </>
            )}
          </button>
        </div>

        {/* Add friend */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (targetInput.trim()) handleSendRequest(targetInput.trim());
          }}
          className="mb-4"
        >
          <label
            htmlFor="friend-search-input"
            style={{ color: 'var(--muted)' }}
            className="block text-[13px] mb-1.5"
          >
            Agregar amigo
          </label>
          <div className="flex gap-2">
            <div
              style={{ background: 'var(--s2)', borderColor: 'var(--line)' }}
              className="relative flex-1 rounded-xl border flex items-center px-3 gap-2"
            >
              <Search className="w-4 h-4 shrink-0" style={{ color: 'var(--muted)' }} />
              <input
                id="friend-search-input"
                type="text"
                value={targetInput}
                onChange={(e) => handleSearch(e.target.value)}
                placeholder="Usuario o código CR-1234"
                className="w-full py-2.5 bg-transparent text-sm outline-none"
              />
            </div>
            <button
              type="submit"
              disabled={!targetInput.trim() || busyId !== null}
              style={{ background: 'var(--accent)', color: 'var(--on)' }}
              className="px-4 py-2.5 rounded-xl disabled:opacity-50 text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              <UserPlus className="w-3.5 h-3.5" />
              <span>Enviar</span>
            </button>
          </div>
        </form>

        {searching && (
          <p style={{ color: 'var(--muted)' }} className="text-xs mb-2">
            Buscando usuarios...
          </p>
        )}

        {searchResults.length > 0 && (
          <div className="mb-4 space-y-1.5 max-h-36 overflow-y-auto">
            {searchResults.map((u) => {
              const alreadyFriend = friends.some((f) => f.id === u.id);
              return (
                <div
                  key={u.id}
                  style={{ background: 'var(--s2)', borderColor: 'var(--line)' }}
                  className="px-3 py-2 rounded-xl border flex items-center justify-between gap-2"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <Avatar
                      name={u.displayName || u.username}
                      avatarUrl={u.avatarUrl}
                      size="sm"
                      online={u.online}
                      showPresence
                    />
                    <div className="min-w-0">
                      <p className="text-xs font-medium truncate">
                        {u.displayName || u.username}
                      </p>
                      <p
                        style={{ color: 'var(--muted)' }}
                        className="text-[11px] font-mono"
                      >
                        @{u.username} · {u.friendCode}
                      </p>
                    </div>
                  </div>
                  {alreadyFriend ? (
                    <span className="text-[11px] text-emerald-400 whitespace-nowrap">
                      Ya es amigo
                    </span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => handleSendRequest(u.id)}
                      disabled={busyId === u.id}
                      style={{ background: 'var(--accent)', color: 'var(--on)' }}
                      className="px-2.5 py-1 rounded-lg text-xs font-semibold whitespace-nowrap"
                    >
                      Agregar
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {feedback && (
          <p
            role="status"
            style={{
              color: feedback.type === 'err' ? 'var(--err)' : 'var(--accent-ink)',
            }}
            className="text-xs mb-3"
          >
            {feedback.text}
          </p>
        )}

        <div className="flex-1 overflow-y-auto space-y-4 pr-1">
          {incomingRequests.length > 0 && (
            <div>
              <h3
                style={{ color: 'var(--muted)' }}
                className="text-xs font-semibold mb-2"
              >
                Solicitudes recibidas ({incomingRequests.length})
              </h3>
              <div className="space-y-2">
                {incomingRequests.map((req) => (
                  <div
                    key={req.id}
                    style={{ background: 'var(--s2)', borderColor: 'var(--line)' }}
                    className="p-3 rounded-xl border flex items-center justify-between gap-2"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <Avatar
                        name={
                          req.fromUser?.displayName ||
                          req.fromUser?.username ||
                          '?'
                        }
                        avatarUrl={req.fromUser?.avatarUrl}
                        size="sm"
                      />
                      <div className="min-w-0">
                        <p className="text-xs font-medium truncate">
                          {req.fromUser?.displayName || req.fromUser?.username}
                        </p>
                        <p
                          style={{ color: 'var(--muted)' }}
                          className="text-[11px] font-mono"
                        >
                          {req.fromUser?.friendCode}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => handleRespond(req.id, 'accept')}
                        disabled={busyId === req.id}
                        style={{ background: 'var(--accent)', color: 'var(--on)' }}
                        className="px-2.5 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap"
                      >
                        Aceptar
                      </button>
                      <button
                        type="button"
                        onClick={() => handleRespond(req.id, 'reject')}
                        disabled={busyId === req.id}
                        style={{ background: 'var(--surface)', color: 'var(--text)' }}
                        className="px-2.5 py-1.5 rounded-lg text-xs whitespace-nowrap"
                      >
                        Rechazar
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {outgoingRequests.length > 0 && (
            <div>
              <h3
                style={{ color: 'var(--muted)' }}
                className="text-xs font-semibold mb-2"
              >
                Solicitudes enviadas ({outgoingRequests.length})
              </h3>
              <div className="space-y-1.5">
                {outgoingRequests.map((req) => (
                  <div
                    key={req.id}
                    style={{ background: 'var(--s2)', borderColor: 'var(--line)' }}
                    className="px-3 py-2 rounded-xl border flex items-center justify-between text-xs"
                  >
                    <span>
                      {req.toUser?.displayName || req.toUser?.username}{' '}
                      <span
                        style={{ color: 'var(--muted)' }}
                        className="font-mono"
                      >
                        {req.toUser?.friendCode}
                      </span>
                    </span>
                    <span style={{ color: 'var(--muted)' }}>Pendiente</span>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div>
            <h3
              style={{ color: 'var(--muted)' }}
              className="text-xs font-semibold mb-2"
            >
              Lista de amigos ({friends.length})
            </h3>
            {friends.length === 0 ? (
              <div
                style={{ borderColor: 'var(--line)', color: 'var(--muted)' }}
                className="py-6 text-center border border-dashed rounded-xl text-xs"
              >
                Aún no tienes amigos agregados.
              </div>
            ) : (
              <div className="space-y-2">
                {friends.map((friend) => (
                  <div
                    key={friend.id}
                    style={{ background: 'var(--s2)', borderColor: 'var(--line)' }}
                    className="p-3 rounded-xl border flex items-center justify-between gap-2"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <Avatar
                        name={friend.displayName || friend.username}
                        avatarUrl={friend.avatarUrl}
                        size="sm"
                        online={friend.online}
                        showPresence
                      />
                      <div className="min-w-0">
                        <p className="text-xs font-medium truncate">
                          {friend.displayName || friend.username}
                        </p>
                        <p style={{ color: 'var(--muted)' }} className="text-[11px]">
                          {friend.online ? 'En línea' : 'Desconectado'}{' '}
                          <span aria-hidden="true">·</span>{' '}
                          <span className="font-mono">{friend.friendCode}</span>
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          onOpenDm(friend.id);
                          onClose();
                        }}
                        style={{ background: 'var(--accent)', color: 'var(--on)' }}
                        className="px-2.5 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap"
                      >
                        <MessageSquare className="w-3.5 h-3.5" />
                        <span>Chatear</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleRemoveFriend(friend.id)}
                        disabled={busyId === friend.id}
                        aria-label={`Eliminar a ${friend.username} de amigos`}
                        style={{ color: 'var(--muted)' }}
                        className="p-1.5 rounded-lg hover:text-red-400"
                      >
                        <UserMinus className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
