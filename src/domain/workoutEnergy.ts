import type { Activity, Workout } from '@/types/health';

/**
 * Which Hevy workouts and recorded activities are the same session, and the energy of each workout, which Hevy itself does
 * not give.
 *
 * The figure a watch or phone recorded over the same time comes first. Without one it is an estimate: 3.5 METs, the 2024
 * Adult Compendium of Physical Activities' value for resistance training with several exercises of 8 to 15 reps (code
 * 02054), times body weight, times the hours. It includes what the body burns at rest in that time, and the real figure
 * depends on effort and rests, so a screen must call it an estimate. It is never added to the day's burn.
 */
export const STRENGTH_MET = 3.5;
/** A workout longer than this is more likely one that was never ended, so nothing is estimated from it. */
const LONGEST_MIN = 240;

/** Health Connect's kinds a gym workout is recorded as: other, calisthenics, interval, strength, weightlifting. */
const GYM = [0, 13, 36, 70, 81];

type Timed = { startAt: string; endAt?: string };
const span = (x: Timed): [number, number] => [Date.parse(x.startAt), Date.parse(x.endAt ?? x.startAt)];
const shared = (x: Timed, y: Timed): number => {
  const [a, b] = span(x);
  const [c, d] = span(y);
  return Math.max(0, Math.min(b, d) - Math.max(a, c));
};
/** Overlapping for at least half of the shorter of the two. */
const together = (x: Timed, y: Timed): boolean => {
  const [a, b] = span(x);
  const [c, d] = span(y);
  return b > a && d > c && shared(x, y) >= Math.min(b - a, d - c) / 2;
};

/** Two apps often write the same walk or workout to Health Connect. The copy that knows most is kept, once. */
function distinct(activities: readonly Activity[]): Activity[] {
  const knows = (a: Activity): number => Number(a.kcal !== undefined) * 4 + Number(a.distanceM !== undefined) * 2 + Number(a.avgHr !== undefined);
  const long = (a: Activity): number => span(a)[1] - span(a)[0];
  const alike = (a: Activity, b: Activity): boolean => (a.type === b.type || (GYM.includes(a.type) && GYM.includes(b.type))) && together(a, b);
  const kept: Activity[] = [];
  for (const a of [...activities].sort((x, y) => knows(y) - knows(x) || long(y) - long(x))) if (!kept.some((k) => alike(a, k))) kept.push(a);
  return kept.sort((a, b) => (a.startAt < b.startAt ? -1 : 1));
}

export type WorkoutEnergy = { kcal: number; from: 'recorded' | 'estimate' };

/**
 * `energy` by workout id, absent where nothing can be said; `others` are the recorded activities that are none of the
 * workouts. A recording that spans two workouts is shared between them by time, so it is never counted twice.
 */
export function sessionsOf(workouts: readonly Workout[], activities: readonly Activity[], weightKg: number | undefined): { energy: Map<string, WorkoutEnergy>; others: Activity[] } {
  const isOne = (w: Workout, a: Activity): boolean => GYM.includes(a.type) && together(w, a);
  const recorded = distinct(activities.filter((a) => workouts.some((w) => isOne(w, a)))).filter((a) => a.kcal !== undefined);
  const energy = new Map<string, WorkoutEnergy>();
  for (const w of workouts) {
    const mine = recorded.filter((a) => isOne(w, a));
    if (mine.length > 0) {
      const kcal = mine.reduce((n, a) => n + (a.kcal! * shared(w, a)) / workouts.filter((x) => isOne(x, a)).reduce((t, x) => t + shared(x, a), 0), 0);
      energy.set(w.id, { kcal: Math.round(kcal), from: 'recorded' });
      continue;
    }
    const minutes = minutesOf(w);
    if (minutes !== undefined && minutes <= LONGEST_MIN && weightKg !== undefined) energy.set(w.id, { kcal: Math.round((STRENGTH_MET * weightKg * minutes) / 60), from: 'estimate' });
  }
  return { energy, others: distinct(activities.filter((a) => !workouts.some((w) => isOne(w, a)))) };
}

export function minutesOf(x: Timed): number | undefined {
  const [a, b] = span(x);
  return b > a ? Math.round((b - a) / 60_000) : undefined;
}
