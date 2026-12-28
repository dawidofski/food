import { entriesBetween, getProfile } from '@/data/db';
import { loadReportedEnergy } from '@/data/reportedEnergy';
import { activityName } from '@/domain/activityKind';
import { lastNDayKeys, localDayRange } from '@/domain/dayBoundary';
import { isKnownValue } from '@/domain/nutrients';
import { latestWeight, volumeOf } from '@/domain/progress';
import { computeTargets } from '@/domain/targets';
import { dayTotals, mealTotals, MEAL_GROUPS } from '@/domain/totals';
import { minutesOf, sessionsOf } from '@/domain/workoutEnergy';
import { loadDayHealths, type DayHealth } from '@/state/dayHealth';
import { getGoals } from '@/state/goals';
import { lastHealthLink } from '@/state/healthLink';
import { loadRewards } from '@/state/rewards';
import type { DiaryEntry } from '@/types/diary';
import { NUTRIENT_KEYS, type NutrientKey } from '@/types/nutrients';

/**
 * The figures another app on the phone may read, once the person has allowed it in Android's own window. The Android app
 * keeps the last ones it was given and hands them out as they are (`android/.../Stats.kt`); `docs/reading-from-another-app.md`
 * describes them for whoever writes that app, so a change here is a change there.
 *
 * Sums and measurements only: never what was eaten (that is `shareHistory.ts`), allergens, conditions, date of birth or height.
 * As everywhere, a figure that is absent is not known, and is never zero.
 */
export const SHARED_DAYS = 30;

export const round = (v: number): number => Math.round(v * 100) / 100;
/** Minutes after midnight as "07:20". */
const clock = (minutes: number): string => {
  const m = ((Math.round(minutes) % 1440) + 1440) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
};
/** Takes the absent figures out, so what is not known is not there. */
export function known<T extends Record<string, unknown>>(o: T): { [K in keyof T]?: Exclude<T[K], undefined> } {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as { [K in keyof T]?: Exclude<T[K], undefined> };
}

function foodOf(entries: DiaryEntry[], key: string) {
  const t = dayTotals(entries, key);
  if (t.entryCount === 0) return { entries: 0 };
  const nutrients: Partial<Record<NutrientKey, number>> = {};
  /** Some of the day's food did not know these, so the real figure is this or more. */
  const atLeast: NutrientKey[] = [];
  for (const k of NUTRIENT_KEYS) {
    const v = t.nutrients[k];
    if (!isKnownValue(v) || t.coverage[k] === 'unknown') continue;
    nutrients[k] = round(v);
    if (t.coverage[k] !== 'known') atLeast.push(k);
  }
  const by = mealTotals(entries, key);
  const mealsKcal = Object.fromEntries(MEAL_GROUPS.flatMap((g) => {
    const v = by[g].nutrients.energyKcal;
    return isKnownValue(v) ? [[g === 'earlier' ? 'other' : g, round(v)] as const] : [];
  }));
  return { entries: t.entryCount, nutrients, atLeast, mealsKcal };
}

function trainingOf(h: DayHealth, kg: number | undefined) {
  const { energy, heart, others } = sessionsOf(h.workouts, h.activities, kg);
  return {
    workouts: h.workouts.map((w) => known({
      title: w.title, startAt: w.startAt, minutes: minutesOf(w), volumeKg: round(volumeOf(w)), exercises: w.exercises.length, records: h.bests.get(w.id)?.length ?? 0,
      kcal: energy.get(w.id)?.kcal, kcalIsEstimate: energy.get(w.id) ? energy.get(w.id)!.from === 'estimate' : undefined, avgHr: heart.get(w.id)?.avgHr, maxHr: heart.get(w.id)?.maxHr,
    })),
    activities: others.map((a) => known({ title: activityName(a), startAt: a.startAt, minutes: minutesOf(a), kcal: a.kcal, distanceM: a.distanceM, steps: a.steps, avgHr: a.avgHr, maxHr: a.maxHr })),
  };
}

/** One day as the other apps read it. `entries` may hold other days too; `kg` is what is reckoned with for the energy of a workout. */
export function sharedDay(h: DayHealth, entries: DiaryEntry[], { kg, kgOn, food }: { kg: number | undefined; kgOn: Map<string, number>; food: number | undefined }) {
  const { date: _date, typed: _typed, bedAt, wakeAt, ...measured } = h.day ?? { date: h.key };
  return {
    date: h.key,
    food: foodOf(entries, h.key),
    // `bedAt` counts from noon of the day before.
    health: known({ ...measured, bedAt: bedAt === undefined ? undefined : clock(bedAt + 720), wakeAt: wakeAt === undefined ? undefined : clock(wakeAt), weightKg: kgOn.get(h.key) }),
    ...trainingOf(h, kg),
    scores: known({ day: h.total(food)?.score, food, energy: h.energy?.score }),
  };
}

export async function sharedStats(now: Date) {
  const keys = lastNDayKeys(now, SHARED_DAYS);
  const today = keys[keys.length - 1]!;
  const [entries, profile, reported, health, rewards] = await Promise.all([
    entriesBetween(localDayRange(keys[0]!).fromISO, localDayRange(today).toISO), getProfile(), loadReportedEnergy(now), loadDayHealths(keys), loadRewards(now),
  ]);
  const t = computeTargets(profile, now, reported?.kcal);
  const goals = getGoals();
  const weighed = latestWeight(profile);
  const scores = new Map(rewards.days.map((d) => [d.key, d.score ?? d.soFar]));
  const kgOn = new Map((profile?.weightLog ?? []).map((w) => [w.date, w.kg]));
  const days = health.map((h) => sharedDay(h, entries, { kg: weighed?.kg, kgOn, food: scores.get(h.key) }));
  return {
    v: 1,
    /** The day the last of `days` is about. */
    date: today,
    ...known({ healthReadAt: lastHealthLink() ?? undefined }),
    targets: {
      energyKcal: Math.round(t.energyKcal), proteinG: Math.round(t.proteinG), carbG: Math.round(t.carbG), fatG: Math.round(t.fatG), fibreG: Math.round(t.fibreG),
      sodiumMgMax: Math.round(t.sodiumMg), satFatGMax: Math.round(t.satFatG), addedSugarsGMax: Math.round(t.addedSugarsG),
      steps: health[health.length - 1]!.stepGoal, ...known({ workoutsPerWeek: goals.workoutsPerWeek, weightKg: goals.weight?.targetKg }), isGeneric: t.isGeneric,
    },
    ...(weighed ? { weight: known({ kg: weighed.kg, date: weighed.date, startKg: goals.weight?.startKg }) } : {}),
    rewards: { points: rewards.points, level: rewards.level.level, weekStreak: rewards.streak.weeks, goodDaysThisWeek: rewards.streak.now, badges: rewards.badges.filter((b) => b.earned).length },
    days,
  };
}
export type SharedStats = Awaited<ReturnType<typeof sharedStats>>;
