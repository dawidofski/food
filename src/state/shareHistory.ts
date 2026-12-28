import { activitiesBetween, allDoses, allEntriesIncludingTombstones, allHealthDays, allWorkouts, getProfile } from '@/data/db';
import { lastNDayKeys, localDayKey, localDayRange } from '@/domain/dayBoundary';
import { loggedAtOf } from '@/domain/entryDetails';
import { isKnownValue } from '@/domain/nutrients';
import { latestWeight } from '@/domain/progress';
import { readCompleteDays } from '@/state/completeDays';
import { loadDayHealths } from '@/state/dayHealth';
import { askApp } from '@/state/native';
import { loadRewards } from '@/state/rewards';
import { known, round, sharedDay } from '@/state/shareStats';
import { MEAL_SLOTS, type DiaryEntry } from '@/types/diary';
import type { Amounts } from '@/types/supplement';
import { NUTRIENT_KEYS } from '@/types/nutrients';

/**
 * The whole history for other apps: every entry, day and supplement, one row each. The diary lives in this page, which is
 * not there while the app is closed, so the Android app keeps a copy (`android/.../History.kt`) and only what changed is
 * sent to it. `docs/reading-from-another-app.md` describes the rows for whoever reads them.
 *
 * Unlike the summary, the entries carry the words the person logged: they asked for that. A figure that is absent is not
 * known, and is never zero.
 */
export type HistoryKind = 'entries' | 'supplements' | 'days';
type Row = { id: string; date: string; /** Orders the rows of one day. */ at: number; json: string };

/** An instant as local time with its offset, "2026-12-28T13:05:00.000+01:00". */
export function localMoment(iso: string): string {
  const d = new Date(iso);
  const minutes = -d.getTimezoneOffset();
  const two = (n: number): string => String(n).padStart(2, '0');
  const local = new Date(d.getTime() + minutes * 60_000).toISOString().slice(0, -1);
  return `${local}${minutes < 0 ? '-' : '+'}${two(Math.floor(Math.abs(minutes) / 60))}:${two(Math.abs(minutes) % 60)}`;
}
const moment = (iso: string | undefined): string | undefined => (iso === undefined ? undefined : localMoment(iso));

/** The processing class, when it is one: 4 whatever else is in it, any other only when every food has one. 1 may just mean "not said". */
function novaOf(e: DiaryEntry): number | undefined {
  const group = e.classification?.novaGroup;
  if (group === 4) return 4;
  return e.items.length > 0 && e.items.every((i) => i.source === 'dataset' || ((i.source === 'off' || i.source === 'ai') && i.classification.novaGroup > 1)) ? group : undefined;
}

export function sharedEntry(e: DiaryEntry) {
  const nutrients = Object.fromEntries(NUTRIENT_KEYS.flatMap((k) => (isKnownValue(e.nutrients[k]) && e.coverage[k] !== 'unknown' ? [[k, round(e.nutrients[k])]] : [])));
  return {
    v: 1,
    id: e.id,
    date: localDayKey(e.at),
    ...known({ loggedAt: moment(loggedAtOf(e)), eatenAt: moment(e.eatenAt) }),
    timeUnknown: e.timeUnknown === true,
    meal: e.meal !== undefined && MEAL_SLOTS.includes(e.meal) ? e.meal : 'other',
    label: e.rawText,
    nutrients,
    atLeast: Object.keys(nutrients).filter((k) => e.coverage[k as keyof typeof e.coverage] !== 'known'),
    flags: { alcohol: e.classification?.alcohol === true, sweetDrink: e.classification?.sweetDrink === true, ...known({ nova: novaOf(e) }) },
    ...known({ tags: e.tags, tagsGuessed: e.tagsGuessed, waterMl: e.waterMl, alcoholG: e.alcoholG }),
    state: e.state === 'active' ? 'live' : e.state === 'superseded' ? 'revised' : 'deleted',
    ...known({ replaces: e.revisionOf, replacedBy: e.supersededBy }),
  };
}

/** Everything ever saved but what was called off at a warning, which was never eaten. */
const eaten = (rows: DiaryEntry[]): DiaryEntry[] => rows.filter((e) => e.userAction !== 'cancelled');

export const entryRows = (rows: DiaryEntry[]): Row[] =>
  eaten(rows).map((e) => { const s = sharedEntry(e); return { id: e.id, date: s.date, at: Date.parse(e.at), json: JSON.stringify(s) }; });

export async function supplementRows(): Promise<Row[]> {
  return (await allDoses()).map((d) => ({
    id: d.id, date: d.date, at: d.loggedAt === undefined ? 0 : Date.parse(d.loggedAt),
    json: JSON.stringify({
      v: 1, id: d.id, date: d.date, name: d.name, units: d.units, unit: d.unit,
      amounts: Object.fromEntries(Object.entries(d.amounts as Amounts).map(([k, v]) => [k, round(v * d.units)])),
      ...known({ loggedAt: moment(d.loggedAt) }),
    }),
  }));
}

/** Every day from the first anything is known of up to today, as in the summary, with `complete` on those the person called so. */
export async function dayRows(now: Date, all: DiaryEntry[]): Promise<Row[]> {
  const today = localDayKey(now);
  const [profile, health, workouts, activities, rewards] = await Promise.all([
    getProfile(), allHealthDays(), allWorkouts(), activitiesBetween('1970-01-01T00:00:00.000Z', localDayRange(today).toISO), loadRewards(now),
  ]);
  const complete = readCompleteDays();
  const byDay = new Map<string, DiaryEntry[]>();
  for (const e of eaten(all)) {
    if (e.state !== 'active') continue;
    const key = localDayKey(e.at);
    byDay.set(key, [...(byDay.get(key) ?? []), e]);
  }
  const weights = profile?.weightLog ?? [];
  const trained = [...workouts, ...activities].reduce<string | undefined>((a, x) => (a === undefined || x.startAt < a ? x.startAt : a), undefined);
  const first = [...byDay.keys(), ...health.map((h) => h.date), ...complete, ...weights.map((w) => w.date), ...(trained ? [localDayKey(trained)] : [])].reduce((a, k) => (k < a ? k : a), '9999');
  if (first > today) return [];
  const count = Math.round((Date.parse(today) - Date.parse(first)) / 86_400_000) + 1;
  const scores = new Map(rewards.days.map((d) => [d.key, d.score ?? d.soFar]));
  const kgOn = new Map(weights.map((w) => [w.date, w.kg]));
  const kg = latestWeight(profile)?.kg;
  return (await loadDayHealths(lastNDayKeys(now, count))).map((h) => {
    const day = sharedDay(h, byDay.get(h.key) ?? [], { kg, kgOn, food: scores.get(h.key) });
    return { id: h.key, date: h.key, at: 0, json: JSON.stringify({ v: 1, ...day, ...(complete.has(h.key) ? { complete: true } : {}) }) };
  });
}

/** Two 32-bit FNV-style sums: enough to notice that a row is another than the one the app has. */
function sumOf(s: string): string {
  let a = 0x811c9dc5;
  let b = 0x1234567;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193);
    b = Math.imul(b + c, 0x5bd1e995) ^ (b >>> 15);
  }
  return `${(a >>> 0).toString(36)}.${(b >>> 0).toString(36)}`;
}

/** So many rows go across at once: a few hundred kilobytes. */
const CHUNK = 300;

/** Sends what the app's copy does not have yet and names what is gone. The last message says the copy is whole again. */
async function share(kind: HistoryKind, rows: Row[], wanted: () => boolean): Promise<void> {
  const have = await askApp<Record<string, string>>('history.have', { kind });
  const now = new Set(rows.map((r) => r.id));
  const news = rows.map((r) => ({ ...r, sum: sumOf(r.json) })).filter((r) => have[r.id] !== r.sum);
  const gone = Object.keys(have).filter((id) => !now.has(id));
  for (let i = 0; i === 0 || i < news.length; i += CHUNK) {
    if (!wanted()) return;
    const done = i + CHUNK >= news.length;
    await askApp('history.set', { kind, rows: news.slice(i, i + CHUNK), gone: done ? gone : [], done });
  }
}

/** `wanted` says whether this is still the latest look at the diary; an overtaken one stops, and the next sends the rest. */
export async function shareHistory(now: Date, wanted: () => boolean = () => true): Promise<void> {
  const all = await allEntriesIncludingTombstones();
  // The entries first: they are what must not be missed when the app is closed a moment later.
  await share('entries', entryRows(all), wanted);
  if (wanted()) await share('supplements', await supplementRows(), wanted);
  if (wanted()) await share('days', await dayRows(now, all), wanted);
}
