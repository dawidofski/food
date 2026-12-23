import { useEffect, useRef, useState } from 'react';
import { isApp } from '@/state/native';
import { canListen, listen, setVoiceLang, voiceLang, type VoiceLang } from '@/state/speech';

/**
 * The microphone beside the box. It only fills the box: the person reads the words and presses Log, because speech is
 * misheard often enough that logging it unread would put food in the diary nobody ate.
 */
export default function VoiceInput({ text, onText }: { text: string; onText: (text: string) => void }) {
  const [on, setOn] = useState(false);
  const [lang, setLang] = useState<VoiceLang>(voiceLang);
  const [note, setNote] = useState<string | null>(null);
  const [used, setUsed] = useState(false);
  const session = useRef<{ stop: () => void; abort: () => void } | null>(null);
  useEffect(() => () => session.current?.abort(), []);
  /** What the box held when listening began or was last filled by it. Anything else was typed, and typing wins. */
  const filled = useRef(text);
  useEffect(() => {
    if (!on || text === filled.current) return;
    session.current?.abort();
    setOn(false);
  }, [text, on]);

  if (!canListen()) return null;

  const start = (l: VoiceLang) => {
    session.current?.abort();
    const already = text.trim();
    filled.current = text;
    setNote(null);
    setUsed(true);
    setOn(true);
    session.current = listen(
      l,
      (heard) => {
        filled.current = already === '' ? heard : `${already.replace(/[,\s]+$/, '')}, ${heard}`;
        onText(filled.current);
      },
      (problem) => { setOn(false); setNote(problem); },
    );
  };

  const other: VoiceLang = lang === 'en-GB' ? 'es-ES' : 'en-GB';
  return (
    <div className="space-y-1">
      <div className="flex gap-2">
        <button
          type="button"
          aria-pressed={on}
          onClick={() => (on ? session.current?.stop() : start(lang))}
          className={`min-h-12 flex-1 rounded-xl border px-4 text-base ${on ? 'border-red-700 dark:border-red-400 font-semibold text-red-800 dark:text-red-300' : 'border-slate-500'}`}
        >
          {on ? 'Listening… tap when done' : 'Say it'}
        </button>
        <button
          type="button"
          onClick={() => { setLang(other); setVoiceLang(other); if (on) start(other); }}
          aria-label={lang === 'en-GB' ? 'Listening in English. Change to Spanish' : 'Listening in Spanish. Change to English'}
          className="min-h-12 rounded-xl border border-slate-500 px-4 text-base"
        >
          {lang === 'en-GB' ? 'EN' : 'ES'}
        </button>
      </div>
      {note !== null && <p role="alert" className="text-sm">{note}</p>}
      {used && (
        <p className="text-xs text-slate-600 dark:text-slate-400">
          {isApp()
            ? 'Your phone’s speech service turns the sound into words. On most phones that is Google’s, and it may need a connection.'
            : 'Your browser’s speech service turns the sound into words (in Chrome that is Google) and needs a connection.'}{' '}
          This app only gets the words. Check them, then press Log.
        </p>
      )}
    </div>
  );
}
