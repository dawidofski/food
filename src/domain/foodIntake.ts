import { localDayKey } from '@/domain/dayBoundary';
import { INTAKE_ORDER, type FoodIntakeKey } from '@/domain/intake';
import { hasFoodData } from '@/domain/foodSources';
import { isKnownValue } from '@/domain/nutrients';
import type { DiaryEntry } from '@/types/diary';
import type { DatasetFood } from '@/types/food';

export const FOOD_INTAKE_KEYS = INTAKE_ORDER.filter(hasFoodData) as FoodIntakeKey[];

export type FoodIntake = {
  entryCount: number;
  energyKcal: number;
  /** Absent means nobody knew it: unknown, never zero. */
  amounts: Partial<Record<FoodIntakeKey, number>>;
  /**
   * The figures that are "at least": some food that day had no value for it. Vitamin B3 always is, because the food data has
   * only the vitamin itself and not what the body makes from protein, which the reference counts.
   */
  atLeast: Set<FoodIntakeKey>;
};

const counted = (e: DiaryEntry): boolean => e.state === 'active' && e.userAction !== 'cancelled';

/** True when an entry was logged before the app followed all of these nutrients, so its foods have to be looked up again. */
export const needsFoods = (entries: readonly DiaryEntry[]): boolean =>
  entries.some((e) => counted(e) && FOOD_INTAKE_KEYS.some((k) => e.coverage[k] === undefined) && e.items.some((i) => i.source === 'dataset'));

/**
 * What one entry brings of a nutrient. An entry logged before the app followed it has no word on it at all; its amount is
 * then worked out from the foods it names, for this screen only. Nothing stored is changed.
 */
function ofEntry(e: DiaryEntry, k: FoodIntakeKey, food: (id: string) => DatasetFood | undefined): { value: number | undefined; whole: boolean } {
  const v = e.nutrients[k];
  if (e.coverage[k] !== undefined || isKnownValue(v)) return { value: isKnownValue(v) ? v : undefined, whole: e.coverage[k] === 'known' };
  let sum = 0;
  let known = 0;
  for (const i of e.items) {
    const per = i.source === 'dataset' ? food(i.foodId)?.per100g[k] : undefined;
    if (!isKnownValue(per)) continue;
    sum += (per * i.grams) / 100;
    known++;
  }
  return { value: known > 0 ? sum : undefined, whole: known === e.items.length && known > 0 };
}

export function foodIntakeOn(entries: readonly DiaryEntry[], dayKey: string, food: (id: string) => DatasetFood | undefined): FoodIntake {
  const day = entries.filter((e) => counted(e) && localDayKey(e.at) === dayKey);
  const out: FoodIntake = { entryCount: day.length, energyKcal: 0, amounts: {}, atLeast: new Set() };
  for (const e of day) {
    if (isKnownValue(e.nutrients.energyKcal)) out.energyKcal += e.nutrients.energyKcal;
    for (const k of FOOD_INTAKE_KEYS) {
      const { value, whole } = ofEntry(e, k, food);
      if (value !== undefined) out.amounts[k] = (out.amounts[k] ?? 0) + value;
      if (!whole || k === 'niacinMg') out.atLeast.add(k);
    }
  }
  return out;
}

export type UsualFood = { days: number; amounts: FoodIntake['amounts']; atLeast: Set<FoodIntakeKey> };
/** Fewer days than this say little about how someone usually eats. */
export const MIN_USUAL_DAYS = 3;

/**
 * The average day over `dayKeys`. A day with less than half of the energy the person needs was hardly logged, and counting
 * it would make food look poorer than it is, so it is left out.
 */
export function usualFood(entries: readonly DiaryEntry[], dayKeys: readonly string[], maintenanceKcal: number, food: (id: string) => DatasetFood | undefined): UsualFood {
  const days = dayKeys.map((k) => foodIntakeOn(entries, k, food)).filter((d) => d.entryCount > 0 && d.energyKcal >= maintenanceKcal / 2);
  const out: UsualFood = { days: days.length, amounts: {}, atLeast: new Set() };
  for (const k of FOOD_INTAKE_KEYS) {
    const v = days.map((d) => d.amounts[k]).filter(isKnownValue);
    if (v.length > 0) out.amounts[k] = v.reduce((a, b) => a + b, 0) / days.length;
    if (days.some((d) => d.atLeast.has(k))) out.atLeast.add(k);
  }
  return out;
}
