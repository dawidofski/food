import type { Profile } from '@/types/profile';
import { localDayKey } from './dayBoundary';
import { isKnownValue } from './nutrients';
import type { DayTotals } from './totals';
import type { WeightTrend } from './weightTrend';
import type { HealthDay, Workout, WorkoutSet } from '@/types/health';

/** The Monday of the week `on` falls in. */
export function weekStart(on: Date): Date {
  return new Date(on.getFullYear(), on.getMonth(), on.getDate() - ((on.getDay() + 6) % 7), 12);
}

const plusDays = (d: Date, n: number): Date => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n, 12);

/** The days of this week up to and including today. */
export function weekSoFar(now: Date): string[] {
  const out: string[] = [];
  const today = localDayKey(now);
  for (let d = weekStart(now); localDayKey(d) <= today; d = plusDays(d, 1)) out.push(localDayKey(d));
  return out;
}

export type WorkoutWeek = { startKey: string; count: number; volumeKg: number };

/** Weight times reps over the working sets that have both. Warm-ups, and the help on an assisted machine, do not count. */
export function volumeOf(w: Workout): number {
  let kg = 0;
  for (const x of w.exercises) {
    if (ASSISTED.test(x.title)) continue;
    for (const s of x.sets) if (s.type !== 'warmup' && (s.weightKg ?? 0) > 0 && (s.reps ?? 0) > 0) kg += s.weightKg! * s.reps!;
  }
  return kg;
}

/** Monday-to-Sunday weeks ending with this one, oldest first. */
export function workoutWeeks(workouts: Workout[], now: Date, weeks = 8): WorkoutWeek[] {
  const first = plusDays(weekStart(now), -7 * (weeks - 1));
  const out = Array.from({ length: weeks }, (_, i): WorkoutWeek => ({ startKey: localDayKey(plusDays(first, 7 * i)), count: 0, volumeKg: 0 }));
  for (const w of workouts) {
    if (new Date(w.startAt) > now) continue;
    const key = localDayKey(weekStart(new Date(w.startAt)));
    const week = out.find((x) => x.startKey === key);
    if (week) { week.count++; week.volumeKg += volumeOf(w); }
  }
  return out;
}

/** Hevy records the help on these, so more weight means an easier set, and "heaviest" would say the opposite of the truth. */
const ASSISTED = /\b(assisted|asistid[oa]s?|con asistencia)\b/i;

/** The most weight moved in one working set of an exercise, with the most reps done at it. */
export type Best = { title: string; kg: number; reps: number; /** The most before this workout. */ was: number };

/**
 * The exercises each workout lifted more in than every workout before it, by workout id. An exercise has to have been done
 * in `after` earlier workouts first: the first time is a start, not a record.
 */
export function newBests(workouts: readonly Workout[], after = 1): Map<string, Best[]> {
  const best = new Map<string, { kg: number; times: number }>();
  const out = new Map<string, Best[]>();
  for (const w of [...workouts].sort((a, b) => (a.startAt < b.startAt ? -1 : 1))) {
    const mine = new Map<string, WorkoutSet>();
    for (const x of w.exercises) {
      if (ASSISTED.test(x.title)) continue;
      for (const s of x.sets) if (s.type !== 'warmup' && (s.reps ?? 0) > 0 && (s.weightKg ?? 0) > 0) mine.set(x.title, heavier(mine.get(x.title), s));
    }
    for (const [title, s] of mine) {
      const b = best.get(title) ?? { kg: 0, times: 0 };
      if (b.times >= after && s.weightKg! > b.kg) out.set(w.id, [...(out.get(w.id) ?? []), { title, kg: s.weightKg!, reps: s.reps!, was: b.kg }]);
      best.set(title, { kg: Math.max(b.kg, s.weightKg!), times: b.times + 1 });
    }
  }
  return out;
}

export type Lift = { title: string; now: WorkoutSet; before?: WorkoutSet };
export const LIFT_DAYS = 28;

function heavier(a: WorkoutSet | undefined, b: WorkoutSet): WorkoutSet {
  if (!a) return b;
  const d = (b.weightKg ?? 0) - (a.weightKg ?? 0);
  return d > 0 || (d === 0 && (b.reps ?? 0) > (a.reps ?? 0)) ? b : a;
}

/** The exercises trained most in the last four weeks: the heaviest working set of those weeks, and of the four before. */
export function lifts(workouts: Workout[], now: Date, limit = 5): Lift[] {
  const by = new Map<string, { times: number; now?: WorkoutSet; before?: WorkoutSet }>();
  for (const w of workouts) {
    const ago = (now.getTime() - new Date(w.startAt).getTime()) / 86_400_000;
    if (ago < 0 || ago >= LIFT_DAYS * 2) continue;
    const slot = ago < LIFT_DAYS ? 'now' : 'before';
    for (const x of w.exercises) {
      if (ASSISTED.test(x.title)) continue;
      const sets = x.sets.filter((s) => s.type !== 'warmup' && (s.reps ?? 0) > 0);
      if (sets.length === 0) continue;
      const row = by.get(x.title) ?? { times: 0 };
      if (slot === 'now') row.times++;
      for (const s of sets) row[slot] = heavier(row[slot], s);
      by.set(x.title, row);
    }
  }
  return [...by].filter(([, r]) => r.now).sort((a, b) => b[1].times - a[1].times || (a[0] < b[0] ? -1 : 1)).slice(0, limit)
    .map(([title, r]) => ({ title, now: r.now!, ...(r.before ? { before: r.before } : {}) }));
}

export type DayCount = { reached: number; short: number; unknown: number };

/** Days that reached a protein target. A partly known day that is already past it has reached it; one below it may have. */
export function proteinDays(days: DayTotals[], targetG: number): DayCount {
  const out: DayCount = { reached: 0, short: 0, unknown: 0 };
  for (const d of days) {
    if (d.entryCount === 0) continue;
    const v = d.nutrients.proteinG;
    if (isKnownValue(v) && v >= targetG) out.reached++;
    else if (isKnownValue(v) && d.coverage.proteinG === 'known' && d.energyCoveredShare.proteinG >= 0.999) out.short++;
    else out.unknown++;
  }
  return out;
}

/** The mean of a figure over the days that have it, and how many those are. */
export function average(days: HealthDay[], key: 'steps' | 'sleepScore' | 'sleepMinutes'): { mean: number; days: number } | null {
  const v = days.map((d) => d[key]).filter((x): x is number => x !== undefined);
  return v.length === 0 ? null : { mean: v.reduce((a, b) => a + b, 0) / v.length, days: v.length };
}

export type WeightProgress = {
  /** 0 to 1 of the way from the start to the target. */
  share: number;
  /** How far is left, always positive; 0 once the target is reached or passed. When the aim is to hold, how far off it is. */
  leftKg: number;
  reached: boolean;
  /** At the rate the scale shows. Absent when it is not moving towards the target, or it would be over two years. */
  weeks?: number;
  /** The scale shows it moving away from the target. */
  away: boolean;
};

function leftOf(startKg: number, targetKg: number, nowKg: number): number {
  const dir = Math.sign(targetKg - startKg);
  return dir === 0 ? Math.abs(targetKg - nowKg) : Math.max(0, (targetKg - nowKg) * dir);
}

/** What the daily calories should be doing for this target. Aiming at the weight one started from means holding it. */
export function targetNeeds(startKg: number, targetKg: number, nowKg: number): 'lose' | 'hold' | 'gain' {
  if (startKg === targetKg || leftOf(startKg, targetKg, nowKg) < 0.05) return 'hold';
  return targetKg < nowKg ? 'lose' : 'gain';
}

export function weightProgress(startKg: number, targetKg: number, nowKg: number, trend: WeightTrend): WeightProgress {
  const dir = Math.sign(targetKg - startKg);
  const left = leftOf(startKg, targetKg, nowKg);
  const reached = left < 0.05;
  const need = Math.sign(targetKg - nowKg);
  const rate = trend.kind === 'losing' || trend.kind === 'gaining' ? trend.kgPerWeek : 0;
  const weeks = !reached && rate !== 0 && Math.sign(rate) === need ? left / Math.abs(rate) : undefined;
  return {
    share: reached ? 1 : dir === 0 ? 0 : Math.min(1, Math.max(0, (nowKg - startKg) / (targetKg - startKg))),
    leftKg: left,
    reached,
    ...(weeks !== undefined && weeks <= 104 ? { weeks: Math.max(1, Math.round(weeks)) } : {}),
    away: !reached && rate !== 0 && Math.sign(rate) === -need,
  };
}

/** The newest weigh-in, whatever order they were kept in. */
export const latestWeight = (p: Pick<Profile, 'weightLog'> | null) => [...(p?.weightLog ?? [])].sort((a, b) => (a.date < b.date ? -1 : 1)).pop();
