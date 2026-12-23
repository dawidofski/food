import { lsKey } from '@/data/db';
import { appVersion, askApp, isApp } from '@/state/native';

/**
 * Newer versions of the Android app. The app itself asks the page it is published on which one is newest, fetches it and
 * hands it to Android, which only installs one signed with the same key; the diary stays where it is.
 */
const KEY = lsKey('update');
const DAY_MS = 86_400_000;

/** "1.13" is 13. The first number never changes. */
const buildOf = (version: string): number => Number(version.split('.')[1] ?? NaN);

type Kept = { latest: number; at: string };
function kept(): Kept | undefined {
  try {
    const k = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Kept | null;
    return k && Number.isInteger(k.latest) && typeof k.at === 'string' ? k : undefined;
  } catch {
    return undefined;
  }
}

/** Calls back whenever the app has found out which version is newest. */
const heard = new Set<() => void>();
export function onLookedForUpdate(f: () => void): () => void {
  heard.add(f);
  return () => { heard.delete(f); };
}

/** The newer version that is known to be there, such as "1.13", or undefined. */
export function newerVersion(): string | undefined {
  const k = isApp() ? kept() : undefined;
  return k && k.latest > buildOf(appVersion()) ? `1.${k.latest}` : undefined;
}

/** Asks which version is newest. Rejects when that could not be found out. */
export async function lookForUpdate(now: Date = new Date()): Promise<string | undefined> {
  const latest = await askApp<number>('update.check');
  localStorage.setItem(KEY, JSON.stringify({ latest, at: now.toISOString() } satisfies Kept));
  heard.forEach((f) => f());
  return newerVersion();
}

/** The same, once a day and without a word when it does not work. */
export async function lookForUpdateIfDue(now: Date = new Date()): Promise<void> {
  if (!isApp() || now.getTime() - Date.parse(kept()?.at ?? '1970-01-01') < DAY_MS) return;
  await lookForUpdate(now).catch(() => undefined);
}

/** "asked" once Android shows its own question, "allow" when the person must first let this app install. */
export const installUpdate = (): Promise<'asked' | 'allow'> => askApp('update.install');
