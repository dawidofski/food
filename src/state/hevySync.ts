import { allWorkouts, saveWorkouts } from '@/data/db';
import { workoutFromApi, workoutsFromCsv } from '@/domain/hevy';
import type { Workout } from '@/types/health';
import { getHevyKey, hevyMark, lastHevySync, noteHevyProblem, noteHevySync } from './hevyKey';

const API = 'https://api.hevyapp.com/v1';
const BASE = `${API}/workouts`;
const TIMEOUT_MS = 20_000;
/** Opening the app again within this long does not ask Hevy again. */
export const HEVY_EVERY_MS = 30 * 60_000;
/** Read again from this long before the last sync, in case the phone's clock and Hevy's differ. Repeats change nothing. */
const OVERLAP_MS = 24 * 3_600_000;

const minute = (w: Workout): string => w.startAt.slice(0, 16);

async function page(path: string, key: string, get: typeof fetch, base = BASE): Promise<Record<string, unknown>> {
  let res: Response;
  try {
    res = await get(`${base}${path}`, { headers: { 'api-key': key }, signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch {
    throw new Error('Hevy could not be reached. Check the connection and try again.');
  }
  if (res.status === 401 || res.status === 403) throw new Error('Hevy did not accept that key. Hevy gives keys to Pro members only; copy it again from Hevy’s website.');
  if (res.status === 429) throw new Error('Hevy says there were too many requests. Try again in a few minutes.');
  if (!res.ok) throw new Error(`Hevy answered with an error (${res.status}). Try again later.`);
  const body: unknown = await res.json().catch(() => null);
  if (typeof body !== 'object' || body === null) throw new Error('Hevy’s answer could not be read.');
  return body as Record<string, unknown>;
}

async function pages(path: (n: number) => string, list: string, key: string, get: typeof fetch): Promise<unknown[]> {
  const out: unknown[] = [];
  for (let n = 1; ; n++) {
    const body = await page(path(n), key, get);
    const rows = body[list];
    if (!Array.isArray(rows)) throw new Error('Hevy’s answer could not be read.');
    out.push(...rows);
    if (rows.length === 0 || typeof body.page_count !== 'number' || n >= body.page_count) return out;
  }
}

/** Asks Hevy whose key this is and how many workouts it can see. Changes nothing here; throws, in words, when the key does not work. */
export async function testHevyKey(key: string, get: typeof fetch = fetch): Promise<{ name?: string; workouts?: number }> {
  const [who, count] = await Promise.all([page('/user/info', key.trim(), get, API), page('/count', key.trim(), get)]);
  const user = who.data as { username?: unknown; name?: unknown } | null | undefined;
  const name = [user?.username, user?.name].find((v): v is string => typeof v === 'string' && v.trim() !== '');
  return { ...(typeof count.workout_count === 'number' ? { workouts: count.workout_count } : {}), ...(name ? { name } : {}) };
}

let before: Promise<unknown> = Promise.resolve();

/**
 * Reads new, changed and deleted workouts from Hevy; everything, the first time or when `all` is asked for. Nothing is
 * written until every page has arrived, so a dropped connection leaves what was there. One at a time: a second call
 * waits for the first.
 */
export function syncHevy(all = false, get: typeof fetch = fetch): Promise<{ workouts: number }> {
  const mine = before.then(() => read(all, get));
  before = mine.catch(() => undefined);
  return mine;
}

async function read(all: boolean, get: typeof fetch): Promise<{ workouts: number }> {
  const key = getHevyKey();
  if (key === null) throw new Error('There is no Hevy key yet.');
  const startedAt = new Date().toISOString();
  try {
    const mark = hevyMark();
    const last = all ? null : lastHevySync();
    const put = new Map<string, Workout>();
    const gone = new Set<string>();
    let have: Workout[];
    if (last === null) {
      for (const v of await pages((n) => `?page=${n}&pageSize=10`, 'workouts', key, get)) {
        const w = workoutFromApi(v);
        if (w) put.set(w.id, w);
      }
      have = await allWorkouts();
      for (const w of have) if (w.id.startsWith('hevy:') && !put.has(w.id)) gone.add(w.id);
    } else {
      const since = new Date(new Date(last).getTime() - OVERLAP_MS).toISOString();
      const events = await pages((n) => `/events?page=${n}&pageSize=10&since=${encodeURIComponent(since)}`, 'events', key, get);
      // Newest first, so the first word on a workout is the one that stands.
      for (const e of events as { type?: unknown; id?: unknown; workout?: unknown }[]) {
        if (e?.type === 'deleted' && typeof e.id === 'string') {
          if (!put.has(`hevy:${e.id}`)) gone.add(`hevy:${e.id}`);
        } else {
          const w = workoutFromApi(e?.workout);
          if (w && !gone.has(w.id) && !put.has(w.id)) put.set(w.id, w);
        }
      }
      have = await allWorkouts();
    }
    // The same workout brought in from a file earlier gives way to Hevy's own record of it.
    const minutes = new Set([...put.values()].map(minute));
    for (const w of have) if (w.id.startsWith('csv:') && minutes.has(minute(w))) gone.add(w.id);
    // The key may have been removed or replaced while this was running; its answer is then nobody's.
    if (getHevyKey() !== key) throw new Error('The Hevy key was changed while its workouts were being read.');
    // A backup was brought in meanwhile. What changed since the old stamp is not enough to bring its workouts up to date.
    if (last !== null && hevyMark() !== mark) return await read(true, get);
    await saveWorkouts([...put.values()], [...gone]);
    // Stamped only if nothing else touched the workouts or the key while this was saving; the next sync then starts over.
    if (getHevyKey() === key && hevyMark() === mark) noteHevySync(startedAt);
    return { workouts: put.size };
  } catch (e) {
    if (getHevyKey() === key) noteHevyProblem(e instanceof Error ? e.message : 'The workouts could not be read.');
    throw e;
  }
}

let running: Promise<boolean> | null = null;

/** Syncs when there is a key and the last sync is old enough. Resolves true when it did; a failure is kept for Settings to show. */
export function syncHevyIfDue(now = Date.now(), get?: typeof fetch): Promise<boolean> {
  const last = lastHevySync();
  if (getHevyKey() === null || (last !== null && now - new Date(last).getTime() < HEVY_EVERY_MS)) return Promise.resolve(false);
  running ??= syncHevy(false, get).then(() => true, () => false).finally(() => { running = null; });
  return running;
}

/** Adds the workouts in a Hevy CSV export. One already read over the connection is left as it is. */
export async function addHevyFile(text: string): Promise<{ added: number; already: number }> {
  const rows = workoutsFromCsv(text);
  const have = await allWorkouts();
  const synced = new Set(have.filter((w) => w.id.startsWith('hevy:')).map(minute));
  const known = new Set(have.map((w) => w.id));
  const put = rows.filter((w) => !synced.has(minute(w)));
  await saveWorkouts(put);
  const added = put.filter((w) => !known.has(w.id)).length;
  return { added, already: rows.length - added };
}
