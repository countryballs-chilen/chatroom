import React, { useState } from 'react';

interface AvatarProps {
  name: string;
  color?: string;
  avatarUrl?: string | null;
  size?: 'sm' | 'md' | 'lg';
  online?: boolean;
  showPresence?: boolean;
}

export function Avatar({
  name,
  avatarUrl,
  size = 'md',
  online = false,
  showPresence = false,
}: AvatarProps) {
  const [imgFailed, setImgFailed] = useState(false);
  const initial = (name.trim()[0] || '?').toUpperCase();
  const dims =
    size === 'sm'
      ? 'w-9 h-9 text-sm'
      : size === 'lg'
      ? 'w-16 h-16 text-2xl'
      : 'w-10 h-10 text-base';

  return (
    <div className="relative shrink-0 inline-flex">
      <div className={`cr-av ${dims}`}>
        {avatarUrl && !imgFailed ? (
          <img
            src={avatarUrl}
            alt={name}
            referrerPolicy="no-referrer"
            onError={() => setImgFailed(true)}
          />
        ) : (
          <span>{initial}</span>
        )}
      </div>
      {showPresence && (
        <span
          title={online ? 'En línea' : 'Desconectado'}
          style={{ borderColor: 'var(--surface)' }}
          className={`absolute bottom-0 right-0 w-2.5 h-2.5 rounded-full border-2 ${
            online ? 'bg-emerald-500' : 'bg-slate-500'
          }`}
        />
      )}
    </div>
  );
}
