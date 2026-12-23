import { cellNumber, parseCsv } from './csv';
import type { Workout, WorkoutSet } from '@/types/health';

/** Reads Hevy's own formats into this app's `Workout`. Nothing here reaches the network. */

const TYPES = ['normal', 'warmup', 'dropset', 'failure'] as const;
const setType = (v: unknown): WorkoutSet['type'] => TYPES.find((t) => t === v) ?? 'normal';
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

function makeSet(type: unknown, n: { weightKg?: unknown; reps?: unknown; distanceM?: unknown; durationS?: unknown }): WorkoutSet {
  const out: WorkoutSet = { type: setType(type) };
  for (const k of ['weightKg', 'reps', 'distanceM', 'durationS'] as const) {
    const v = n[k];
    if (typeof v === 'number' && Number.isFinite(v)) out[k] = v;
  }
  return out;
}

/** Hevy's documentation gives every time in UTC. One that arrives without saying so must not be read as this phone's own time. */
const apiTime = (t: string): Date => new Date(/^\d{4}-\d{2}-\d{2}T[\d:.]+$/.test(t.trim()) ? `${t.trim()}Z` : t);

/** One workout from the API, or null when it has no id or no readable start. */
export function workoutFromApi(v: unknown): Workout | null {
  if (!isObj(v) || typeof v.id !== 'string' || v.id === '' || typeof v.start_time !== 'string') return null;
  const start = apiTime(v.start_time);
  if (!Number.isFinite(start.getTime())) return null;
  const end = typeof v.end_time === 'string' ? apiTime(v.end_time) : null;
  return {
    id: `hevy:${v.id}`,
    title: typeof v.title === 'string' && v.title.trim() !== '' ? v.title : 'Workout',
    startAt: start.toISOString(),
    ...(end && end > start ? { endAt: end.toISOString() } : {}),
    exercises: (Array.isArray(v.exercises) ? v.exercises : []).filter(isObj).map((x) => ({
      title: typeof x.title === 'string' ? x.title : 'Exercise',
      sets: (Array.isArray(x.sets) ? x.sets : []).filter(isObj).map((s) =>
        makeSet(s.type, { weightKg: s.weight_kg, reps: s.reps, distanceM: s.distance_meters, durationS: s.duration_seconds })),
    })),
  };
}

/** Month names as Hevy writes them in English, Spanish, Dutch and German, by their first three letters. */
const MONTHS: Record<string, number> = {
  jan: 0, ene: 0, feb: 1, mar: 2, mrt: 2, 'mär': 2, apr: 3, abr: 3, may: 4, mei: 4, mai: 4, jun: 5, jul: 6,
  aug: 7, ago: 7, sep: 8, oct: 9, okt: 9, nov: 10, dec: 11, dic: 11, dez: 11,
};

/** `30 Jun 2025, 19:56`, `1 sept 2026, 8:41` or `Oct 3, 2026, 4:20 PM`, all in local time. */
export function hevyDate(text: string): Date | null {
  const s = text.replace(/[\u00a0\u202f]/g, ' ').trim();
  const a = /^(\d{1,2})\.? (\p{L}+)\.? (\d{4}),? (\d{1,2}):(\d{2})/u.exec(s);
  const b = a ? null : /^(\p{L}+)\.? (\d{1,2}), (\d{4}),? (\d{1,2}):(\d{2}) ?([ap]m)?$/iu.exec(s);
  const m = a ? { d: a[1], mon: a[2], y: a[3], h: a[4], min: a[5], pm: undefined } : b ? { d: b[2], mon: b[1], y: b[3], h: b[4], min: b[5], pm: b[6] } : null;
  if (!m) return null;
  const month = MONTHS[m.mon!.toLowerCase().slice(0, 3)];
  if (month === undefined) return null;
  let hour = Number(m.h);
  if (m.pm) hour = (hour % 12) + (m.pm.toLowerCase() === 'pm' ? 12 : 0);
  const d = new Date(Number(m.y), month, Number(m.d), hour, Number(m.min));
  return d.getDate() === Number(m.d) ? d : null;
}

/** The CSV export: one row per set. Throws, in words for the screen, on a file that is not one or that it cannot date. */
export function workoutsFromCsv(text: string): Workout[] {
  const [header, ...rows] = parseCsv(text);
  const at = new Map((header ?? []).map((h, i) => [h.trim(), i]));
  if (!at.has('start_time') || !at.has('exercise_title')) throw new Error('This is not a Hevy workout file. It has no start_time and exercise_title columns.');
  const out = new Map<string, Workout>();
  for (const r of rows) {
    const cell = (c: string): string | undefined => (at.has(c) ? r[at.get(c)!] : undefined);
    const n = (c: string, times = 1): number | undefined => {
      const v = cellNumber(cell(c));
      return v === undefined ? undefined : Math.round(v * times * 1000) / 1000;
    };
    const start = hevyDate(cell('start_time') ?? '');
    if (!start) throw new Error(`The date “${cell('start_time') ?? ''}” in that file could not be read, so nothing was added.`);
    const id = `csv:${start.toISOString().slice(0, 16)}`;
    let w = out.get(id);
    if (!w) {
      const end = hevyDate(cell('end_time') ?? '');
      w = { id, title: cell('title')?.trim() || 'Workout', startAt: start.toISOString(), ...(end && end > start ? { endAt: end.toISOString() } : {}), exercises: [] };
      out.set(id, w);
    }
    const title = cell('exercise_title')?.trim() || 'Exercise';
    let x = w.exercises[w.exercises.length - 1];
    if (!x || x.title !== title) {
      x = { title, sets: [] };
      w.exercises.push(x);
    }
    x.sets.push(makeSet(cell('set_type'), {
      weightKg: n('weight_kg') ?? n('weight_lbs', 0.45359237),
      reps: n('reps'),
      distanceM: n('distance_km', 1000) ?? n('distance_miles', 1609.344),
      durationS: n('duration_seconds'),
    }));
  }
  return [...out.values()];
}
