import { lsKey } from '@/data/db';
import { askApp, isApp, onApp } from './native';

/**
 * Speaking an entry instead of typing it.
 *
 * This is the browser's own speech service, or in the Android app the phone's. In Chrome on Android the recording goes to
 * Google to be turned into words, and it needs a connection; the phone's own service may do the same; the app itself never receives the sound, only the words, and never sends it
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

/** The phone's speech service, in the shape the browser's has. */
class PhoneRecogniser implements Recogniser {
  lang = 'en-GB';
  interimResults = true;
  continuous = false;
  maxAlternatives = 1;
  onresult: Recogniser['onresult'] = null;
  onerror: Recogniser['onerror'] = null;
  onend: Recogniser['onend'] = null;
  private off: () => void = () => undefined;
  private end(): void {
    this.off();
    this.off = () => undefined;
    this.onend?.();
  }
  start(): void {
    this.off = onApp('speech', (v) => {
      const e = v as { text?: string; final?: boolean; error?: string; end?: boolean };
      if (typeof e.text === 'string') this.onresult?.({ results: [Object.assign([{ transcript: e.text }], { isFinal: e.final === true })] });
      if (e.error) this.onerror?.({ error: e.error });
      if (e.end) this.end();
    });
    askApp('speech.start', { lang: this.lang }).catch((e: unknown) => {
      this.onerror?.({ error: e instanceof DOMException && e.name === 'NotAllowedError' ? 'not-allowed' : 'service-not-allowed' });
      this.end();
    });
  }
  stop(): void { void askApp('speech.stop').catch(() => undefined); }
  abort(): void {
    this.off();
    void askApp('speech.abort').catch(() => undefined);
  }
}

function recogniserClass(): (new () => Recogniser) | undefined {
  if (isApp()) return PhoneRecogniser;
  const g = globalThis as unknown as { SpeechRecognition?: new () => Recogniser; webkitSpeechRecognition?: new () => Recogniser };
  return g.SpeechRecognition ?? g.webkitSpeechRecognition;
}

export const canListen = (): boolean => recogniserClass() !== undefined;

const ALLOW_IN_APP = 'The microphone is not allowed for this app. Allow it in the phone’s Settings under Apps, Food Diary, Permissions.';
const NO_SERVICE_IN_APP = 'This phone has no speech service this app can use. Type it instead.';
const REASON: Record<string, string> = {
  'not-allowed': 'The microphone is not allowed for this app. Allow it in Chrome under Settings, Site settings, Microphone.',
  'service-not-allowed': 'This browser does not allow speech here. Type it instead.',
  network: 'Speech needs a connection, and there is none right now. Type it instead.',
  server: 'The speech service did not answer. Try again, or type it instead.',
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
    if (e.error !== 'aborted') problem = (isApp() ? { 'not-allowed': ALLOW_IN_APP, 'service-not-allowed': NO_SERVICE_IN_APP }[e.error] : undefined) ?? REASON[e.error] ?? `Speech did not work (${e.error}). Type it instead.`;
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
