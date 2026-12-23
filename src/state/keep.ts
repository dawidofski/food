import { host } from './native';

/** Every key this app writes begins so (`lsKey` in `src/data/db.ts`). */
const OURS = 'fd.';

/**
 * Android's web view puts localStorage on the disk several seconds after it was written, so a weight or a setting saved
 * just before the app is swept away was lost. In the Android app each of our keys is therefore also handed to the app,
 * which writes it at once, and what the app holds is put back before anything here is read.
 *
 * Returns how to stop, for the tests. In a browser it does nothing.
 */
export function keepInApp(): () => void {
  const h = host();
  if (!h) return () => undefined;
  const { setItem, removeItem } = Storage.prototype;
  const ours = (): string[] => Object.keys(localStorage).filter((k) => k.startsWith(OURS));

  const held = h.kept();
  if (held === '') {
    // The first time: whatever an older version left here is handed over.
    h.keepAll(JSON.stringify(Object.fromEntries(ours().map((k) => [k, localStorage.getItem(k)]))));
  } else {
    const all = JSON.parse(held) as Record<string, string>;
    for (const k of ours()) if (!(k in all)) localStorage.removeItem(k);
    for (const [k, v] of Object.entries(all)) if (localStorage.getItem(k) !== v) localStorage.setItem(k, v);
  }

  const mine = (s: Storage, k: string): boolean => s === localStorage && k.startsWith(OURS);
  Storage.prototype.setItem = function (k: string, v: string) {
    setItem.call(this, k, v);
    if (mine(this, String(k))) h.keep(String(k), String(v));
  };
  Storage.prototype.removeItem = function (k: string) {
    removeItem.call(this, k);
    if (mine(this, String(k))) h.forget(String(k));
  };
  return () => { Object.assign(Storage.prototype, { setItem, removeItem }); };
}

// `main.tsx` imports this before anything that reads a setting.
keepInApp();
