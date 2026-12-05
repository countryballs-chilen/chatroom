import React, { useState } from 'react';
import { AlertTriangle, X } from 'lucide-react';
import { api, ApiError } from '../lib/api';
import type { ChatServer } from '../types';

interface CloseServerModalProps {
  server: ChatServer;
  onClose: () => void;
  onClosed: (serverId: string) => void;
}

export function CloseServerModal({
  server,
  onClose,
  onClosed,
}: CloseServerModalProps) {
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleConfirm() {
    setSubmitting(true);
    setError(null);
    try {
      await api.closeServer(server.id);
      onClosed(server.id);
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : 'No se pudo cerrar el servidor.'
      );
      setSubmitting(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="close-server-title"
    >
      <div
        style={{
          background: 'var(--surface)',
          borderColor: 'var(--line)',
          color: 'var(--text)',
        }}
        className="w-full max-w-md border rounded-2xl p-6"
      >
        <div className="flex items-start justify-between gap-4 mb-4">
          <div className="flex items-center gap-3">
            <div
              style={{
                background: 'color-mix(in srgb, var(--err) 16%, transparent)',
                color: 'var(--err)',
              }}
              className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0"
            >
              <AlertTriangle className="w-4 h-4" />
            </div>
            <div>
              <h2 id="close-server-title" className="text-base font-semibold">
                Cerrar servidor definitivamente
              </h2>
              <p style={{ color: 'var(--muted)' }} className="text-xs mt-0.5">
                Acción exclusiva del dueño: {server.ownerName}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cancelar"
            style={{ color: 'var(--muted)' }}
            className="p-1.5 rounded-xl hover:opacity-80"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <p style={{ color: 'var(--muted)' }} className="text-sm leading-relaxed mb-4">
          Estás a punto de cerrar{' '}
          <strong style={{ color: 'var(--text)' }}>{server.name}</strong>. Todos
          los miembros conectados serán desconectados de esta sala y se eliminarán
          sus mensajes, audios e imágenes almacenadas.
        </p>

        {error && (
          <p role="alert" style={{ color: 'var(--err)' }} className="text-xs mb-3">
            {error}
          </p>
        )}

        <div className="flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            style={{ background: 'var(--s2)', color: 'var(--text)' }}
            className="px-4 py-2 rounded-xl text-xs font-medium whitespace-nowrap"
          >
            Mantener abierto
          </button>
          <button
            type="button"
            onClick={handleConfirm}
            disabled={submitting}
            style={{ background: 'var(--err)', color: '#fff' }}
            className="px-4 py-2 rounded-xl text-xs font-semibold whitespace-nowrap disabled:opacity-50"
          >
            {submitting ? 'Cerrando...' : 'Sí, cerrar servidor'}
          </button>
        </div>
      </div>
    </div>
  );
}
