/**
 * The Android app around this page (`android/`), when there is one. In a browser there is none, `isApp()` is false and
 * nothing here is used.
 *
 * The page asks by name and gets an answer; the app can also speak up by itself, for a tap on a widget or a word heard.
 */
type Host = {
  /** Takes `{"id":1,"what":"health.read","data":…}`; the answer comes through `window.fdNative`. */
  post(message: string): void;
  /** Whether the phone itself is set to dark. */
  dark(): boolean;
  version(): string;
  /** The page where a newer version would be. */
  updates(): string;
  /** The settings the app holds for the page, as one JSON object, or '' when it was never given any. */
  kept(): string;
  keepAll(settings: string): void;
  keep(key: string, value: string): void;
  forget(key: string): void;
};
type Reply = { id: number; value?: unknown; error?: { name: string; message: string } } | { event: string; value: unknown };
type HostWindow = Window & { FoodDiaryAndroid?: Host; fdNative?: (r: Reply) => void };

export const host = (): Host | undefined => (typeof window === 'undefined' ? undefined : (window as HostWindow).FoodDiaryAndroid);

/** True inside the Android app. */
export const isApp = (): boolean => host() !== undefined;
export const appVersion = (): string => host()?.version() ?? '';
export const updatesUrl = (): string => host()?.updates() ?? '';
/** What the phone is set to, or undefined in a browser, which answers that itself. */
export const phoneIsDark = (): boolean | undefined => host()?.dark();

const waiting = new Map<number, { ok: (v: unknown) => void; no: (e: Error) => void }>();
const listeners = new Map<string, Set<(v: unknown) => void>>();
let next = 1;

function receive(r: Reply): void {
  if ('event' in r) {
    listeners.get(r.event)?.forEach((fn) => fn(r.value));
    return;
  }
  const w = waiting.get(r.id);
  waiting.delete(r.id);
  if (r.error) w?.no(new DOMException(r.error.message, r.error.name));
  else w?.ok(r.value);
}
const listenOnce = (): void => { (window as HostWindow).fdNative ??= receive; };

/** Asks the app for something. Rejects with a `DOMException` whose name says why. */
export function askApp<T>(what: string, data: unknown = null): Promise<T> {
  const h = host();
  if (!h) return Promise.reject(new DOMException('There is no app around this page.', 'NotSupportedError'));
  listenOnce();
  return new Promise<T>((ok, no) => {
    const id = next++;
    waiting.set(id, { ok: ok as (v: unknown) => void, no });
    h.post(JSON.stringify({ id, what, data }));
  });
}

/** Hears what the app says by itself. Returns how to stop. */
export function onApp(event: string, fn: (value: unknown) => void): () => void {
  if (!isApp()) return () => undefined;
  listenOnce();
  const set = listeners.get(event) ?? new Set();
  listeners.set(event, set.add(fn));
  return () => { set.delete(fn); };
}
