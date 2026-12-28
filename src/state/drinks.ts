import { offDrink } from '@/data/offCache';
import type { FoodLookup } from '@/domain/foodLookup';
import type { DiaryEntry, FoodRef } from '@/types/diary';
import type { DatasetFood } from '@/types/food';

/** The survey's own names for its groups of drinks. Each food carries the name of its group, unless that is its own name. */
const DRINKS = new Set([
  'Beer', 'Wine', 'Liquor and cocktails', 'Coffee', 'Tea', 'Soft drinks', 'Diet soft drinks', 'Sport and energy drinks', 'Diet sport and energy drinks',
  'Other diet drinks', 'Fruit drinks', 'Smoothies and grain drinks', 'Nutritional beverages', 'Apple juice', 'Citrus juice', 'Other fruit juice', 'Vegetable juice', 'Baby juice',
  'Milk, whole', 'Milk, reduced fat', 'Milk, lowfat', 'Milk, nonfat', 'Flavored milk, whole', 'Flavored milk, reduced fat', 'Flavored milk, lowfat', 'Flavored milk, nonfat',
  'Plant-based milk', 'Milk shakes and other dairy drinks', 'Tap water', 'Bottled water', 'Baby water', 'Flavored or carbonated water', 'Enhanced water',
]);
/** In those groups, and not something to drink as it is. */
const NOT_AS_IT_IS = /not reconstituted|condensed|evaporated/i;

export const isDrink = (f: DatasetFood): boolean => DRINKS.has(f.synonyms[0] ?? f.name) && !NOT_AS_IT_IS.test(f.name);

function drinkOf(r: FoodRef, lookup: FoodLookup): boolean {
  if (r.source === 'dataset') {
    const f = lookup.get('dataset', r.foodId);
    return f !== undefined && isDrink(f);
  }
  if (r.source === 'off') return offDrink(r.foodId).drink;
  // Of the person's own foods and DeepSeek's estimates only this much is known.
  return r.source !== 'batch' && r.classification.sweetDrink;
}

/**
 * How much was drunk, with a gram counted as a millilitre as everywhere in the app, and how much alcohol was in it.
 * Absent means not known, or nothing of the kind. Alcohol is only given when every food with alcohol in it says how much.
 */
export function drinksIn(refs: readonly FoodRef[], lookup: FoodLookup): Pick<DiaryEntry, 'waterMl' | 'alcoholG'> {
  const ml = refs.filter((r) => drinkOf(r, lookup)).reduce((n, r) => n + r.grams, 0);
  const strong = refs.filter((r) => r.classification.alcohol).map((r) => {
    const per100 = r.source === 'off' ? offDrink(r.foodId).alcoholGPer100 : undefined;
    return per100 === undefined ? undefined : (per100 * r.grams) / 100;
  });
  const known = strong.filter((g): g is number => g !== undefined);
  return {
    ...(ml > 0 ? { waterMl: Math.round(ml) } : {}),
    ...(strong.length > 0 && known.length === strong.length ? { alcoholG: Math.round(known.reduce((a, b) => a + b, 0) * 10) / 10 } : {}),
  };
}
