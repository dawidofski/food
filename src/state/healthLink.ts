import { getProfile, healthDaysBetween, lsKey, mergeHealthDays } from '@/data/db';
import type { HealthDay } from '@/types/health';
import { addNewWeights } from './healthImport';

/**
 * Steps, sleep and weight from Health Connect, handed over by the small helper app (`android/`).
 *
 * A web page cannot read Health Connect; only an installed Android app can. The helper reads it and opens this app at
 * its own address with the figures after the `#`. That part of an address is never sent to a server.
 *
 * Any page could link here with figures of its own, so the helper sends a code it made up when it was installed, and
 * nothing is taken in until the person has said yes to that code once.
 */
export type HealthKind = 'steps' | 'sleep' | 'weight';
export type HealthLink = {
  token: string;
  days: HealthDay[];
  weights: { date: string; kg: number }[];
  /** What the helper has not been allowed to read. */
  refused: HealthKind[];
};

const PAIRED = lsKey('healthLink.paired');
const LAST = lsKey('healthLink.last');
const REFUSED = lsKey('healthLink.refused');
/** True of this phone only: a restored backup must not say a helper is connected that was never installed here. */
export const HEALTH_LINK_LS = [PAIRED, LAST, REFUSED];
const MARK = '#health=';
/** The helper sends thirty days. Anything much longer is not from it. */
const MAX_ROWS = 100;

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
export const pairWith = (token: string): void => localStorage.setItem(PAIRED, token);

const KINDS: HealthKind[] = ['steps', 'sleep', 'weight'];
const kindsIn = (v: unknown): HealthKind[] => (Array.isArray(v) ? KINDS.filter((k) => v.includes(k)) : []);

/** A real calendar day: `2026-02-31` parses as one in March, and a day like that would make the next backup unreadable. */
function isRealDay(d: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || d < '2000-01-01') return false;
  const t = new Date(`${d}T00:00:00Z`);
  return Number.isFinite(t.getTime()) && t.toISOString().slice(0, 10) === d;
}

const inRange = (v: unknown, min: number, max: number): v is number => typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max;

/** Reads what the helper sent. Null for anything that is not that; a figure out of range is left out, never corrected. */
export function parseHealthLink(hash: string, today: string): HealthLink | null {
  if (!hash.startsWith(MARK)) return null;
  try {
    const [token, body] = hash.slice(MARK.length).split('.');
    if (!token || !/^[A-Za-z0-9-]{16,64}$/.test(token) || !body) return null;
    const o = JSON.parse(atob(body.replace(/-/g, '+').replace(/_/g, '/'))) as { v?: unknown; days?: unknown; weights?: unknown; no?: unknown };
    if (o.v !== 1 || !Array.isArray(o.days) || !Array.isArray(o.weights) || o.days.length > MAX_ROWS || o.weights.length > MAX_ROWS) return null;
    const isDay = (d: unknown): d is string => typeof d === 'string' && isRealDay(d) && d <= today;
    const days = (o.days as unknown[][]).flatMap(([date, steps, sleep]): HealthDay[] => {
      if (!isDay(date)) return [];
      const row: HealthDay = {
        date,
        ...(inRange(steps, 1, 200_000) ? { steps: Math.round(steps) } : {}),
        ...(inRange(sleep, 1, 1440) ? { sleepMinutes: Math.round(sleep) } : {}),
      };
      return row.steps === undefined && row.sleepMinutes === undefined ? [] : [row];
    });
    const weights = (o.weights as unknown[][]).flatMap(([date, kg]) => (isDay(date) && inRange(kg, 20, 400) ? [{ date, kg: Math.round(kg * 10) / 10 }] : []));
    return { token, days, weights, refused: kindsIn(o.no) };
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

/**
 * Stores what arrived. Steps only ever go up: today's count is sent again each time it has grown, and a count the person
 * typed is not replaced by a smaller one. Says when weights had nowhere to go: they are kept in the profile.
 */
export async function applyHealthLink(link: HealthLink): Promise<{ needsProfile: boolean }> {
  const dates = link.days.map((d) => d.date).sort();
  if (dates.length > 0) {
    const have = new Map((await healthDaysBetween(dates[0]!, dates[dates.length - 1]!)).map((d) => [d.date, d.steps ?? 0]));
    await mergeHealthDays(link.days.map((d) => (d.steps === undefined ? d : { ...d, steps: Math.max(d.steps, have.get(d.date) ?? 0) })));
  }
  await addNewWeights(link.weights);
  localStorage.setItem(REFUSED, link.refused.join(','));
  localStorage.setItem(LAST, new Date().toISOString());
  return { needsProfile: link.weights.length > 0 && (await getProfile()) === null };
}

/** Opens the helper, which reads Health Connect and comes straight back. Works only from a tap. */
export const HELPER_LINK = 'intent://sync#Intent;scheme=fooddiaryhealth;package=app.fooddiary.health;end';

/** Where the helper is published: this app's own repository, worked out from the address it is served from. */
export function helperDownload(host = window.location.hostname, path = window.location.pathname): string | null {
  const owner = /^([a-z0-9-]+)\.github\.io$/i.exec(host)?.[1];
  const repo = path.split('/')[1];
  return owner && repo ? `https://github.com/${owner}/${repo}/releases/download/health-helper/food-diary-health.apk` : null;
}
