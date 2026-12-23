import { onEraseEverything } from '@/data/db';
import { askApp, isApp } from './native';

// Pictures of labels lie in the app's own temporary folder until the next one is taken.
onEraseEverything(() => { if (isApp()) void askApp('photos.forget').catch(() => undefined); });

/**
 * Files outside the app on Android, picked in the phone's own file window. The app keeps leave to write to a picked file
 * until it is moved or deleted, so unlike in a browser there is nothing to allow again.
 */
export type AppFile = { app: true; uri: string };

export const isAppFile = (h: unknown): h is AppFile => typeof h === 'object' && h !== null && (h as AppFile).app === true;

/** Null when the person closed the window without choosing. */
export async function pickAppFile(name: string): Promise<{ handle: AppFile; name: string } | null> {
  const f = await askApp<{ uri: string; name: string } | null>('file.pick', { name });
  return f && { handle: { app: true, uri: f.uri }, name: f.name };
}

/** Resolves once the whole text is in the file, and rejects when it is not. */
export const writeAppFile = (f: AppFile, text: string): Promise<unknown> => askApp('file.write', { uri: f.uri, text });

export const mayWriteAppFile = (f: AppFile): Promise<boolean> => askApp<boolean>('file.may', { uri: f.uri });

/** Asks where to put a copy and writes it there. False when the person closed the window without choosing. */
export async function saveInApp(name: string, text: string): Promise<boolean> {
  if (!isApp()) return false;
  const f = await pickAppFile(name);
  if (!f) return false;
  await writeAppFile(f.handle, text);
  return true;
}
