import { cellNumber, parseCsv } from './csv';
import { localDayKey } from './dayBoundary';
import type { HealthDay, HealthFigure } from '@/types/health';

/**
 * Reads the files Samsung Health writes with "Download personal data".
 *
 * The layout was checked against real exports from three phones (2019 to 2026): the first line is `type,version,n`, the
 * second the column names, each row ends in one comma more than the header, and which columns exist, and their order,
 * change between versions. So columns are found by name and everything not needed is ignored.
 */

export type SamsungKind = 'steps' | 'sleep' | 'weight' | 'energy';
export type SamsungFile = { name: string; text: string };
export type SamsungImport = {
  days: HealthDay[];
  weights: { date: string; kg: number }[];
  /** Files that were recognised, and how many days each gave. */
  read: { kind: SamsungKind; days: number }[];
  /** Names of files that are none of the four kinds, or that could not be read. */
  notUsed: string[];
};

const KINDS: { type: string; kind: SamsungKind }[] = [
  { type: 'com.samsung.shealth.tracker.pedometer_day_summary', kind: 'steps' },
  { type: 'com.samsung.shealth.step_daily_trend', kind: 'steps' },
  { type: 'com.samsung.shealth.sleep', kind: 'sleep' },
  { type: 'com.samsung.health.weight', kind: 'weight' },
  { type: 'com.samsung.shealth.calories_burned.details', kind: 'energy' },
];
/** The device id Samsung gives the row that already combines the phone and the watch. The same on every export seen. */
const COMBINED = 'VfS0qUERdZ';

/** `com.samsung.shealth.sleep.20260803172487.csv` → its type and when it was exported. Null for any other file. */
export function samsungFileName(name: string): { kind: SamsungKind; type: string; stamp: string } | null {
  const m = /^(.+?)\.(\d{12,14})(?: ?\(\d+\))?\.csv$/i.exec(name);
  const k = m && KINDS.find((x) => x.type === m[1]);
  return m && k ? { kind: k.kind, type: k.type, stamp: m[2]!.slice(0, 12) } : null;
}

type Row = (column: string) => string | undefined;

function rowsOf(text: string): { type: string; rows: Row[] } | null {
  const all = parseCsv(text);
  const type = all[0]?.[0]?.trim() ?? '';
  const header = all[1];
  if (!type.startsWith('com.samsung.') || !header) return null;
  const at = new Map(header.map((h, i) => [h.trim(), i]));
  return { type, rows: all.slice(2).map((r) => (c) => (at.has(c) ? r[at.get(c)!] : undefined)) };
}

/** `day_time` is the local date: as UTC midnight in milliseconds in older versions, as text in newer ones. Never shifted. */
function dayOf(v: string | undefined): string | undefined {
  if (v === undefined) return undefined;
  if (/^\d{11,14}$/.test(v)) return new Date(Number(v)).toISOString().slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10) : undefined;
}

/** Times are UTC with the offset in a column of its own. Without a usable offset, this phone's zone is used. */
function instantOf(v: string | undefined, offset: string | undefined): { ms: number; day: string; /** Minutes after midnight there. */ minute: number } | undefined {
  if (v === undefined || v.trim() === '') return undefined;
  const ms = /^\d{11,14}$/.test(v) ? Number(v) : Date.parse(`${v.trim().replace(' ', 'T')}Z`);
  if (!Number.isFinite(ms)) return undefined;
  const o = /^UTC([+-])(\d{2}):?(\d{2})$/.exec(offset?.trim() ?? '');
  if (!o) return { ms, day: localDayKey(new Date(ms)), minute: new Date(ms).getHours() * 60 + new Date(ms).getMinutes() };
  const shift = (o[1] === '-' ? -1 : 1) * (Number(o[2]) * 60 + Number(o[3])) * 60_000;
  const there = new Date(ms + shift);
  return { ms, day: there.toISOString().slice(0, 10), minute: there.getUTCHours() * 60 + there.getUTCMinutes() };
}

/** Samsung writes a row per device, one combined row and sometimes stale repeats, so rows are never added together. */
function steps(rows: Row[]): Map<string, number> {
  const combined = new Map<string, number>();
  const single = new Map<string, number>();
  for (const r of rows) {
    const day = dayOf(r('day_time'));
    const n = cellNumber(r('step_count') ?? r('count'));
    // 0 is a day the counter was not worn or carried, not a day without a step.
    if (day === undefined || n === undefined || n <= 0 || n > 200_000) continue;
    const into = r('deviceuuid') === COMBINED || r('source_type') === '-2' ? combined : single;
    into.set(day, Math.max(into.get(day) ?? 0, Math.round(n)));
  }
  return new Map([...single, ...combined]);
}

/** The longest sleep that ended on the day, so a nap never replaces the night: its length, when it began and ended, and its score when it has one. */
function sleep(rows: Row[]): Record<'score' | 'minutes' | 'bed' | 'wake', Map<string, number>> {
  const best = new Map<string, { long: number; wake: number; score?: number }>();
  for (const r of rows) {
    const offset = r('com.samsung.health.sleep.time_offset');
    const start = instantOf(r('com.samsung.health.sleep.start_time'), offset);
    const end = instantOf(r('com.samsung.health.sleep.end_time'), offset);
    if (start === undefined || end === undefined) continue;
    const long = Math.round((end.ms - start.ms) / 60_000);
    if (long <= 0 || long > 1440) continue;
    const n = cellNumber(r('sleep_score'));
    const had = best.get(end.day);
    if (!had || long > had.long) best.set(end.day, { long, wake: end.minute, ...(n !== undefined && n > 0 && n <= 100 ? { score: Math.round(n) } : {}) });
  }
  return {
    score: new Map([...best].flatMap(([d, b]) => (b.score === undefined ? [] : [[d, b.score] as const]))),
    minutes: new Map([...best].map(([d, b]) => [d, b.long])),
    wake: new Map([...best].map(([d, b]) => [d, b.wake])),
    // Minutes after noon of the day before. One that began earlier than that is not a night.
    bed: new Map([...best].map(([d, b]) => [d, b.wake + 720 - b.long] as const).filter(([, at]) => at >= 0)),
  };
}

/** The last weigh-in of each day. */
function weights(rows: Row[]): Map<string, number> {
  const last = new Map<string, { ms: number; kg: number }>();
  for (const r of rows) {
    const t = instantOf(r('start_time'), r('time_offset'));
    const kg = cellNumber(r('weight'));
    if (t === undefined || kg === undefined || kg < 20 || kg > 400) continue;
    const had = last.get(t.day);
    if (!had || t.ms > had.ms) last.set(t.day, { ms: t.ms, kg: Math.round(kg * 10) / 10 });
  }
  return new Map([...last].map(([d, w]) => [d, w.kg]));
}

/** Resting plus active, both needed. A repeated day is sometimes all zeros, so the largest counts. */
function energy(rows: Row[]): Map<string, number> {
  const P = 'com.samsung.shealth.calories_burned.';
  const out = new Map<string, number>();
  for (const r of rows) {
    const day = dayOf(r(`${P}day_time`) ?? r('day_time'));
    const rest = cellNumber(r(`${P}rest_calorie`));
    const active = cellNumber(r(`${P}active_calorie`));
    if (day === undefined || rest === undefined || active === undefined || rest <= 0) continue;
    const kcal = Math.round(rest + active);
    if (kcal < 500 || kcal > 15_000) continue;
    out.set(day, Math.max(out.get(day) ?? 0, kcal));
  }
  return out;
}

/**
 * Everything usable in the chosen files. A day that was not over when the export was made is left out for steps and
 * energy: half a day's figure would be kept as if it were the whole day's.
 */
export function readSamsung(files: SamsungFile[], today: string): SamsungImport {
  const days = new Map<string, HealthDay>();
  const allWeights = new Map<string, number>();
  const read: SamsungImport['read'] = [];
  const notUsed: string[] = [];
  const figure = (key: HealthFigure, from: Map<string, number>, before?: string) => {
    let n = 0;
    for (const [date, v] of from) {
      if (date > today || (before !== undefined && date >= before)) continue;
      const row = days.get(date) ?? { date };
      row[key] = key === 'sleepScore' || key === 'sleepMinutes' || key === 'bedAt' || key === 'wakeAt' ? v : Math.max(row[key] ?? 0, v);
      days.set(date, row);
      n++;
    }
    return n;
  };
  for (const f of files) {
    const parsed = rowsOf(f.text);
    const kind = parsed && KINDS.find((k) => k.type === parsed.type)?.kind;
    if (!parsed || !kind) {
      notUsed.push(f.name);
      continue;
    }
    const stamp = /\.(\d{4})(\d{2})(\d{2})\d{4,6}(?: ?\(\d+\))?\.csv$/i.exec(f.name);
    const exported = stamp ? `${stamp[1]}-${stamp[2]}-${stamp[3]}` : today;
    const before = exported < today ? exported : today;
    let n = 0;
    if (kind === 'steps') n = figure('steps', steps(parsed.rows), before);
    else if (kind === 'energy') n = figure('energyBurnedKcal', energy(parsed.rows), before);
    else if (kind === 'sleep') {
      const nights = sleep(parsed.rows);
      figure('sleepScore', nights.score);
      figure('bedAt', nights.bed);
      figure('wakeAt', nights.wake);
      n = figure('sleepMinutes', nights.minutes);
    }
    else for (const [date, kg] of weights(parsed.rows)) if (date <= today) { allWeights.set(date, kg); n++; }
    read.push({ kind, days: n });
  }
  const byDate = <T extends { date: string }>(a: T, b: T) => (a.date < b.date ? -1 : 1);
  return { days: [...days.values()].sort(byDate), weights: [...allWeights].map(([date, kg]) => ({ date, kg })).sort(byDate), read, notUsed };
}
