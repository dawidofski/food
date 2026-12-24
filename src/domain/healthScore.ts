import { ageOn } from '@/domain/targets';
import { minutesOf, sessionsOf } from '@/domain/workoutEnergy';
import type { WeightTrend } from '@/domain/weightTrend';
import type { Activity, HealthDay, Workout } from '@/types/health';
import type { Profile } from '@/types/profile';

/**
 * Two figures out of 100 the app works out by itself: how much energy a night left the person with, and how a day went as
 * a whole. Neither is a medical measure, and a screen that shows one must say it is this app's own.
 *
 * A part nobody knows is left out and the rest is scaled up to 100, so a missing watch never looks like a bad night.
 */

/** Hours asleep as the American Heart Association scores them in Life's Essential 8 (Circulation 2022;146:e18-e43). */
export function sleepPoints(minutes: number): number {
  const h = minutes / 60;
  if (h >= 10) return 40;
  if (h >= 9) return 90;
  if (h >= 7) return 100;
  if (h >= 6) return 70;
  if (h >= 5) return 40;
  return h >= 4 ? 20 : 0;
}

/** Minutes a week of moderate exercise, scored by the same source. A hard minute counts as two. */
export function exercisePoints(minutesAWeek: number): number {
  const steps: [from: number, points: number][] = [[150, 100], [120, 90], [90, 80], [60, 60], [30, 40], [1, 20]];
  return steps.find(([from]) => minutesAWeek >= from)?.[1] ?? 0;
}

/** Steps a day beyond which more brought little (Paluch and others, Lancet Public Health 2022;7:e219-28): 8,000, or 6,000 from sixty on. */
export function usualStepGoal(p: Pick<Profile, 'dob'> | null, on: Date): number {
  const age = p?.dob === undefined ? NaN : ageOn(p.dob, on);
  return age >= 60 ? 6000 : 8000;
}

const clamp = (v: number): number => Math.max(0, Math.min(100, v));
/** 100 up to `good`, 0 from `bad`, a straight line between. */
const fall = (v: number, good: number, bad: number): number => clamp(((bad - v) / (bad - good)) * 100);
const median = (v: readonly number[]): number => {
  const s = [...v].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 === 1 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
};

const dayNo = (key: string): number => Math.round(Date.parse(`${key}T00:00:00Z`) / 86_400_000);

/** How far back a person's own usual looks, and how many days of it there must be. */
const USUAL_DAYS = 28;
const USUAL_MIN = 7;

export type EnergyPartId = 'length' | 'depth' | 'regular' | 'heart' | 'load';
export type EnergyPart = { id: EnergyPartId; worth: number; /** 0 to 100. Absent when it is not known. */ points?: number; now?: number; usual?: number };
export type EnergyScore = { score: number; parts: EnergyPart[] };

const ENERGY_WORTH: Record<EnergyPartId, number> = { length: 40, depth: 15, regular: 15, heart: 20, load: 10 };

/**
 * The energy a night left for `key`, from the same kind of figures Samsung names for its own score, which it does not
 * share. The weights and the slopes are this app's own choice.
 *
 * Without a night there is no score. The other parts compare with the person's own last four weeks, so nobody is held
 * against a stranger's deep sleep or heart rate, and they wait until a week of them is there.
 */
export function energyScore(key: string, health: ReadonlyMap<string, HealthDay>): EnergyScore | undefined {
  const d = health.get(key);
  if (d?.sleepMinutes === undefined) return undefined;
  const today = dayNo(key);
  const before = [...health.values()].filter((x) => { const n = dayNo(x.date); return n < today && n >= today - USUAL_DAYS; });
  const usualOf = (of: (x: HealthDay) => number | undefined): number | undefined => {
    const v = before.map(of).filter((x): x is number => x !== undefined);
    return v.length < USUAL_MIN ? undefined : median(v);
  };
  const part = (id: EnergyPartId, now: number | undefined, usual: number | undefined, points: (now: number, usual: number) => number): EnergyPart => ({
    id, worth: ENERGY_WORTH[id],
    ...(now !== undefined ? { now } : {}), ...(usual !== undefined ? { usual } : {}),
    ...(now !== undefined && usual !== undefined && usual > 0 ? { points: Math.round(points(now, usual)) } : {}),
  });
  const deepAndRem = (x: HealthDay): number | undefined => (x.deepMinutes === undefined || x.remMinutes === undefined ? undefined : x.deepMinutes + x.remMinutes);
  // Measured in the same way on both sides: the heart rate asleep where there is one, the resting one otherwise.
  const heartOf = d.sleepHr !== undefined ? (x: HealthDay) => x.sleepHr : (x: HealthDay) => x.restingHr;
  const yesterday = before.find((x) => dayNo(x.date) === today - 1);
  const loadOf = yesterday?.activeKcal !== undefined ? (x: HealthDay) => x.activeKcal : (x: HealthDay) => x.steps;
  const parts: EnergyPart[] = [
    { id: 'length', worth: ENERGY_WORTH.length, now: d.sleepMinutes, points: sleepPoints(d.sleepMinutes) },
    part('depth', deepAndRem(d), usualOf(deepAndRem), (now, usual) => fall(-now / usual, -1, -0.5)),
    part('regular', d.bedAt, usualOf((x) => x.bedAt), (now, usual) => fall(Math.abs(now - usual), 30, 150)),
    part('heart', heartOf(d), usualOf(heartOf), (now, usual) => fall(now - usual, 1, 10)),
    // A heavy day before takes something, never everything.
    part('load', yesterday && loadOf(yesterday), usualOf(loadOf), (now, usual) => 50 + fall(now / usual, 1.2, 2.2) / 2),
  ];
  return { score: scaled(parts), parts };
}

function scaled(parts: readonly { worth: number; points?: number }[]): number {
  const known = parts.filter((p) => p.points !== undefined);
  return Math.round(known.reduce((n, p) => n + p.worth * p.points!, 0) / known.reduce((n, p) => n + p.worth, 0));
}

/** Minutes of training and walks in the seven days up to `key`, with the hard ones counted twice, and how many workouts. */
export function weekOfExercise(key: string, dayOf: (iso: string) => string, workouts: readonly Workout[], activities: readonly Activity[]): { minutes: number; workouts: number } {
  const last = dayNo(key);
  const inWeek = (x: { startAt: string }): boolean => { const n = dayNo(dayOf(x.startAt)); return n <= last && n > last - 7; };
  const mine = workouts.filter(inWeek);
  const { heart, others } = sessionsOf(mine, activities.filter(inWeek), undefined);
  const minutes = mine.reduce((n, w) => n + (minutesOf(w) ?? 0) + (heart.get(w.id)?.hardMinutes ?? 0), 0) + others.reduce((n, a) => n + (minutesOf(a) ?? 0) + (a.hardMinutes ?? 0), 0);
  return { minutes, workouts: mine.length };
}

export type DayPartId = 'food' | 'sleep' | 'steps' | 'training' | 'weight';
export type DayPart = { id: DayPartId; points?: number };
export type TotalScore = { score: number; parts: DayPart[] };

export type TotalInput = {
  /** The food score out of 100. */
  food?: number;
  sleepMinutes?: number;
  steps?: number;
  stepGoal: number;
  /** Absent when no training was ever read in, so not training cannot be told from not knowing. */
  week?: { minutes: number; workouts: number };
  workoutGoal?: number;
  /** Only with a weight goal. */
  weight?: { trend: WeightTrend; targetKg: number; nowKg: number };
};

/** Within this of the target counts as there: a day's water moves a scale by as much. */
const WEIGHT_NEAR_KG = 1;

function weightPoints(w: NonNullable<TotalInput['weight']>): number | undefined {
  if (Math.abs(w.nowKg - w.targetKg) <= WEIGHT_NEAR_KG) return 100;
  if (w.trend.kind !== 'losing' && w.trend.kind !== 'gaining' && w.trend.kind !== 'holding') return undefined;
  if (w.trend.kind === 'holding') return 50;
  return (w.trend.kind === 'losing') === (w.targetKg < w.nowKg) ? 100 : 0;
}

/**
 * The day as a whole: the plain average of its parts, each out of 100, as Life's Essential 8 averages its own. The
 * person's goals decide what steps, training and weight are held against; without one, the published figures above do.
 * Training and weight look back over earlier days, so on their own they say nothing about this one and give no score.
 */
export function totalScore(i: TotalInput): TotalScore | undefined {
  const p = (id: DayPartId, points: number | undefined): DayPart => ({ id, ...(points !== undefined ? { points: Math.round(points) } : {}) });
  const parts: DayPart[] = [
    p('food', i.food),
    p('sleep', i.sleepMinutes === undefined ? undefined : sleepPoints(i.sleepMinutes)),
    p('steps', i.steps === undefined ? undefined : clamp((i.steps / i.stepGoal) * 100)),
    p('training', i.week === undefined ? undefined : i.workoutGoal ? clamp((i.week.workouts / i.workoutGoal) * 100) : exercisePoints(i.week.minutes)),
    ...(i.weight ? [p('weight', weightPoints(i.weight))] : []),
  ];
  const known = parts.filter((x) => x.points !== undefined);
  return !known.some((x) => x.id === 'food' || x.id === 'sleep' || x.id === 'steps') ? undefined : { score: Math.round(known.reduce((n, x) => n + x.points!, 0) / known.length), parts };
}
