import { isKnownValue } from '@/domain/nutrients';
import type { DayTotals } from '@/domain/totals';
import type { DiaryEntry } from '@/types/diary';
import type { NutrientKey } from '@/types/nutrients';
import type { Targets } from '@/types/profile';

/**
 * A day of eating as a figure out of 100. This app's own sum of the person's own targets, not a medical measure.
 *
 * Eating far too little scores low. Every part but the energy itself is earned in step with the energy eaten, and a limit
 * is held against what was eaten, so the same day with smaller helpings never scores better once it is well short of its
 * energy. What the food data does not know is left out of the sum, not counted against the person or in their favour.
 */
export type PartId = 'proteinG' | 'fibreG' | 'produce' | 'energyKcal' | 'sodiumMg' | 'satFatG' | 'addedSugarsG';
export type Part = {
  id: PartId;
  /** Out of how many of the hundred. */
  worth: number;
  /** 0 to 1. Absent when the food data cannot say. */
  share?: number;
};
export type DayScore = {
  score: number;
  parts: Part[];
  /** The parts with their target reached, or their limit kept on a day with enough eaten. */
  met: PartId[];
};
/** Reached once, these stay reached however much more is eaten that day. A limit kept at lunch is not. */
export const LASTING: readonly PartId[] = ['proteinG', 'fibreG', 'produce'];

const WORTH: Record<PartId, number> = { proteinG: 25, fibreG: 15, produce: 15, energyKcal: 15, sodiumMg: 10, satFatG: 10, addedSugarsG: 10 };
export const PART_IDS = Object.keys(WORTH) as PartId[];

/**
 * WHO advises at least 400 g of fruit and vegetables a day. The food data counts them in cup equivalents, of roughly
 * 130 g each, so three stand for it. Its vegetable figure includes potatoes, which WHO's does not, and the screen says so.
 */
export const PRODUCE_CUPS = 3;
/** Below this much of the hundred being known, a score would mostly be a guess. */
const MIN_KNOWN = 60;
/** Within a tenth of the energy target is on it. */
const NEAR = 0.1;

const clamp = (v: number): number => Math.max(0, Math.min(1, v));

export function scoreDay(d: DayTotals, entries: readonly DiaryEntry[], t: Targets): DayScore | undefined {
  const kcal = d.nutrients.energyKcal;
  if (d.entryCount === 0 || !isKnownValue(kcal) || t.energyKcal <= 0) return undefined;
  const ratio = kcal / t.energyKcal;
  // Some of the energy is not known, and what is known is short of a day: how far along the day is cannot be said.
  if (d.coverage.energyKcal !== 'known' && ratio < 1 - NEAR) return undefined;
  /** How much of a day's food this is. */
  const eaten = clamp(ratio / (1 - NEAR));
  const complete = (k: NutrientKey): boolean => d.coverage[k] === 'known';

  /** A target to reach: a figure with gaps in it is a floor, so it can prove the target reached but not missed. */
  const reach = (v: number | undefined, known: boolean, target: number): number | undefined =>
    !isKnownValue(v) || target <= 0 ? undefined : v >= target ? eaten : known ? clamp(v / target) * eaten : undefined;
  /** A limit to stay under, gone by half as much again over it. With gaps only that can be said for certain. */
  const under = (k: 'sodiumMg' | 'satFatG' | 'addedSugarsG'): number | undefined => {
    const v = d.nutrients[k];
    if (!isKnownValue(v) || t[k] <= 0) return undefined;
    const left = clamp(1 - (v / (t[k] * Math.max(eaten, 0.01)) - 1) / 0.5);
    return left === 0 ? 0 : complete(k) ? left * eaten : undefined;
  };
  const near = clamp((0.5 - Math.abs(ratio - 1)) / (0.5 - NEAR));
  const cups = d.vegCupEq + entries.reduce((n, e) => n + (e.fped?.fruitCupEq ?? 0), 0);
  const share: Record<PartId, number | undefined> = {
    proteinG: reach(d.nutrients.proteinG, complete('proteinG'), t.proteinG),
    fibreG: reach(d.nutrients.fibreG, complete('fibreG'), t.fibreG),
    produce: reach(cups, d.vegCoverage === 'known', PRODUCE_CUPS),
    // Full marks near the target, none at half of it or half as much again.
    energyKcal: near === 0 || complete('energyKcal') ? near : undefined,
    sodiumMg: under('sodiumMg'), satFatG: under('satFatG'), addedSugarsG: under('addedSugarsG'),
  };
  const parts = PART_IDS.map((id): Part => ({ id, worth: WORTH[id], ...(share[id] !== undefined ? { share: share[id] } : {}) }));
  const known = parts.filter((p): p is Part & { share: number } => p.share !== undefined);
  const outOf = known.reduce((n, p) => n + p.worth, 0);
  if (outOf < MIN_KNOWN) return undefined;
  return {
    score: Math.round((known.reduce((n, p) => n + p.worth * p.share, 0) / outOf) * 100),
    parts,
    met: known.filter((p) => (p.id === 'proteinG' ? d.nutrients.proteinG! >= t.proteinG : p.id === 'fibreG' ? d.nutrients.fibreG! >= t.fibreG : p.id === 'produce' ? cups >= PRODUCE_CUPS : p.share >= 0.999)).map((p) => p.id),
  };
}
