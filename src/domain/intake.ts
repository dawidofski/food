import { ageOn, currentWeightKg } from '@/domain/targets';
import type { NutrientKey } from '@/types/nutrients';
import type { Profile, Sex, Targets } from '@/types/profile';
import type { Amounts, IntakeKey } from '@/types/supplement';

/**
 * How much of each vitamin, mineral and fatty acid an adult needs a day, and how much is still safe.
 *
 * References: EFSA, "Dietary Reference Values for nutrients: Summary report" (2017). A PRI covers nearly everyone; an AI
 * is a best estimate where the evidence does not allow a PRI. They go by age and sex, not by weight. Three scale with the
 * person's energy: thiamin (0.1 mg per MJ), niacin (1.6 mg per MJ) and ALA (0.5% of energy).
 *
 * Assumptions the screen states: zinc is the PRI at a phytate intake of 600 mg a day (the app cannot know the real one),
 * and a woman under 50 is taken as premenopausal, which decides iron.
 *
 * Limits: EFSA, "Overview on Tolerable Upper Intake Levels" (version 11, August 2025), for adults; iron and manganese are
 * EFSA "safe levels of intake", set where a true upper level could not be. Caffeine is EFSA's 2015 opinion (400 mg, or
 * 5.7 mg per kg when that is less). EPA with DHA is EFSA's 2012 opinion on supplements, 5 g.
 */
export type Reference = {
  amount: number;
  kind: 'PRI' | 'AI' | 'claim';
};

export type Limit = {
  amount: number;
  /** Which part of the intake EFSA's figure is about: everything, or only what is added by supplements. */
  scope: 'total' | 'supplement';
};

export type IntakeGuide = { reference: Partial<Record<IntakeKey, Reference>>; limit: Partial<Record<IntakeKey, Limit>> };

/** Folic acid from a supplement counts 1.7 times towards the folate reference, which is in food-folate equivalents (EFSA). */
export const FOLIC_ACID_FACTOR = 1.7;

const MJ = 239;
/** Below this age a woman's iron reference is the premenopausal one. The app cannot know, so it says so. */
export const MENOPAUSE_AGE = 50;

type Pair = [male: number, female: number, kind: 'PRI' | 'AI'];
const BY_SEX: Partial<Record<IntakeKey, Pair>> = {
  vitaminAUg: [750, 650, 'PRI'],
  vitaminCMg: [110, 95, 'PRI'],
  vitaminDUg: [15, 15, 'AI'],
  vitaminEMg: [13, 11, 'AI'],
  vitaminKUg: [70, 70, 'AI'],
  riboflavinMg: [1.6, 1.6, 'PRI'],
  vitaminB6Mg: [1.7, 1.6, 'PRI'],
  folateUg: [330, 330, 'PRI'],
  vitaminB12Ug: [4, 4, 'AI'],
  cholineMg: [400, 400, 'AI'],
  magnesiumMg: [350, 300, 'AI'],
  zincMg: [11.7, 9.3, 'PRI'],
  copperMg: [1.6, 1.3, 'AI'],
  seleniumUg: [70, 70, 'AI'],
  phosphorusMg: [550, 550, 'AI'],
  potassiumMg: [3500, 3500, 'AI'],
  epaDhaMg: [250, 250, 'AI'],
  iodineUg: [150, 150, 'AI'],
  biotinUg: [40, 40, 'AI'],
  pantothenicMg: [5, 5, 'AI'],
  manganeseMg: [3, 3, 'AI'],
  molybdenumUg: [65, 65, 'AI'],
};

const LIMIT: Partial<Record<IntakeKey, Limit>> = {
  calciumMg: { amount: 2500, scope: 'total' },
  copperMg: { amount: 5, scope: 'total' },
  iodineUg: { amount: 600, scope: 'total' },
  magnesiumMg: { amount: 250, scope: 'supplement' },
  molybdenumUg: { amount: 600, scope: 'total' },
  seleniumUg: { amount: 255, scope: 'total' },
  zincMg: { amount: 25, scope: 'total' },
  ironMg: { amount: 40, scope: 'total' },
  manganeseMg: { amount: 8, scope: 'total' },
  folateUg: { amount: 1000, scope: 'supplement' },
  // Nicotinamide, the form HSN and most labels use. EFSA's limit for nicotinic acid is only 10 mg; the screen says so.
  niacinMg: { amount: 900, scope: 'supplement' },
  // The limit is for preformed vitamin A. The food data mixes in carotene, so only the supplement is compared with it.
  vitaminAUg: { amount: 3000, scope: 'supplement' },
  vitaminB6Mg: { amount: 12, scope: 'total' },
  vitaminEMg: { amount: 300, scope: 'total' },
  vitaminDUg: { amount: 100, scope: 'total' },
  epaDhaMg: { amount: 5000, scope: 'supplement' },
};

/** For someone whose sex is not given: the lower need, so no gap is announced that only one of the two would have; iron the higher. */
function pick([m, f]: readonly number[], sex: Sex): number {
  return sex === 'male' ? m! : sex === 'female' ? f! : Math.min(m!, f!);
}

export function intakeGuide(profile: Profile | null, on: Date, targets: Targets): IntakeGuide {
  const sex = profile?.sex ?? 'unspecified';
  const age = profile?.dob ? ageOn(profile.dob, on) : NaN;
  const kg = profile ? currentWeightKg(profile) : undefined;
  const reference: IntakeGuide['reference'] = {};
  for (const [k, [m, f, kind]] of Object.entries(BY_SEX) as [IntakeKey, Pair][]) reference[k] = { amount: pick([m, f], sex), kind };
  const femaleIron = age >= MENOPAUSE_AGE ? 11 : 16;
  reference.ironMg = { amount: sex === 'male' ? 11 : femaleIron, kind: 'PRI' };
  reference.calciumMg = { amount: age >= 18 && age < 25 ? 1000 : 950, kind: 'PRI' };
  const energy = targets.maintenanceKcal;
  reference.thiaminMg = { amount: (0.1 * energy) / MJ, kind: 'PRI' };
  reference.niacinMg = { amount: (1.6 * energy) / MJ, kind: 'PRI' };
  reference.alaG = { amount: (0.005 * energy) / 9, kind: 'AI' };
  // Not something anyone lacks: the daily amount the EU's authorised claims for creatine rest on.
  reference.creatineG = { amount: 3, kind: 'claim' };
  const caffeine = Math.min(400, kg !== undefined ? 5.7 * kg : 400);
  return { reference, limit: { ...LIMIT, caffeineMg: { amount: caffeine, scope: 'total' } } };
}

/** What counts towards the reference: the same amount, except folic acid. */
export const countsTowards = (k: IntakeKey, fromSupplements: number): number => (k === 'folateUg' ? fromSupplements * FOLIC_ACID_FACTOR : fromSupplements);

/** The figure to hold against the limit, in the scope the limit is about. `food` absent means unknown, and the result is then a floor. */
export function againstLimit(limit: Limit, food: number | undefined, supplement: number): number {
  return limit.scope === 'supplement' ? supplement : (food ?? 0) + supplement;
}
export const isOverLimit = (limit: Limit | undefined, food: number | undefined, supplement: number): boolean =>
  limit !== undefined && supplement > 0 && againstLimit(limit, food, supplement) > limit.amount * 1.0001;

/** Every nutrient an intake can be shown for, in the order a screen lists them. */
export const INTAKE_ORDER: readonly IntakeKey[] = [
  'vitaminAUg', 'thiaminMg', 'riboflavinMg', 'niacinMg', 'pantothenicMg', 'vitaminB6Mg', 'biotinUg', 'folateUg', 'vitaminB12Ug', 'vitaminCMg',
  'vitaminDUg', 'vitaminEMg', 'vitaminKUg', 'cholineMg', 'calciumMg', 'phosphorusMg', 'magnesiumMg', 'potassiumMg', 'ironMg', 'zincMg', 'copperMg',
  'manganeseMg', 'seleniumUg', 'iodineUg', 'chromiumUg', 'molybdenumUg', 'epaDhaMg', 'alaG', 'creatineG', 'caffeineMg',
];

/** Adds up what a list of doses holds. */
export function doseTotals(doses: readonly { units: number; amounts: Amounts }[]): Amounts {
  const out: Amounts = {};
  for (const d of doses) for (const [k, v] of Object.entries(d.amounts) as [IntakeKey, number][]) out[k] = (out[k] ?? 0) + v * d.units;
  return out;
}

/**
 * What doses come to for the safe limits. EFSA's limits for vitamins and minerals are about every day over time, so a dose is
 * spread over the days it lasts. Caffeine is about the one day it is taken on, so it counts whole.
 */
export function limitTotals(doses: readonly { units: number; days: number; amounts: Amounts }[]): Amounts {
  const spread = doseTotals(doses.map((d) => ({ units: d.units / d.days, amounts: d.amounts })));
  const { caffeineMg } = doseTotals(doses);
  return caffeineMg === undefined ? spread : { ...spread, caffeineMg };
}

/** The nutrients the food data has figures for, among those above. */
export type FoodIntakeKey = Extract<IntakeKey, NutrientKey>;
