import React, { useEffect, useRef, useState } from 'react';
import { Mic, Send, Square, Trash2, Upload } from 'lucide-react';

interface AudioRecorderBarProps {
  onSendAudio: (payload: {
    mimeType: string;
    dataBase64: string;
    duration: number;
  }) => Promise<void>;
  onCancel: () => void;
}

function formatSeconds(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('No se pudo leer el archivo de audio.'));
      }
    };
    reader.onerror = () => reject(new Error('Error leyendo el audio.'));
    reader.readAsDataURL(blob);
  });
}

export function AudioRecorderBar({ onSendAudio, onCancel }: AudioRecorderBarProps) {
  const [status, setStatus] = useState<
    'requesting' | 'recording' | 'ready' | 'sending' | 'error'
  >('requesting');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [elapsed, setElapsed] = useState(0);
  const [levels, setLevels] = useState<number[]>(new Array(18).fill(15));
  const [recordedBlob, setRecordedBlob] = useState<Blob | null>(null);
  const [recordedMime, setRecordedMime] = useState<string>('audio/webm');

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<number | null>(null);
  const rafRef = useRef<number | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    let cancelled = false;

    async function startMic() {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        setStatus('error');
        setErrorMsg(
          'Tu navegador no permite grabar audio aquí. Puedes subir un archivo de audio.'
        );
        return;
      }

      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;

        const preferredMimes = [
          'audio/webm;codecs=opus',
          'audio/webm',
          'audio/ogg;codecs=opus',
          'audio/mp4',
        ];
        const chosenMime =
          preferredMimes.find((m) => MediaRecorder.isTypeSupported(m)) || '';

        const recorder = chosenMime
          ? new MediaRecorder(stream, { mimeType: chosenMime })
          : new MediaRecorder(stream);

        const actualMime = (recorder.mimeType || chosenMime || 'audio/webm').split(
          ';'
        )[0];
        setRecordedMime(actualMime);
        chunksRef.current = [];

        recorder.ondataavailable = (ev) => {
          if (ev.data.size > 0) chunksRef.current.push(ev.data);
        };

        recorder.onstop = () => {
          const blob = new Blob(chunksRef.current, { type: actualMime });
          setRecordedBlob(blob);
          setStatus('ready');
          stream.getTracks().forEach((t) => t.stop());
          if (rafRef.current) cancelAnimationFrame(rafRef.current);
          if (audioCtxRef.current) {
            audioCtxRef.current.close().catch(() => {});
          }
        };

        mediaRecorderRef.current = recorder;
        recorder.start(200);
        setStatus('recording');

        const startTs = Date.now();
        timerRef.current = window.setInterval(() => {
          const secs = Math.floor((Date.now() - startTs) / 1000);
          setElapsed(secs);
          if (secs >= 180) {
            recorder.stop();
          }
        }, 250);

        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext: typeof AudioContext })
            .webkitAudioContext;
        if (AudioCtx) {
          const ctx = new AudioCtx();
          audioCtxRef.current = ctx;
          const source = ctx.createMediaStreamSource(stream);
          const analyser = ctx.createAnalyser();
          analyser.fftSize = 64;
          source.connect(analyser);
          const dataArray = new Uint8Array(analyser.frequencyBinCount);

          const tick = () => {
            analyser.getByteFrequencyData(dataArray);
            const bars: number[] = [];
            for (let i = 0; i < 18; i++) {
              const v = dataArray[i % dataArray.length] || 0;
              bars.push(Math.max(14, Math.min(100, Math.round((v / 255) * 100))));
            }
            setLevels(bars);
            rafRef.current = requestAnimationFrame(tick);
          };
          rafRef.current = requestAnimationFrame(tick);
        }
      } catch {
        if (!cancelled) {
          setStatus('error');
          setErrorMsg(
            'Micrófono no disponible. También puedes subir un archivo de audio.'
          );
        }
      }
    }

    startMic();

    return () => {
      cancelled = true;
      if (timerRef.current) clearInterval(timerRef.current);
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      if (
        mediaRecorderRef.current &&
        mediaRecorderRef.current.state !== 'inactive'
      ) {
        mediaRecorderRef.current.stop();
      }
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
      }
      if (audioCtxRef.current) {
        audioCtxRef.current.close().catch(() => {});
      }
    };
  }, []);

  function stopRecording() {
    if (timerRef.current) clearInterval(timerRef.current);
    if (
      mediaRecorderRef.current &&
      mediaRecorderRef.current.state === 'recording'
    ) {
      mediaRecorderRef.current.stop();
    }
  }

  async function handleSend() {
    if (!recordedBlob) return;
    setStatus('sending');
    setErrorMsg(null);
    try {
      const dataBase64 = await blobToBase64(recordedBlob);
      await onSendAudio({
        mimeType: recordedMime,
        dataBase64,
        duration: Math.max(1, elapsed),
      });
      onCancel();
    } catch (err) {
      setStatus('ready');
      setErrorMsg(
        err instanceof Error ? err.message : 'No se pudo enviar el audio.'
      );
    }
  }

  async function handleAudioFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setErrorMsg(null);
    if (file.size > 5 * 1024 * 1024) {
      setErrorMsg('El audio supera el máximo de 5 MB.');
      return;
    }
    setStatus('sending');
    try {
      const dataBase64 = await blobToBase64(file);
      await onSendAudio({
        mimeType: file.type || 'audio/mpeg',
        dataBase64,
        duration: 0,
      });
      onCancel();
    } catch (err) {
      setStatus('error');
      setErrorMsg(
        err instanceof Error ? err.message : 'No se pudo subir el audio.'
      );
    }
  }

  return (
    <div
      style={{ background: 'var(--s2)', borderColor: 'var(--line)' }}
      className="flex flex-col gap-2 border rounded-2xl px-4 py-2.5"
    >
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0 flex-1">
          <div
            style={{
              background:
                status === 'recording'
                  ? 'color-mix(in srgb, var(--err) 20%, transparent)'
                  : 'color-mix(in srgb, var(--accent) 20%, transparent)',
              color: status === 'recording' ? 'var(--err)' : 'var(--accent-ink)',
            }}
            className="w-8 h-8 rounded-full flex items-center justify-center shrink-0"
          >
            <Mic className="w-4 h-4" />
          </div>

          {status === 'recording' && (
            <div className="flex items-center gap-3 flex-1 min-w-0">
              <span
                style={{ color: 'var(--err)' }}
                className="text-xs font-medium whitespace-nowrap"
              >
                Grabando
              </span>
              <span className="font-mono text-xs whitespace-nowrap">
                {formatSeconds(elapsed)}
              </span>
              <div className="hidden sm:flex items-center gap-1 h-6 flex-1 max-w-[180px]">
                {levels.map((lv, idx) => (
                  <span
                    key={idx}
                    style={{
                      height: `${lv}%`,
                      background: 'var(--accent)',
                    }}
                    className="w-1 rounded-full transition-[height] duration-75"
                  />
                ))}
              </div>
            </div>
          )}

          {status === 'requesting' && (
            <span style={{ color: 'var(--muted)' }} className="text-xs">
              Solicitando acceso al micrófono...
            </span>
          )}

          {status === 'ready' && (
            <div className="flex items-center gap-2 text-xs">
              <span>Audio listo</span>
              <span style={{ color: 'var(--muted)' }}>·</span>
              <span
                style={{ color: 'var(--muted)' }}
                className="font-mono"
              >
                {formatSeconds(elapsed)}
              </span>
            </div>
          )}

          {status === 'sending' && (
            <span style={{ color: 'var(--accent-ink)' }} className="text-xs">
              Enviando audio...
            </span>
          )}

          {status === 'error' && (
            <span style={{ color: 'var(--err)' }} className="text-xs truncate">
              {errorMsg || 'Micrófono no disponible'}
            </span>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <input
            ref={fileInputRef}
            type="file"
            accept="audio/webm,audio/ogg,audio/mp4,audio/mpeg,audio/wav"
            className="hidden"
            onChange={handleAudioFileChange}
          />
          {(status === 'error' || status === 'ready') && (
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              style={{ background: 'var(--surface)', color: 'var(--text)' }}
              className="px-3 py-1.5 rounded-xl text-xs font-medium flex items-center gap-1.5 whitespace-nowrap"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>Subir audio</span>
            </button>
          )}

          {status === 'recording' && (
            <button
              type="button"
              onClick={stopRecording}
              style={{ background: 'var(--err)', color: '#fff' }}
              className="px-3 py-1.5 rounded-xl text-xs font-medium flex items-center gap-1.5 whitespace-nowrap"
            >
              <Square className="w-3.5 h-3.5" />
              <span>Detener</span>
            </button>
          )}

          {status === 'ready' && (
            <button
              type="button"
              onClick={handleSend}
              style={{ background: 'var(--accent)', color: 'var(--on)' }}
              className="px-3.5 py-1.5 rounded-xl text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap"
            >
              <Send className="w-3.5 h-3.5" />
              <span>Enviar</span>
            </button>
          )}

          <button
            type="button"
            onClick={onCancel}
            aria-label="Cancelar grabación"
            style={{ color: 'var(--muted)' }}
            className="p-2 rounded-xl hover:opacity-80"
          >
            <Trash2 className="w-4 h-4" />
          </button>
        </div>
      </div>

      {errorMsg && status !== 'error' && (
        <p style={{ color: 'var(--err)' }} className="text-xs">
          {errorMsg}
        </p>
      )}
    </div>
  );
}
