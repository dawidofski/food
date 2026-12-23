import { getProfile, lsKey, onEraseEverything } from '@/data/db';
import { localDayKey } from '@/domain/dayBoundary';
import { hardFrom } from '@/domain/heart';
import { applyHealthLink, isPaired, pairWith, readingsFrom, unpair } from './healthLink';
import { askApp } from './native';

/**
 * Health Connect, read by the Android app this page runs in. Nothing is read until the person has said yes here once;
 * that yes goes with "erase everything" and never travels in a backup, so another phone asks for itself.
 */

/** Kept where a browser keeps the helper's code. No link can carry it: a code there has at least 16 characters. */
const CONNECTED = 'android-app';
export const isConnected = (): boolean => isPaired(CONNECTED);

/** Set by "Not now" and by stopping, so opening the app does not ask again. A fact about this phone: no backup carries it. */
export const HEALTH_LATER_LS = lsKey('healthApp.later');
export const saidLater = (): boolean => {
  try {
    return localStorage.getItem(HEALTH_LATER_LS) === '1';
  } catch {
    return false;
  }
};
export const sayLater = (): void => {
  try {
    localStorage.setItem(HEALTH_LATER_LS, '1');
  } catch {
    /* asked again next time */
  }
};

/** Coming back to the app again within this long does not read again. */
export const READ_EVERY_MS = 60_000;

export type HealthRead =
  /** Read and stored. `empty`: Health Connect had nothing. `needsProfile`: there was a weight and no profile to keep it in. */
  | { state: 'stored'; empty: boolean; needsProfile: boolean }
  /** The phone gives this app no leave to read anything. */
  | { state: 'refused' }
  | { state: 'missing' }
  | { state: 'update' }
  /** Read not long ago, or not connected, so nothing was done. */
  | { state: 'skipped' };

let readAt = 0;
let running: Promise<HealthRead> | null = null;
/** Goes up when reading is stopped or everything is erased, so an answer still on its way is thrown away. */
let stopped = 0;
onEraseEverything(() => { stopped++; readAt = 0; running = null; });

async function readOnce(): Promise<HealthRead> {
  const asOf = stopped;
  const hard = hardFrom(await getProfile(), new Date());
  const a = await askApp<{ state: 'read' | 'refused' | 'missing' | 'update'; readings?: unknown }>('health.read', hard === undefined ? null : { hardFrom: hard });
  if (asOf !== stopped || !isConnected()) return { state: 'skipped' };
  if (a.state !== 'read') return { state: a.state };
  const readings = readingsFrom(a.readings, localDayKey(new Date()));
  if (!readings) throw new Error('What Health Connect gave could not be understood.');
  const { needsProfile } = await applyHealthLink(readings);
  readAt = Date.now();
  return { state: 'stored', needsProfile, empty: readings.days.length + readings.weights.length + readings.activities.length === 0 };
}

/** Reads what is new when connected. `now` reads even if it was only just done. */
export function readHealth(now = false): Promise<HealthRead> {
  if (!isConnected()) return Promise.resolve({ state: 'skipped' });
  if (running) return running;
  if (!now && Date.now() - readAt < READ_EVERY_MS && Date.now() >= readAt) return Promise.resolve({ state: 'skipped' });
  const mine = readOnce().finally(() => { if (running === mine) running = null; });
  running = mine;
  return mine;
}

/** Asks the phone for leave to read, then reads. Call from a tap: Android shows its own page. */
export async function connectHealth(): Promise<HealthRead> {
  const state = await askApp<'allowed' | 'refused' | 'missing' | 'update'>('health.allow');
  if (state !== 'allowed') return { state };
  pairWith(CONNECTED);
  return readHealth(true);
}

/** Stops reading. What has been stored stays. */
export function disconnectHealth(): void {
  stopped++;
  running = null;
  unpair();
  sayLater();
}

/** Health Connect's own page, where each kind of figure can be allowed or not. */
export const openHealthSettings = (): Promise<unknown> => askApp('health.settings');
