import React, { useState } from 'react';
import { MessageCircle } from 'lucide-react';
import { api, ApiError, setAuthToken } from '../lib/api';
import type { PublicUser } from '../types';

interface AuthViewProps {
  onAuthenticated: (user: PublicUser) => void;
}

export function AuthView({ onAuthenticated }: AuthViewProps) {
  const [tab, setTab] = useState<'login' | 'signup'>('login');
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    const idValue = email.trim() || username.trim();
    if (!idValue || !password) {
      setError('Escribe tu correo o usuario y tu contraseña.');
      return;
    }
    setError(null);
    setSubmitting(true);
    try {
      const res = await api.login(idValue, password);
      setAuthToken(res.token);
      onAuthenticated(res.user);
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : 'Sin conexión. Inténtalo de nuevo.'
      );
    } finally {
      setSubmitting(false);
    }
  }

  async function handleSignup(e: React.FormEvent) {
    e.preventDefault();
    const u = username.trim();
    const em = email.trim();
    if (u.length < 2 || u.length > 24) {
      setError('El nombre de usuario debe tener entre 2 y 24 caracteres.');
      return;
    }
    if (em && !/^\S+@\S+\.\S+$/.test(em)) {
      setError('Escribe un correo válido.');
      return;
    }
    if (password.length < 4) {
      setError('La contraseña debe tener al menos 4 caracteres.');
      return;
    }

    setError(null);
    setSubmitting(true);
    try {
      const res = await api.register(u, password, em);
      setAuthToken(res.token);
      onAuthenticated(res.user);
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : 'No se pudo crear la cuenta. Inténtalo de nuevo.'
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="cr-auth">
      <div className="cr-card">
        <div className="cr-logo" aria-hidden="true">
          <MessageCircle className="w-6 h-6" />
        </div>
        <h1 className="text-[24px] font-semibold tracking-tight">ChatRoom</h1>

        <div className="cr-seg">
          <button
            type="button"
            className={tab === 'login' ? 'on' : ''}
            onClick={() => {
              setTab('login');
              setError(null);
            }}
          >
            Entrar
          </button>
          <button
            type="button"
            className={tab === 'signup' ? 'on' : ''}
            onClick={() => {
              setTab('signup');
              setError(null);
            }}
          >
            Crear cuenta
          </button>
        </div>

        {tab === 'login' ? (
          <form onSubmit={handleLogin} noValidate>
            <label className="cr-field">
              Correo, usuario o código
              <input
                name="email"
                type="text"
                autoComplete="username"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="correo@ejemplo.com o usuario"
              />
            </label>
            <label className="cr-field">
              Contraseña
              <input
                name="password"
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </label>
            <button type="submit" disabled={submitting} className="cr-btn">
              {submitting ? 'Entrando...' : 'Entrar'}
            </button>
          </form>
        ) : (
          <form onSubmit={handleSignup} noValidate>
            <label className="cr-field">
              Nombre de usuario
              <input
                name="username"
                maxLength={24}
                autoComplete="username"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="ej. ana_dev"
              />
            </label>
            <label className="cr-field">
              Correo (opcional)
              <input
                name="email"
                type="email"
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="tu@correo.com"
              />
            </label>
            <label className="cr-field">
              Contraseña
              <input
                name="password"
                type="password"
                autoComplete="new-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Mínimo 4 caracteres"
              />
            </label>
            <button type="submit" disabled={submitting} className="cr-btn">
              {submitting ? 'Creando cuenta...' : 'Crear cuenta'}
            </button>
          </form>
        )}

        <p
          role="alert"
          style={{ color: error ? 'var(--err)' : 'var(--muted)' }}
          className="min-h-[1.4em] text-sm mt-1"
        >
          {error || ''}
        </p>
      </div>
    </main>
  );
}
