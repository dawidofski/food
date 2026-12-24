import { getProfile, healthDaysBetween, lsKey, mergeHealthDays, putActivities } from '@/data/db';
import { REPORTED_BURN_CEILING_KCAL } from '@/domain/expenditure';
import { computeTargets } from '@/domain/targets';
import { HEALTH_FIGURES, HEALTH_MAX, type Activity, type HealthDay, type HealthFigure } from '@/types/health';
import { addNewWeights } from './healthImport';

/**
 * What Health Connect holds. The Android app reads it itself and hands it straight to `readingsFrom` (see `healthApp.ts`).
 * The rest is for this page in a browser, where a small helper app passed it on: the first version of it sent steps, sleep
 * and weight (`v: 1`); the second sends everything it may read, walks and workouts included (`v: 2`). Both are accepted,
 * because an installed one goes on sending what it knew.
 *
 * A web page cannot read Health Connect; only an installed Android app can. The helper reads it and opens this app at
 * its own address with the figures after the `#`. That part of an address is never sent to a server.
 *
 * Any page could link here with figures of its own, so the helper sends a code it made up when it was installed, and
 * nothing is taken in until the person has said yes to that code once.
 */
export type HealthKind = 'steps' | 'sleep' | 'weight' | 'exercise' | 'energy' | 'heart' | 'body';
export type HealthReadings = {
  days: HealthDay[];
  weights: { date: string; kg: number }[];
  activities: Activity[];
  /** What the helper has not been allowed to read. */
  refused: HealthKind[];
};
/** Readings that came through a link, with the code of the app that sent them. */
export type HealthLink = HealthReadings & { token: string };

const PAIRED = lsKey('healthLink.paired');
const LAST = lsKey('healthLink.last');
const REFUSED = lsKey('healthLink.refused');
const NIGHT = lsKey('healthLink.night');
/** True of this phone only: a restored backup must not say a helper is connected that was never installed here. */
export const HEALTH_LINK_LS = [PAIRED, LAST, REFUSED, NIGHT];
const MARK = '#health=';
/** The helper sends thirty days. Anything much longer is not from it. */
const MAX_ROWS = 100;
const MAX_ACTIVITIES = 500;

const read = (k: string): string | null => {
  try {
    return localStorage.getItem(k);
  } catch {
    return null;
  }
};
export const isPaired = (token: string): boolean => read(PAIRED) === token;
export const hasHelper = (): boolean => read(PAIRED) !== null;
/** When figures last arrived, as an ISO time. */
export const lastHealthLink = (): string | null => read(LAST);
/** What the helper was not allowed to read the last time it sent anything. */
export const refusedKinds = (): HealthKind[] => kindsIn((read(REFUSED) ?? '').split(','));
/**
 * Why a night may be missing after the last reading: this app may not read sleep, none was there for the last 30 days, or
 * there were nights before. Null when nothing has been read.
 */
export function whyNoSleep(): 'refused' | 'none' | 'earlier' | null {
  const night = read(NIGHT);
  if (night === null) return null;
  return refusedKinds().includes('sleep') ? 'refused' : night === '' ? 'none' : 'earlier';
}
export const pairWith = (token: string): void => localStorage.setItem(PAIRED, token);
/** Forgets which app was connected, so the next one to send anything is asked about again. The figures and the time of the last reading stay. */
export function unpair(): void {
  localStorage.removeItem(PAIRED);
  localStorage.removeItem(REFUSED);
  localStorage.removeItem(NIGHT);
}

const KINDS: HealthKind[] = ['steps', 'sleep', 'weight', 'exercise', 'energy', 'heart', 'body'];
const kindsIn = (v: unknown): HealthKind[] => (Array.isArray(v) ? KINDS.filter((k) => v.includes(k)) : []);

/** A real calendar day: `2026-02-31` parses as one in March, and a day like that would make the next backup unreadable. */
function isRealDay(d: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || d < '2000-01-01') return false;
  const t = new Date(`${d}T00:00:00Z`);
  return Number.isFinite(t.getTime()) && t.toISOString().slice(0, 10) === d;
}

const inRange = (v: unknown, min: number, max: number): v is number => typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max;

/** The least a figure can be and still be a reading. Anything else is left out, never corrected. */
const LEAST: Partial<Record<HealthFigure, number>> = { sleepMinutes: 1, steps: 1, energyBurnedKcal: 1, restingHr: 20, avgHr: 20, maxHr: 20, sleepHr: 20, spo2Pct: 50, systolic: 50, diastolic: 20, vo2max: 5, bodyFatPct: 2, hrvMs: 1 };
const MOST: Partial<Record<HealthFigure, number>> = { steps: 200_000, energyBurnedKcal: REPORTED_BURN_CEILING_KCAL };
const ONE_DECIMAL: HealthFigure[] = ['vo2max', 'bodyFatPct', 'spo2Pct'];

function dayFrom(o: Record<string, unknown>, date: string): HealthDay {
  const row: HealthDay = { date };
  for (const k of HEALTH_FIGURES) {
    const v = o[k];
    // Samsung's own score is never sent, so a figure under that name is not from the app.
    if (k === 'sleepScore' || !inRange(v, LEAST[k] ?? 0, MOST[k] ?? HEALTH_MAX[k])) continue;
    row[k] = ONE_DECIMAL.includes(k) ? Math.round(v * 10) / 10 : Math.round(v);
  }
  return row;
}

function activityFrom(v: unknown, now: number): Activity[] {
  if (typeof v !== 'object' || v === null) return [];
  const o = v as Record<string, unknown>;
  const start = typeof o.start === 'string' ? Date.parse(o.start) : NaN;
  const end = typeof o.end === 'string' ? Date.parse(o.end) : NaN;
  if (!Number.isInteger(o.type) || !inRange(start, Date.UTC(2000, 0, 1), now + 86_400_000) || !(end > start) || end - start > 2 * 86_400_000) return [];
  const startAt = new Date(start).toISOString();
  return [{
    id: `hc:${startAt}|${o.type as number}`,
    type: o.type as number,
    ...(typeof o.title === 'string' && o.title.trim() !== '' ? { title: o.title.trim().slice(0, 80) } : {}),
    startAt,
    endAt: new Date(end).toISOString(),
    ...(inRange(o.kcal, 1, 20_000) ? { kcal: Math.round(o.kcal) } : {}),
    ...(inRange(o.distanceM, 1, 500_000) ? { distanceM: Math.round(o.distanceM) } : {}),
    ...(inRange(o.steps, 1, 200_000) ? { steps: Math.round(o.steps) } : {}),
    ...(inRange(o.avgHr, 20, 250) ? { avgHr: Math.round(o.avgHr) } : {}),
    ...(inRange(o.maxHr, 20, 250) ? { maxHr: Math.round(o.maxHr) } : {}),
    ...(inRange(o.hardMinutes, 0, (end - start) / 60_000 + 1) ? { hardMinutes: Math.round(o.hardMinutes) } : {}),
  }];
}

/** Readings as the phone gives them, checked. Null when they are not that; a figure out of range is left out, never corrected. */
export function readingsFrom(v: unknown, today: string): HealthReadings | null {
  if (typeof v !== 'object' || v === null) return null;
  const o = v as { v?: unknown; days?: unknown; weights?: unknown; activities?: unknown; no?: unknown };
  if ((o.v !== 1 && o.v !== 2) || !Array.isArray(o.days) || !Array.isArray(o.weights) || o.days.length > MAX_ROWS || o.weights.length > MAX_ROWS) return null;
  const isDay = (d: unknown): d is string => typeof d === 'string' && isRealDay(d) && d <= today;
  const read = (o.v === 1
    ? (o.days as unknown[][]).map(([date, steps, sleepMinutes]) => ({ date, steps, sleepMinutes }))
    : (o.days as unknown[])) as Record<string, unknown>[];
  const days = read.flatMap((d): HealthDay[] => {
    if (typeof d !== 'object' || d === null || !isDay(d.date)) return [];
    const row = dayFrom(d, d.date);
    // A whole day's burn is only that once the day is over.
    if (row.date === today) delete row.energyBurnedKcal;
    return Object.keys(row).length === 1 ? [] : [row];
  });
  const activities = o.v === 2 && Array.isArray(o.activities) ? o.activities.slice(0, MAX_ACTIVITIES).flatMap((a) => activityFrom(a, Date.now())) : [];
  const weights = (o.weights as unknown[][]).flatMap(([date, kg]) => (isDay(date) && inRange(kg, 20, 400) ? [{ date, kg: Math.round(kg * 10) / 10 }] : []));
  return { days, weights, activities, refused: kindsIn(o.no) };
}

/** Reads what the helper sent. Null for anything that is not that. */
export function parseHealthLink(hash: string, today: string): HealthLink | null {
  if (!hash.startsWith(MARK)) return null;
  try {
    const [token, body] = hash.slice(MARK.length).split('.');
    if (!token || !/^[A-Za-z0-9-]{16,64}$/.test(token) || !body) return null;
    const o: unknown = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(body.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0))));
    const readings = readingsFrom(o, today);
    return readings && { token, ...readings };
  } catch {
    return null;
  }
}

/** Takes the figures out of the address, so a reload or a copied link does not carry them again. */
export function takeHealthLink(today: string): HealthLink | null {
  const { hash, pathname, search } = window.location;
  if (!hash.startsWith(MARK)) return null;
  history.replaceState(history.state, '', pathname + search);
  return parseHealthLink(hash, today);
}

/** Counted through the day and sent again as they grow, so a smaller one is an older or a poorer count and is not taken. */
const GROWING: HealthFigure[] = ['steps', 'energyBurnedKcal', 'activeKcal', 'distanceM', 'floors'];

/**
 * Stores what arrived. The figures that grow through a day only ever go up. A
 * day's burn below the resting rate is not a whole day's (some phones share only what exercise burned), so it is left
 * out: it would pull the energy target down. Says when weights had nowhere to go: they are kept in the profile.
 */
export async function applyHealthLink(link: HealthReadings): Promise<{ needsProfile: boolean }> {
  const dates = link.days.map((d) => d.date).sort();
  if (dates.length > 0) {
    const have = new Map((await healthDaysBetween(dates[0]!, dates[dates.length - 1]!)).map((d) => [d.date, d]));
    const resting = computeTargets(await getProfile(), new Date()).rmrKcal;
    await mergeHealthDays(link.days.map((d) => {
      const row = { ...d };
      if (row.energyBurnedKcal !== undefined && row.energyBurnedKcal < resting) delete row.energyBurnedKcal;
      for (const k of GROWING) if (row[k] !== undefined) row[k] = Math.max(row[k], have.get(d.date)?.[k] ?? 0);
      return row;
    }));
  }
  if (link.activities.length > 0) await putActivities(link.activities);
  await addNewWeights(link.weights);
  localStorage.setItem(REFUSED, link.refused.join(','));
  localStorage.setItem(NIGHT, link.days.filter((d) => d.sleepMinutes !== undefined).map((d) => d.date).sort().pop() ?? '');
  localStorage.setItem(LAST, new Date().toISOString());
  return { needsProfile: link.weights.length > 0 && (await getProfile()) === null };
}
