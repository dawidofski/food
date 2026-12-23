import { countsTowards, type IntakeGuide } from '@/domain/intake';
import type { DatasetFood } from '@/types/food';
import { expandAllergenFlag } from '@/rules/catalogue/allergen';
import type { NutrientKey } from '@/types/nutrients';
import type { FoodIntakeKey } from '@/domain/intake';
import { SUPPLEMENT_ONLY_KEYS, type IntakeKey, type SupplementOnlyKey } from '@/types/supplement';

/**
 * Everyday foods sold in Spain, as the ordinary helping a person would eat. The amounts of each nutrient come from the
 * bundled USDA data by food id, never from here; the helpings are this app's own choice. `added` names what American makers
 * put into a food and Spanish ones usually do not, so it is not offered as a source of that. `allergens` adds what the data
 * leaves untagged: it has no gluten tag on wheat germ or on oats, which are seldom free of it.
 */
export const HELPINGS: readonly { id: string; say: string; grams: number; added?: readonly NutrientKey[]; allergens?: readonly string[] }[] = [
  { id: '2706293', say: 'a small tin of sardines', grams: 75 },
  { id: '2706268', say: 'a small tin of mackerel', grams: 75 },
  { id: '2706286', say: 'a salmon fillet', grams: 140 },
  { id: '2706303', say: 'a trout fillet', grams: 140 },
  { id: '2706311', say: 'a small tin of tuna', grams: 75 },
  { id: '2706241', say: 'a cod fillet', grams: 140 },
  { id: '2706350', say: 'a plate of mussels', grams: 135 },
  { id: '2706351', say: '6 oysters', grams: 90 },
  { id: '2706363', say: 'a plate of cooked prawns', grams: 100 },
  { id: '2706331', say: 'a plate of octopus', grams: 135 },
  { id: '2706153', say: 'a portion of beef liver', grams: 100 },
  { id: '2706154', say: 'a portion of chicken liver', grams: 100 },
  { id: '2705824', say: 'a beef steak', grams: 160 },
  { id: '2705877', say: 'a portion of pork tenderloin', grams: 140 },
  { id: '2705956', say: 'a chicken breast', grams: 140 },
  { id: '2707154', say: '2 boiled eggs', grams: 100 },
  { id: '2705386', say: 'a glass of milk', grams: 244, added: ['vitaminDUg', 'vitaminAUg'] },
  { id: '2705418', say: 'a pot of plain yogurt', grams: 125, added: ['vitaminDUg', 'vitaminAUg'] },
  { id: '2705717', say: 'two slices of Gouda or Edam', grams: 40 },
  { id: '2705716', say: 'a piece of goat’s cheese', grams: 40 },
  { id: '2707425', say: 'a plate of lentils', grams: 200 },
  { id: '2707418', say: 'a plate of chickpeas', grams: 200 },
  { id: '2707357', say: 'a plate of white beans', grams: 200 },
  { id: '2707435', say: 'a block of tofu', grams: 125 },
  { id: '2707436', say: 'a bowl of edamame', grams: 100 },
  { id: '2707489', say: 'a handful of almonds', grams: 30 },
  { id: '2707502', say: 'a handful of hazelnuts', grams: 30 },
  { id: '2707531', say: 'a handful of walnuts', grams: 30 },
  { id: '2707492', say: '1 Brazil nut', grams: 5 },
  { id: '2707516', say: 'a handful of peanuts', grams: 30 },
  { id: '2707582', say: 'a handful of shelled sunflower seeds', grams: 30 },
  { id: '2707581', say: 'a handful of shelled pumpkin seeds', grams: 30 },
  { id: '2707590', say: 'a tablespoon of chia seeds', grams: 12 },
  { id: '2707588', say: 'a tablespoon of ground flax seeds', grams: 10 },
  { id: '2707587', say: 'a tablespoon of tahini', grams: 15 },
  { id: '2708477', say: '2 tablespoons of wheat germ', grams: 15, allergens: ['gluten'] },
  { id: '2708489', say: 'a bowl of oats', grams: 50, allergens: ['gluten'] },
  { id: '2707709', say: '2 slices of wholemeal bread', grams: 70 },
  { id: '2708358', say: 'a plate of wholegrain pasta', grams: 200 },
  { id: '2709615', say: 'a plate of cooked spinach', grams: 150 },
  { id: '2709575', say: 'a plate of cooked chard', grams: 150 },
  { id: '2709647', say: 'a plate of cooked broccoli', grams: 150 },
  { id: '2709962', say: 'a plate of cooked peas', grams: 150 },
  { id: '2709834', say: 'a plate of asparagus', grams: 125 },
  { id: '2709801', say: 'a raw red pepper', grams: 120 },
  { id: '2709719', say: '2 tomatoes', grams: 200 },
  { id: '2709660', say: 'a carrot', grams: 60 },
  { id: '2709937', say: 'a plate of cooked mushrooms', grams: 120 },
  { id: '2709393', say: 'a plate of boiled potatoes', grams: 230 },
  { id: '2709697', say: 'a sweet potato', grams: 150 },
  { id: '2709171', say: 'an orange', grams: 154 },
  { id: '2709239', say: '2 kiwis', grams: 150 },
  { id: '2709283', say: 'a bowl of strawberries', grams: 150 },
  { id: '2709224', say: 'a banana', grams: 126 },
  { id: '2709223', say: 'half an avocado', grams: 75 },
  { id: '2710186', say: 'a tablespoon of olive oil', grams: 14 },
  { id: '2710336', say: '3 squares of dark chocolate', grams: 30 },
];

/** Where to find what the food data has no figures for. Names only: this app has no amounts to give. */
export const NAMED_SOURCES: Record<SupplementOnlyKey, string> = {
  iodineUg: 'Iodised salt, sea fish, mussels, milk and eggs.',
  biotinUg: 'Liver, eggs, nuts, seeds and mushrooms.',
  pantothenicMg: 'Meat, eggs, mushrooms, avocado and wholegrain cereals. It is in nearly every food.',
  manganeseMg: 'Wholegrain cereals, nuts, pulses and mussels.',
  chromiumUg: 'Meat, wholegrain cereals and nuts. EFSA sets no amount to reach: it found no proof that healthy people need more.',
  molybdenumUg: 'Pulses, cereals and nuts.',
  creatineG: 'Meat and fish, about 4 to 5 g in a kilogram raw. Matching 3 g a day would take over half a kilogram of meat every day, so food is not a practical replacement. You do not need creatine to be healthy; it is taken for strength training.',
};

export const hasFoodData = (k: IntakeKey): k is NutrientKey => !(SUPPLEMENT_ONLY_KEYS as readonly string[]).includes(k);

export type Offer = { say: string; allergens: readonly string[] };

/** Foods tagged with one of the person's allergens are never suggested, nor any whose own name has the flagged word in it ("kiwi"). */
export function avoiding(flaggedAllergens: readonly string[]): (o: Offer) => boolean {
  const flagged = new Set(flaggedAllergens.flatMap(expandAllergenFlag));
  return (o) => o.allergens.some((a) => expandAllergenFlag(a).some((t) => flagged.has(t))) || [...flagged].some((t) => o.say.toLowerCase().includes(t));
}

export type Swap = { say: string; foodId: string; each: number; times: number; kcal: number };

/**
 * Single foods that each make up `need` by themselves, the fewest helpings first and then the fewest calories. `none` holds
 * the richest foods instead when nothing does it within two helpings, with what one helping gives.
 */
export function swapsFor(key: NutrientKey, need: number, food: (id: string) => DatasetFood | undefined, avoid: (o: Offer) => boolean, limit = 4): { enough: Swap[]; richest: Swap[] } {
  const rows = HELPINGS.flatMap(({ id, say, grams, added, allergens }): Swap[] => {
    const f = food(id);
    const v = f?.per100g[key];
    if (!f || v === undefined || v <= 0 || added?.includes(key) || avoid({ say, allergens: [...f.allergens, ...(allergens ?? [])] })) return [];
    const each = (v * grams) / 100;
    return [{ say, foodId: id, each, times: Math.max(0.5, Math.ceil((need / each) * 2) / 2), kcal: ((f.per100g.energyKcal ?? 0) * grams) / 100 }];
  });
  const enough = rows.filter((r) => r.times <= 2).sort((a, b) => Math.max(1, a.times) - Math.max(1, b.times) || a.kcal * a.times - b.kcal * b.times).slice(0, limit);
  return { enough, richest: [...rows].sort((a, b) => b.each - a.each).slice(0, limit) };
}

export type SupplementRow = {
  key: IntakeKey;
  /** A day's share of this supplement, as the label counts it. */
  dose: number;
  /** The usual day's food. Absent when it is not known. */
  food?: number;
  reference?: number;
  verdict: 'covered' | 'short' | 'unknown' | 'no-reference';
  /** What food still has to bring when the supplement is stopped. Only with `short`. */
  gap?: number;
  /** What the supplement brings towards the reference. */
  counts: number;
};

/**
 * Per nutrient of a supplement: does food already bring enough, and if not, how much is missing without it. A figure in
 * `atLeast` left some food out, so being below the reference then says nothing.
 */
export function judgeSupplement(perDay: Partial<Record<IntakeKey, number>>, food: Partial<Record<IntakeKey, number>> | null, guide: IntakeGuide, atLeast: ReadonlySet<FoodIntakeKey> = new Set()): SupplementRow[] {
  return (Object.entries(perDay) as [IntakeKey, number][]).map(([key, dose]) => {
    const ref = guide.reference[key]?.amount;
    const eaten = food === null || !hasFoodData(key) ? undefined : food[key];
    const base = { key, dose, counts: countsTowards(key, dose), ...(eaten !== undefined ? { food: eaten } : {}), ...(ref !== undefined ? { reference: ref } : {}) };
    if (ref === undefined) return { ...base, verdict: 'no-reference' as const };
    if (eaten === undefined) return { ...base, verdict: 'unknown' as const };
    if (eaten >= ref) return { ...base, verdict: 'covered' as const };
    return atLeast.has(key as FoodIntakeKey) ? { ...base, verdict: 'unknown' as const } : { ...base, verdict: 'short' as const, gap: ref - eaten };
  });
}
