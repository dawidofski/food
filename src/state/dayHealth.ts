import { activitiesBetween, allWorkouts, getProfile } from '@/data/db';
import { healthDaysBetween } from '@/data/healthDays';
import { localDayKey, localDayRange } from '@/domain/dayBoundary';
import { energyScore, totalScore, usualStepGoal, weekOfExercise, type EnergyScore, type TotalScore } from '@/domain/healthScore';
import { latestWeight, newBests, type Best } from '@/domain/progress';
import { addDays } from '@/domain/rewards';
import { weightTrend } from '@/domain/weightTrend';
import { getGoals } from '@/state/goals';
import { lastHealthLink } from '@/state/healthLink';
import type { Activity, HealthDay, Workout } from '@/types/health';

/** What was measured on a day and in the weeks before it, and what the app makes of it. */
export type DayHealth = {
  key: string;
  day?: HealthDay;
  energy?: EnergyScore;
  /** The workouts and activities that began on the day. */
  workouts: Workout[];
  activities: Activity[];
  /** New heaviest lifts by workout id. */
  bests: Map<string, Best[]>;
  stepGoal: number;
  week?: { minutes: number; workouts: number };
  /** The day as a whole, given its food score. */
  total: (food: number | undefined) => TotalScore | undefined;
};

/** Reaches back far enough for the person's own usual. */
const BACK_DAYS = 29;

function groupByDay<T extends { startAt: string }>(rows: readonly T[], dayOf: (iso: string) => string): Map<string, T[]> {
  const by = new Map<string, T[]>();
  for (const r of rows) {
    const key = dayOf(r.startAt);
    const list = by.get(key);
    if (list) list.push(r);
    else by.set(key, [r]);
  }
  return by;
}

/** Several days at once, oldest first. */
export async function loadDayHealths(keys: readonly string[]): Promise<DayHealth[]> {
  const first = keys[0];
  const last = keys[keys.length - 1];
  if (first === undefined || last === undefined) return [];
  const [profile, health, workouts, activities] = await Promise.all([
    getProfile(), healthDaysBetween(addDays(first, -BACK_DAYS), last), allWorkouts(), activitiesBetween(localDayRange(addDays(first, -6)).fromISO, localDayRange(last).toISO),
  ]);
  const byKey = new Map(health.map((d) => [d.date, d]));
  const dayOf = (iso: string): string => localDayKey(new Date(iso));
  const goals = getGoals();
  const bests = newBests(workouts);
  const trained = groupByDay(workouts, dayOf);
  const moved = groupByDay(activities, dayOf);
  /** What began in the seven days up to `key`, so that years of days do not each look through years of training. */
  const week7 = <T,>(by: Map<string, T[]>, key: string): T[] => Array.from({ length: 7 }, (_, i) => by.get(addDays(key, i - 6)) ?? []).flat();
  // Without a source of training nobody can say there was none.
  const known = workouts.length > 0 || activities.length > 0 || lastHealthLink() !== null;
  return keys.map((key) => {
    const day = byKey.get(key);
    const energy = energyScore(key, byKey);
    const at = new Date(`${key}T12:00:00`);
    const stepGoal = goals.stepsPerDay ?? usualStepGoal(profile, at);
    const week = known ? weekOfExercise(key, dayOf, week7(trained, key), week7(moved, key)) : undefined;
    const log = (profile?.weightLog ?? []).filter((w) => w.date <= key);
    const kg = latestWeight({ weightLog: log })?.kg;
    return {
      key,
      ...(day ? { day } : {}), ...(energy ? { energy } : {}), ...(week ? { week } : {}),
      workouts: trained.get(key) ?? [],
      activities: moved.get(key) ?? [],
      bests,
      stepGoal,
      total: (food) => totalScore({
        ...(food !== undefined ? { food } : {}), ...(day?.sleepMinutes !== undefined ? { sleepMinutes: day.sleepMinutes } : {}), ...(day?.steps !== undefined ? { steps: day.steps } : {}),
        stepGoal, ...(week ? { week } : {}), ...(goals.workoutsPerWeek ? { workoutGoal: goals.workoutsPerWeek } : {}),
        ...(goals.weight && kg !== undefined ? { weight: { trend: weightTrend(log, at), targetKg: goals.weight.targetKg, nowKg: kg } } : {}),
      }),
    };
  });
}

export const loadDayHealth = async (key: string): Promise<DayHealth> => (await loadDayHealths([key]))[0]!;
