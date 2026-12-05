import React, { useEffect, useRef, useState } from 'react';
import { Pause, Play, Volume2 } from 'lucide-react';

interface AudioMessagePlayerProps {
  src: string;
  initialDuration?: number;
  isOwn?: boolean;
}

function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const total = Math.floor(seconds);
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

export function AudioMessagePlayer({
  src,
  initialDuration = 0,
  isOwn = false,
}: AudioMessagePlayerProps) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(initialDuration);
  const [error, setError] = useState(false);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;

    const onTimeUpdate = () => setCurrentTime(audio.currentTime);
    const onLoadedMetadata = () => {
      if (Number.isFinite(audio.duration) && audio.duration > 0) {
        setDuration(audio.duration);
      }
    };
    const onEnded = () => {
      setPlaying(false);
      setCurrentTime(0);
    };
    const onError = () => {
      setError(true);
      setPlaying(false);
    };

    audio.addEventListener('timeupdate', onTimeUpdate);
    audio.addEventListener('loadedmetadata', onLoadedMetadata);
    audio.addEventListener('ended', onEnded);
    audio.addEventListener('error', onError);

    return () => {
      audio.removeEventListener('timeupdate', onTimeUpdate);
      audio.removeEventListener('loadedmetadata', onLoadedMetadata);
      audio.removeEventListener('ended', onEnded);
      audio.removeEventListener('error', onError);
    };
  }, []);

  async function togglePlay() {
    const audio = audioRef.current;
    if (!audio || error) return;
    if (playing) {
      audio.pause();
      setPlaying(false);
    } else {
      try {
        await audio.play();
        setPlaying(true);
      } catch {
        setError(true);
      }
    }
  }

  function handleSeek(e: React.ChangeEvent<HTMLInputElement>) {
    const val = Number(e.target.value);
    if (audioRef.current && Number.isFinite(val)) {
      audioRef.current.currentTime = val;
      setCurrentTime(val);
    }
  }

  const effectiveDuration = duration > 0 ? duration : Math.max(currentTime, 1);

  return (
    <div
      style={{
        background: isOwn ? 'rgba(27, 19, 0, 0.14)' : 'var(--surface)',
        borderColor: isOwn ? 'rgba(27, 19, 0, 0.2)' : 'var(--line)',
      }}
      className="flex items-center gap-3 px-3 py-2 rounded-xl border min-w-[220px] max-w-[300px]"
    >
      <audio ref={audioRef} src={src} preload="metadata" />
      <button
        type="button"
        onClick={togglePlay}
        disabled={error}
        aria-label={playing ? 'Pausar audio' : 'Reproducir audio'}
        style={{
          background: isOwn ? 'var(--on)' : 'var(--accent)',
          color: isOwn ? 'var(--accent)' : 'var(--on)',
        }}
        className="w-9 h-9 rounded-full flex items-center justify-center shrink-0 disabled:opacity-40"
      >
        {playing ? (
          <Pause className="w-4 h-4" />
        ) : (
          <Play className="w-4 h-4 ml-0.5" />
        )}
      </button>

      <div className="flex-1 min-w-0">
        <input
          type="range"
          min={0}
          max={effectiveDuration}
          step={0.1}
          value={Math.min(currentTime, effectiveDuration)}
          onChange={handleSeek}
          aria-label="Progreso del audio"
          style={{ accentColor: isOwn ? '#1b1300' : 'var(--accent)' }}
          className="w-full h-1.5 rounded-lg cursor-pointer"
        />
        <div className="flex items-center justify-between mt-1 text-[11px] font-mono opacity-80">
          <span>
            {error
              ? 'Error al cargar'
              : `${formatTime(currentTime)} / ${formatTime(duration)}`}
          </span>
          <Volume2 className="w-3 h-3" />
        </div>
      </div>
    </div>
  );
}
