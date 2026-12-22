import { lsKey } from '@/data/db';

/**
 * The person's own Hevy API key. It lives in this browser only: never exported, never in a backup, and sent to
 * api.hevyapp.com and nowhere else. In its own file so the backup code can name it without loading the sync.
 */
export const HEVY_KEY_LS = lsKey('hevy.key');
const SYNCED = lsKey('hevy.lastSync');
const PROBLEM = lsKey('hevy.problem');
/** True of this phone and moment only, so a backup neither carries these nor brings them back. */
export const HEVY_STATE_LS = [SYNCED, PROBLEM];

const read = (k: string): string | null => {
  try {
    const v = localStorage.getItem(k);
    return v !== null && v.trim() !== '' ? v : null;
  } catch {
    return null;
  }
};

export const getHevyKey = (): string | null => read(HEVY_KEY_LS);
/** When the last sync that finished was started, as an ISO time. */
export const lastHevySync = (): string | null => read(SYNCED);
/** Why the newest sync failed, in words for the screen; null once one has worked. */
export const hevyProblem = (): string | null => read(PROBLEM);

/** Throws if storage is unavailable, so the screen can say so. A new key may be another account, so it reads everything again. */
export function setHevyKey(key: string): void {
  localStorage.setItem(HEVY_KEY_LS, key.trim());
  localStorage.removeItem(SYNCED);
  localStorage.removeItem(PROBLEM);
}

let epoch = 0;
/** Changes whenever what was last read from Hevy may no longer match what is stored here. */
export const hevyMark = (): string => `${epoch}|${read(SYNCED) ?? ''}`;

/** After a backup is brought in: the stored workouts are no longer the ones the last sync left, so the next reads everything. */
export function forgetHevySync(): void {
  epoch++;
  localStorage.removeItem(SYNCED);
}

/** Forgets the key. The workouts already read stay. */
export function clearHevyKey(): void {
  for (const k of [HEVY_KEY_LS, SYNCED, PROBLEM]) {
    try {
      localStorage.removeItem(k);
    } catch {
      /* nothing to clear in unreadable storage */
    }
  }
}

export function noteHevySync(startedAt: string): void {
  localStorage.setItem(SYNCED, startedAt);
  localStorage.removeItem(PROBLEM);
}
export function noteHevyProblem(why: string): void {
  try {
    localStorage.setItem(PROBLEM, why);
  } catch {
    /* the screen that asked for the sync still says it */
  }
}
