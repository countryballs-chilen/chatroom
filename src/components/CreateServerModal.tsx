import React, { useState } from 'react';
import { Globe, Image as ImageIcon, Lock, ShieldCheck, X } from 'lucide-react';
import { api, ApiError } from '../lib/api';
import type { ChatServer } from '../types';

interface CreateServerModalProps {
  onClose: () => void;
  onCreated: (server: ChatServer) => void;
}

const IMAGE_LIMIT_OPTIONS = [
  { value: 5, label: '5 imágenes', note: 'Ligero' },
  { value: 10, label: '10 imágenes', note: 'Estándar' },
  { value: 20, label: '20 imágenes', note: 'Amplio' },
  { value: 50, label: '50 imágenes', note: 'Máximo' },
];

export function CreateServerModal({
  onClose,
  onCreated,
}: CreateServerModalProps) {
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [isPrivate, setIsPrivate] = useState(false);
  const [imageLimit, setImageLimit] = useState(10);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const res = await api.createServer({
        name,
        description,
        isPrivate,
        imageLimit,
      });
      onCreated(res.server);
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : 'No se pudo crear el servidor.'
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="create-server-title"
    >
      <div
        style={{
          background: 'var(--surface)',
          borderColor: 'var(--line)',
          color: 'var(--text)',
        }}
        className="w-full max-w-md border rounded-2xl p-6"
      >
        <div className="flex items-center justify-between gap-4 mb-4">
          <div>
            <h2 id="create-server-title" className="text-lg font-semibold">
              Crear grupo / servidor
            </h2>
            <p style={{ color: 'var(--muted)' }} className="text-xs mt-0.5">
              Tú serás el dueño y el único autorizado para cerrarlo.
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

        <form onSubmit={handleSubmit} className="space-y-3">
          <label className="cr-field">
            Nombre del servidor
            <input
              type="text"
              required
              minLength={2}
              maxLength={40}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="ej. Estudio Nocturno"
            />
          </label>

          <label className="cr-field">
            Descripción (opcional)
            <input
              type="text"
              maxLength={140}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="ej. Sala para charlar y compartir avances"
            />
          </label>

          <div>
            <span
              style={{ color: 'var(--muted)' }}
              className="block text-[13px] mb-1.5"
            >
              Visibilidad
            </span>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setIsPrivate(false)}
                style={{
                  background: !isPrivate
                    ? 'color-mix(in srgb, var(--accent) 16%, transparent)'
                    : 'var(--s2)',
                  borderColor: !isPrivate ? 'var(--accent)' : 'var(--line)',
                }}
                className="p-3 rounded-xl border text-left transition-colors"
              >
                <div className="flex items-center gap-2 text-xs font-semibold mb-1">
                  <Globe
                    className="w-3.5 h-3.5"
                    style={{ color: 'var(--accent-ink)' }}
                  />
                  <span>Público</span>
                </div>
                <p style={{ color: 'var(--muted)' }} className="text-[11px]">
                  Visible en Explorar para otros usuarios.
                </p>
              </button>
              <button
                type="button"
                onClick={() => setIsPrivate(true)}
                style={{
                  background: isPrivate
                    ? 'color-mix(in srgb, var(--accent) 16%, transparent)'
                    : 'var(--s2)',
                  borderColor: isPrivate ? 'var(--accent)' : 'var(--line)',
                }}
                className="p-3 rounded-xl border text-left transition-colors"
              >
                <div className="flex items-center gap-2 text-xs font-semibold mb-1">
                  <Lock
                    className="w-3.5 h-3.5"
                    style={{ color: 'var(--accent-ink)' }}
                  />
                  <span>Privado</span>
                </div>
                <p style={{ color: 'var(--muted)' }} className="text-[11px]">
                  Solo se entra con el código de invitación.
                </p>
              </button>
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between mb-1.5">
              <span
                style={{ color: 'var(--muted)' }}
                className="text-[13px] flex items-center gap-1.5"
              >
                <ImageIcon className="w-3.5 h-3.5" />
                <span>Límite de imágenes</span>
              </span>
              <span style={{ color: 'var(--muted)' }} className="text-[11px]">
                Cupo finito del servidor
              </span>
            </div>
            <div className="grid grid-cols-2 gap-2">
              {IMAGE_LIMIT_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => setImageLimit(opt.value)}
                  style={{
                    background:
                      imageLimit === opt.value
                        ? 'color-mix(in srgb, var(--accent) 16%, transparent)'
                        : 'var(--s2)',
                    borderColor:
                      imageLimit === opt.value ? 'var(--accent)' : 'var(--line)',
                  }}
                  className="px-3 py-2 rounded-xl border text-left transition-colors flex items-center justify-between"
                >
                  <span className="text-xs font-mono font-semibold">
                    {opt.label}
                  </span>
                  <span style={{ color: 'var(--muted)' }} className="text-[11px]">
                    {opt.note}
                  </span>
                </button>
              ))}
            </div>
          </div>

          <div
            style={{ background: 'var(--s2)', borderColor: 'var(--line)' }}
            className="flex items-start gap-2.5 p-3 rounded-xl border text-xs"
          >
            <ShieldCheck
              className="w-4 h-4 shrink-0 mt-0.5"
              style={{ color: 'var(--accent-ink)' }}
            />
            <span style={{ color: 'var(--muted)' }}>
              Nadie más podrá cerrar este servidor. Como dueño también podrás
              eliminar imágenes para liberar cupo.
            </span>
          </div>

          {error && (
            <p role="alert" style={{ color: 'var(--err)' }} className="text-xs">
              {error}
            </p>
          )}

          <div className="flex items-center justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              style={{ background: 'var(--s2)', color: 'var(--text)' }}
              className="px-4 py-2 rounded-xl text-xs font-medium whitespace-nowrap"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={submitting}
              style={{ background: 'var(--accent)', color: 'var(--on)' }}
              className="px-4 py-2 rounded-xl text-xs font-semibold whitespace-nowrap disabled:opacity-50"
            >
              {submitting ? 'Creando...' : 'Crear servidor'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
