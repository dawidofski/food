import type { FoodLookup, LookupHit } from '@/domain/foodLookup';
import { everydayFood } from '@/data/everydayFoods';
import { getFood, getFoodByName, searchFoods } from '@/data/foodRepository';

/**
 * Better than the ~0.03 a full-word match scores and worse than the 0 of a person's own food with exactly this name,
 * so "leche" is milk unless they have a food of their own called "leche".
 */
const EVERYDAY_SCORE = 0.001;

function everydayHit(query: string): LookupHit | undefined {
  const known = everydayFood(query);
  const food = known && getFoodByName(known.food);
  return food ? { source: 'dataset', food, score: EVERYDAY_SCORE, serving: { grams: known.grams, label: known.serving, ...(known.each ? { each: known.each } : {}) } } : undefined;
}

/** The bundled dataset as a FoodLookup provider (reads the repository's module state at call time). */
export const datasetLookup: FoodLookup = {
  search: (query, limit = 10) => {
    if (limit <= 0) return [];
    const everyday = everydayHit(query);
    // One word meant one food: when that is all the caller wants, the search has nothing to add.
    if (everyday && limit === 1) return [everyday];
    const hits: LookupHit[] = searchFoods(query, limit)
      .filter((h) => h.food.id !== everyday?.food.id)
      .map((h) => ({ source: 'dataset' as const, food: h.food, score: h.score }));
    return everyday ? [everyday, ...hits].slice(0, limit) : hits;
  },
  get: (source, id) => (source === 'dataset' ? getFood(id) : undefined),
};
