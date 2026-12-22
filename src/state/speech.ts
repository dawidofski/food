import { lsKey } from '@/data/db';

/**
 * Speaking an entry instead of typing it.
 *
 * This is the browser's own speech service. In Chrome on Android the recording goes to Google to be turned into
 * words, and it needs a connection; the app itself never receives the sound, only the words, and never sends it
 * anywhere. The words go into the box to be read, and nothing is logged by speaking.
 */
export type VoiceLang = 'en-GB' | 'es-ES';

const LANG_KEY = lsKey('voiceLang');

export function voiceLang(): VoiceLang {
  try {
    const v = localStorage.getItem(LANG_KEY);
    if (v === 'en-GB' || v === 'es-ES') return v;
  } catch {
    /* the browser's language decides */
  }
  return typeof navigator !== 'undefined' && navigator.language?.toLowerCase().startsWith('es') ? 'es-ES' : 'en-GB';
}

export function setVoiceLang(lang: VoiceLang): void {
  try {
    localStorage.setItem(LANG_KEY, lang);
  } catch {
    /* kept for this visit only */
  }
}

type ResultList = ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }>;
type Recogniser = {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  maxAlternatives: number;
  onresult: ((e: { results: ResultList }) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
};

function recogniserClass(): (new () => Recogniser) | undefined {
  const g = globalThis as unknown as { SpeechRecognition?: new () => Recogniser; webkitSpeechRecognition?: new () => Recogniser };
  return g.SpeechRecognition ?? g.webkitSpeechRecognition;
}

export const canListen = (): boolean => recogniserClass() !== undefined;

const REASON: Record<string, string> = {
  'not-allowed': 'The microphone is not allowed for this app. Allow it in Chrome under Settings, Site settings, Microphone.',
  'service-not-allowed': 'This browser does not allow speech here. Type it instead.',
  network: 'Speech needs a connection, and there is none right now. Type it instead.',
  'no-speech': 'Nothing was heard. Press the microphone and try again.',
  'audio-capture': 'No microphone was found.',
  'language-not-supported': 'This phone’s speech service does not have that language.',
};

/** Listens once. `onText` gets the words so far and then the final ones; `onEnd` gets a sentence when it failed. */
export function listen(lang: VoiceLang, onText: (text: string) => void, onEnd: (problem: string | null) => void): { stop: () => void; abort: () => void } {
  const Ctor = recogniserClass();
  if (!Ctor) {
    onEnd('This browser cannot turn speech into words. Type it instead.');
    return { stop: () => undefined, abort: () => undefined };
  }
  const r = new Ctor();
  let problem: string | null = null;
  let done = false;
  const end = () => {
    if (done) return;
    done = true;
    onEnd(problem);
  };
  r.lang = lang;
  r.interimResults = true;
  r.continuous = false;
  r.maxAlternatives = 1;
  r.onresult = (e) => {
    if (done) return;
    onText(Array.from(e.results).map((x) => x[0]?.transcript ?? '').join(' ').replace(/\s+/g, ' ').trim());
  };
  r.onerror = (e) => {
    if (e.error !== 'aborted') problem = REASON[e.error] ?? `Speech did not work (${e.error}). Type it instead.`;
  };
  r.onend = end;
  try {
    r.start();
  } catch {
    problem = 'Speech could not be started. Type it instead.';
    end();
  }
  return {
    stop: () => { try { r.stop(); } catch { /* already over */ } },
    abort: () => { done = true; try { r.abort(); } catch { /* already over */ } },
  };
}
