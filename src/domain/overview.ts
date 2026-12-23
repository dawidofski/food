import { lastNDayKeys, localDayKey } from '@/domain/dayBoundary';
import { isKnownValue } from '@/domain/nutrients';
import { volumeOf } from '@/domain/progress';
import { dayTotals, MEAL_GROUPS, mealTotals, type DayTotals, type MealGroup } from '@/domain/totals';
import { minutesOf, sessionsOf } from '@/domain/workoutEnergy';
import type { DiaryEntry } from '@/types/diary';
import type { Activity, HealthDay, HealthFigure, Workout } from '@/types/health';
import type { NutrientKey } from '@/types/nutrients';

/**
 * The third page's figures: how the last days went, and how they compare with the same number of days before.
 *
 * A period is finished days only: today is still being logged and walked, so it would pull every average down. A day that
 * was hardly logged is left out of what was eaten for the same reason, and an absent figure is unknown, never zero.
 */
export const PERIODS = [7, 30, 90] as const;
export type PeriodDays = (typeof PERIODS)[number];

/** The `days` finished days before today, and the same number before those. Oldest first. */
export function periodKeys(now: Date, days: number): { now: string[]; before: string[] } {
  const all = lastNDayKeys(now, days * 2 + 1).slice(0, days * 2);
  return { before: all.slice(0, days), now: all.slice(days) };
}

export const byDay = (entries: readonly DiaryEntry[]): Map<string, DiaryEntry[]> => {
  const out = new Map<string, DiaryEntry[]>();
  for (const e of entries) {
    if (e.state !== 'active' || e.userAction === 'cancelled') continue;
    const k = localDayKey(e.at);
    const list = out.get(k);
    if (list) list.push(e);
    else out.set(k, [e]);
  }
  return out;
};

/** A day with at least half of the energy the person needs. Below that it was probably not logged to the end. */
export const wellLogged = (d: DayTotals, maintenanceKcal: number): boolean =>
  d.entryCount > 0 && isKnownValue(d.nutrients.energyKcal) && d.nutrients.energyKcal >= maintenanceKcal / 2;

export type Average = { mean: number; days: number; /** Some of it was unknown, so the real average is this or more. */ atLeast: boolean };

export function averageFood(days: readonly DayTotals[], key: NutrientKey): Average | undefined {
  const known = days.filter((d) => isKnownValue(d.nutrients[key]));
  if (known.length === 0) return undefined;
  return {
    mean: known.reduce((a, d) => a + d.nutrients[key]!, 0) / known.length,
    days: known.length,
    atLeast: known.some((d) => d.coverage[key] !== 'known'),
  };
}

/** A figure of a day: one that was read in, or one of the two scores worked out from them. */
export type Measure = HealthFigure | 'energyScore' | 'dayScore';
export type MeasuredDay = HealthDay & { energyScore?: number; dayScore?: number };

export function averageHealth(days: readonly MeasuredDay[], keys: readonly string[], figure: Measure): Average | undefined {
  const wanted = new Set(keys);
  const v = days.filter((d) => wanted.has(d.date)).map((d) => d[figure]).filter(isKnownValue);
  return v.length === 0 ? undefined : { mean: v.reduce((a, b) => a + b, 0) / v.length, days: v.length, atLeast: false };
}

export type Bar = {
  /** The first day of the bar, and the last when it stands for a week. */
  from: string;
  to: string;
  /** Absent means nothing is known for it. */
  value?: number;
  atLeast?: true;
  /** How many days a weekly bar is the average of. */
  days?: number;
};

/** One bar a day, or the average of each seven days when there are more than 31, so a bar stays wide enough to see. */
export function bars(keys: readonly string[], valueOf: (key: string) => { value: number; atLeast?: boolean } | undefined): Bar[] {
  if (keys.length <= 31) {
    return keys.map((k): Bar => {
      const v = valueOf(k);
      return { from: k, to: k, ...(v ? { value: v.value, ...(v.atLeast ? { atLeast: true as const } : {}) } : {}) };
    });
  }
  const out: Bar[] = [];
  for (let end = keys.length; end > 0; end -= 7) {
    const week = keys.slice(Math.max(0, end - 7), end);
    const v = week.map(valueOf).filter((x): x is { value: number; atLeast?: boolean } => x !== undefined);
    out.unshift({
      from: week[0]!, to: week[week.length - 1]!, days: v.length,
      ...(v.length > 0 ? { value: v.reduce((a, b) => a + b.value, 0) / v.length, ...(v.some((x) => x.atLeast) ? { atLeast: true as const } : {}) } : {}),
    });
  }
  return out;
}

export type Source = { name: string; amount: number; times: number; /** 0 to 1 of everything counted. */ share: number };

/** What the person logged that brought most of a nutrient, by the words they logged it with. */
export function topSources(entries: readonly DiaryEntry[], key: NutrientKey, limit = 5): Source[] {
  const by = new Map<string, { name: string; amount: number; times: number }>();
  let total = 0;
  for (const e of entries) {
    const v = e.nutrients[key];
    if (!isKnownValue(v) || v <= 0) continue;
    total += v;
    // "200 g chicken" and "150 g chicken" are the same food: leading amounts are left out of the name.
    const name = e.rawText.trim().replace(/^\d+(?:[.,]\d+)?(?:\s*(?:g|kg|ml|cl|l|gr|x)\b\s*|\s+)(?:of\s+|de\s+)?/i, '').trim() || e.rawText.trim();
    const id = name.toLowerCase();
    const row = by.get(id) ?? { name, amount: 0, times: 0 };
    row.amount += v;
    row.times++;
    by.set(id, row);
  }
  return [...by.values()].sort((a, b) => b.amount - a.amount).slice(0, limit).map((r) => ({ ...r, share: r.amount / total }));
}

export type MealRow = { group: MealGroup; days: number; kcal?: number; proteinG?: number };

/** Each meal averaged over the days it was logged, so a breakfast logged twice is not five days of nothing. Partly known meals are left out. */
export function mealRows(entries: readonly DiaryEntry[], keys: readonly string[]): MealRow[] {
  const days = byDay(entries);
  const per = keys.map((k) => mealTotals(days.get(k) ?? [], k));
  return MEAL_GROUPS.map((group): MealRow => {
    const logged = per.map((d) => d[group]).filter((d) => d.entryCount > 0);
    const mean = (key: 'energyKcal' | 'proteinG'): number | undefined => {
      const v = logged.filter((d) => d.coverage[key] === 'known' && isKnownValue(d.nutrients[key])).map((d) => d.nutrients[key]!);
      return v.length === 0 ? undefined : v.reduce((a, b) => a + b, 0) / v.length;
    };
    const kcal = mean('energyKcal');
    const proteinG = mean('proteinG');
    return { group, days: logged.length, ...(kcal !== undefined ? { kcal } : {}), ...(proteinG !== undefined ? { proteinG } : {}) };
  }).filter((r) => r.days > 0);
}

/** Average energy on Saturdays and Sundays against the other days. Two of each at least, or a single party decides it. */
export function weekendSplit(days: readonly DayTotals[]): { weekend: number; weekday: number } | undefined {
  const isWeekend = (d: DayTotals): boolean => [0, 6].includes(new Date(`${d.dayKey}T12:00:00`).getDay());
  const we = averageFood(days.filter(isWeekend), 'energyKcal');
  const wd = averageFood(days.filter((d) => !isWeekend(d)), 'energyKcal');
  return we && wd && we.days >= 2 && wd.days >= 2 ? { weekend: we.mean, weekday: wd.mean } : undefined;
}

export type Habits = {
  loggedDays: number;
  vegetableDays: number;
  /** Days that may have had one: some food carried no vegetable data. */
  vegetableUnknown: number;
  fruitDays: number;
  oilyFishDays: number;
  legumeDays: number;
  processedMeatMeals: number;
  sweetDrinks: number;
  alcohol: number;
  /** Share of the meals logged with an ultra-processed food in them. */
  ultraProcessedMeals: number;
  meals: number;
};

export function habits(entries: readonly DiaryEntry[], keys: readonly string[]): Habits {
  const days = byDay(entries);
  const out: Habits = { loggedDays: 0, vegetableDays: 0, vegetableUnknown: 0, fruitDays: 0, oilyFishDays: 0, legumeDays: 0, processedMeatMeals: 0, sweetDrinks: 0, alcohol: 0, ultraProcessedMeals: 0, meals: 0 };
  for (const k of keys) {
    const rows = days.get(k);
    if (!rows) continue;
    const d = dayTotals(rows, k);
    out.loggedDays++;
    if (d.vegCupEq > 0 || d.hasVegetableFlag) out.vegetableDays++;
    else if (d.vegCoverage !== 'known') out.vegetableUnknown++;
    if (rows.some((e) => e.classification.fruit || (e.fped?.fruitCupEq ?? 0) > 0)) out.fruitDays++;
    if (rows.some((e) => e.classification.oilyFish)) out.oilyFishDays++;
    if (rows.some((e) => e.classification.legume)) out.legumeDays++;
    for (const e of rows) {
      out.meals++;
      if (e.classification.processedMeat) out.processedMeatMeals++;
      if (e.classification.sweetDrink) out.sweetDrinks++;
      if (e.classification.alcohol) out.alcohol++;
      if (e.classification.novaGroup === 4) out.ultraProcessedMeals++;
    }
  }
  return out;
}

export type Movement = {
  workouts: number;
  minutes: number;
  volumeKg: number;
  /** Known or estimated; absent when it could be worked out for none of them. */
  kcal?: number;
  estimated: boolean;
  /** Some of them had no figure, so `kcal` is the least it can be. */
  partKnown: boolean;
  /** Walks, runs, rides… that are not one of the workouts above. */
  outings: number;
  outingMinutes: number;
  distanceM: number;
};

export function movement(workouts: readonly Workout[], activities: readonly Activity[], keys: readonly string[], weightKg: number | undefined): Movement {
  const wanted = new Set(keys);
  const done = workouts.filter((w) => wanted.has(localDayKey(w.startAt)));
  const { energy, others } = sessionsOf(done, activities.filter((a) => wanted.has(localDayKey(a.startAt))), weightKg);
  const out: Movement = { workouts: done.length, minutes: 0, volumeKg: 0, estimated: false, partKnown: false, outings: others.length, outingMinutes: 0, distanceM: 0 };
  const burned = (kcal: number | undefined) => {
    if (kcal === undefined) out.partKnown = true;
    else out.kcal = (out.kcal ?? 0) + kcal;
  };
  for (const w of done) {
    out.minutes += minutesOf(w) ?? 0;
    out.volumeKg += volumeOf(w);
    const e = energy.get(w.id);
    burned(e?.kcal);
    out.estimated ||= e?.from === 'estimate';
  }
  for (const a of others) {
    out.outingMinutes += minutesOf(a) ?? 0;
    out.distanceM += a.distanceM ?? 0;
    burned(a.kcal);
  }
  return out;
}

/**
 * How the weight moved over a period: from the last weigh-in before it, or the first in it when there is none within as
 * many days before, to the newest one.
 */
export function weightChange(log: readonly { date: string; kg: number }[], keys: readonly string[], today: string): { from: number; to: number; days: number } | undefined {
  const usable = log.filter((w) => w.date <= today && Number.isFinite(w.kg)).sort((a, b) => (a.date < b.date ? -1 : 1));
  const rows = usable.filter((w) => w.date >= keys[0]!);
  if (rows.length === 0) return undefined;
  const back = usable.filter((w) => w.date < keys[0]!).pop();
  const a = back && (Date.parse(keys[0]!) - Date.parse(back.date)) / 86_400_000 <= keys.length ? back : rows[0];
  const b = rows[rows.length - 1];
  if (!a || !b || a.date === b.date) return undefined;
  return { from: a.kg, to: b.kg, days: Math.round((Date.parse(b.date) - Date.parse(a.date)) / 86_400_000) };
}

