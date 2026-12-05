import React, { useState } from 'react';
import { ImageOff, Maximize2 } from 'lucide-react';

interface ImageMessageCardProps {
  src: string;
  caption?: string;
  onExpand: (src: string, caption?: string) => void;
}

export function ImageMessageCard({
  src,
  caption,
  onExpand,
}: ImageMessageCardProps) {
  const [failed, setFailed] = useState(false);

  return (
    <div className="max-w-xs sm:max-w-sm">
      {failed ? (
        <div
          style={{ background: 'var(--surface)', borderColor: 'var(--line)', color: 'var(--muted)' }}
          className="w-60 h-36 rounded-xl border flex flex-col items-center justify-center gap-2 p-4"
        >
          <ImageOff className="w-5 h-5" />
          <span className="text-xs text-center">
            Imagen no disponible en el servidor
          </span>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => onExpand(src, caption)}
          style={{ borderColor: 'var(--line)', background: 'var(--surface)' }}
          className="group relative block rounded-xl overflow-hidden border"
        >
          <img
            src={src}
            alt={caption || 'Imagen compartida en el chat'}
            referrerPolicy="no-referrer"
            onError={() => setFailed(true)}
            className="max-h-72 w-auto object-cover block"
          />
          <span className="absolute top-2 right-2 p-1.5 rounded-md bg-black/65 text-white opacity-0 group-hover:opacity-100 transition-opacity">
            <Maximize2 className="w-3.5 h-3.5" />
          </span>
        </button>
      )}
      {caption && (
        <p className="text-sm mt-1.5 whitespace-pre-wrap break-words">
          {caption}
        </p>
      )}
    </div>
  );
}
