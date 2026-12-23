import { everydayName, everydaySuggestions } from '@/data/everydayFoods';
import { getFoodByName } from '@/data/foodRepository';
import { batchIsEmpty, batchWeightKnown } from '@/domain/batches';
import { localDayKey } from '@/domain/dayBoundary';
import type { FoodLookup, LookupHit } from '@/domain/foodLookup';
import { mealFromClock } from '@/domain/meals';
import { parseQuantity } from '@/domain/quantity';
import { resolveItems } from '@/domain/resolveItems';
import { hasFlaggedAllergen } from '@/rules/catalogue/allergen';
import { portionsText } from '@/domain/savedMeals';
import { dayTotals } from '@/domain/totals';
import type { DiaryEntry, FoodRef, FoodSource, MealSlot } from '@/types/diary';
import type { DatasetFood } from '@/types/food';
import type { Targets } from '@/types/profile';

/**
 * What the log sheet offers so that most entries need no typing: foods that match the letters so far, the things this
 * person usually has at this meal, and the last time they had this meal.
 *
 * Nothing here logs anything. The first three are a count of what is already in the diary plus a search; `fitsToday` weighs
 * what is in the diary against the person's own targets for the day.
 */

/** A food put on the plate: which one, and how much. `unit` is what one tap of "1" means. */
export type Picked = {
  source: FoodSource;
  foodId: string;
  /** The short word a person would use. */
  name: string;
  grams: number;
  unit: { grams: number; label: string };
  /** A batch nobody weighed: it is counted in portions, and its grams are nominal and must never be shown. */
  unweighed?: true;
};

/** The amount in words a screen may show. */
export function amountText(p: Pick<Picked, 'grams' | 'unit' | 'unweighed'>, inGrams: (g: number) => string): string {
  return p.unweighed ? portionsText(Math.round((p.grams / p.unit.grams) * 100) / 100) : inGrams(p.grams);
}

export type Suggestion = Picked & {
  /** The food's full name in its source, shown under the short one so a near miss can be seen. */
  fullName: string;
  /** Why it is offered: it has been logged before, it is the person's own, or the search found it. */
  why: 'eaten' | 'own' | 'found';
};

const plain = (s: string): string =>
  s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/** Where the piece now being typed starts. A comma between digits is a decimal, not a separator. */
const BREAK = /,(?!\d)|[;+\n]|\s(?:and|y)\s/gi;

/** Splits "toast, 2 eg" into what is finished ("toast, ") and what is still being typed ("2 eg"). */
export function lastFragment(text: string): { before: string; fragment: string } {
  let cut = 0;
  for (const m of text.matchAll(BREAK)) cut = (m.index ?? 0) + m[0].length;
  const rest = text.slice(cut);
  const lead = rest.length - rest.trimStart().length;
  return { before: text.slice(0, cut + lead), fragment: rest.trim() };
}

export const shortName = (source: FoodSource, food: DatasetFood): string => {
  const everyday = source === 'dataset' ? everydayName(food.name) : undefined;
  const name = everyday ?? food.name;
  return name.charAt(0).toUpperCase() + name.slice(1);
};

/** One helping of a food, by the same rules that would apply if its name were typed. 100 g when nothing is known. */
function helping(hit: LookupHit, lookup: FoodLookup): { grams: number; label: string } {
  const only: FoodLookup = { search: () => [hit], get: (s, id) => lookup.get(s, id) };
  const ref = resolveItems([{ rawFragment: hit.food.name, quantity: { count: 1, assumed: true }, foodQuery: hit.food.name }], only).refs[0];
  return ref ? { grams: ref.grams, label: ref.portionLabel ?? `${Math.round(ref.grams)} g` } : { grams: 100, label: '100 g' };
}

const unweighed = (source: FoodSource, foodId: string): { unweighed?: true } => (source === 'batch' && !batchWeightKnown(foodId) ? { unweighed: true } : {});

/** A food from an earlier entry or a saved meal, as something to put on the plate. Undefined when the food is gone. */
export function asPicked(r: Pick<FoodRef, 'source' | 'foodId' | 'grams'>, lookup: FoodLookup): Picked | undefined {
  const food = lookup.get(r.source, r.foodId);
  if (!food) return undefined;
  const unit = helping({ source: r.source, food, score: 0, ...servingFor(food, r.source) }, lookup);
  return { source: r.source, foodId: r.foodId, name: shortName(r.source, food), grams: r.grams, unit, ...unweighed(r.source, r.foodId) };
}

const keyOf = (r: { source: FoodSource; foodId: string }): string => `${r.source}:${r.foodId}`;

/** Foods logged before, each with the weight it was last logged at and how often. */
export type Eaten = Map<string, { ref: FoodRef; times: number }>;

export function eatenFoods(entries: DiaryEntry[]): Eaten {
  const out: Eaten = new Map();
  for (const e of [...entries].sort((a, b) => a.at.localeCompare(b.at))) {
    for (const ref of e.items) out.set(keyOf(ref), { ref, times: (out.get(keyOf(ref))?.times ?? 0) + 1 });
  }
  return out;
}

/** Up to `limit` foods for what is being typed: ones eaten before, then everyday names, then the search. */
export function suggestFoods(typed: string, lookup: FoodLookup, eaten: Eaten, limit = 7): Suggestion[] {
  const q = parseQuantity(typed.toLowerCase());
  const query = plain(q ? q.rest : typed);
  if (query.length < 2) return [];
  const words = query.split(' ');
  const matches = (text: string): boolean => {
    const have = plain(text).split(' ');
    return words.every((w) => have.some((h) => h.startsWith(w)));
  };

  const out: Suggestion[] = [];
  const seen = new Set<string>();
  const add = (hit: LookupHit, why: Suggestion['why'], name?: string, lastGrams?: number): void => {
    const key = keyOf({ source: hit.source, foodId: hit.food.id });
    if (seen.has(key) || out.length >= limit) return;
    seen.add(key);
    const one = helping(hit, lookup);
    let grams = lastGrams ?? one.grams;
    if (q) {
      const asked = resolveItems([{ rawFragment: typed, quantity: q.quantity, foodQuery: hit.food.name }], {
        search: () => [hit], get: (s, id) => lookup.get(s, id),
      }).refs[0];
      if (asked) grams = asked.grams;
    }
    const short = name ? name.charAt(0).toUpperCase() + name.slice(1) : shortName(hit.source, hit.food);
    out.push({ source: hit.source, foodId: hit.food.id, name: short, fullName: hit.food.name, grams, unit: one, why, ...unweighed(hit.source, hit.food.id) });
  };

  const before = [...eaten.values()]
    .map((x) => ({ ...x, food: lookup.get(x.ref.source, x.ref.foodId) }))
    .filter((x): x is typeof x & { food: DatasetFood } => x.food !== undefined && matches(`${x.food.name} ${shortName(x.ref.source, x.food)}`))
    .sort((a, b) => b.times - a.times)
    .slice(0, 3);
  for (const x of before) add({ source: x.ref.source, food: x.food, score: 0, ...servingFor(x.food, x.ref.source) }, 'eaten', undefined, x.ref.grams);

  const found = lookup.search(query, limit);
  for (const h of found) if (h.source !== 'dataset') add(h, 'own');
  for (const s of everydaySuggestions(query, limit)) {
    const food = getFoodByName(s.food.food);
    if (food) add({ source: 'dataset', food, score: 0, serving: { grams: s.food.grams, label: s.food.serving, ...(s.food.each ? { each: s.food.each } : {}) } }, 'found', s.name);
  }
  for (const h of found) add(h, 'found');
  return out;
}

/** The everyday helping of a dataset food, when it has one, so a food eaten before keeps the same "1". */
function servingFor(food: DatasetFood, source: FoodSource): Pick<LookupHit, 'serving'> {
  const name = source === 'dataset' ? everydayName(food.name) : undefined;
  const known = name === undefined ? undefined : everydaySuggestions(name, 1)[0]?.food;
  return known && known.food === food.name ? { serving: { grams: known.grams, label: known.serving, ...(known.each ? { each: known.each } : {}) } } : {};
}

/** Something this person has had more than once at this meal, at the weights they had last time. */
export type Usual = { key: string; label: string; refs: FoodRef[]; days: number };

const label = (refs: FoodRef[], lookup: FoodLookup): string | undefined => {
  const names: string[] = [];
  for (const r of refs) {
    const food = lookup.get(r.source, r.foodId);
    if (!food) return undefined; // one of the foods is gone, so this can no longer be logged whole
    names.push(shortName(r.source, food));
  }
  return names.length === 0 ? undefined : names.map((n, i) => (i === 0 ? n : n.charAt(0).toLowerCase() + n.slice(1))).join(', ');
};

const slotOf = (e: DiaryEntry): MealSlot => e.meal ?? mealFromClock(new Date(e.at));

/** Entries whose figures were corrected by hand are left out: one tap here works a food out afresh. */
const repeatable = (e: DiaryEntry): boolean => e.items.length > 0 && !(e.correctedKeys && e.correctedKeys.length > 0);

/** The usual things for a meal: the same foods logged together on at least two different days, most often first. */
export function usualFor(entries: DiaryEntry[], meal: MealSlot, lookup: FoodLookup, limit = 4): Usual[] {
  const groups = new Map<string, { last: DiaryEntry; days: Set<string> }>();
  for (const e of [...entries].sort((a, b) => a.at.localeCompare(b.at))) {
    if (slotOf(e) !== meal || !repeatable(e)) continue;
    const key = e.items.map(keyOf).sort().join('+');
    const g = groups.get(key);
    groups.set(key, { last: e, days: (g?.days ?? new Set<string>()).add(localDayKey(e.at)) });
  }
  return [...groups.entries()]
    .filter(([, g]) => g.days.size >= 2)
    .sort((a, b) => b[1].days.size - a[1].days.size || b[1].last.at.localeCompare(a[1].last.at))
    .flatMap(([key, g]) => {
      const text = label(g.last.items, lookup);
      return text === undefined ? [] : [{ key, label: text, refs: g.last.items, days: g.days.size }];
    })
    .slice(0, limit);
}

/** Everything in this meal on the most recent earlier day that had it, within a week. */
export function lastSameMeal(entries: DiaryEntry[], meal: MealSlot, dayKey: string, lookup: FoodLookup): { dayKey: string; label: string; refs: FoodRef[] } | undefined {
  const weekBefore = localDayKey(new Date(new Date(`${dayKey}T12:00:00`).getTime() - 7 * 24 * 3600 * 1000));
  const inMeal = entries.filter((e) => slotOf(e) === meal && localDayKey(e.at) < dayKey && localDayKey(e.at) >= weekBefore);
  const day = inMeal.map((e) => localDayKey(e.at)).sort().at(-1);
  if (day === undefined) return undefined;
  const that = inMeal.filter((e) => localDayKey(e.at) === day).sort((a, b) => a.at.localeCompare(b.at));
  if (!that.every(repeatable)) return undefined;
  const refs = that.flatMap((e) => e.items);
  const text = label(refs, lookup);
  return text === undefined ? undefined : { dayKey: day, label: text, refs };
}

/** Something this person already eats, that suits what is left of the day. */
export type Fit = { key: string; label: string; refs: FoodRef[]; kcal: number; proteinG?: number; /** What it does for the day, in a few words. */ why: string };

/** Roughly how a day's energy is shared between meals. This app's own split, used only to size what is offered. */
const SHARE: Record<MealSlot, number> = { breakfast: 0.2, lunch: 0.35, dinner: 0.35, snack: 0.1 };
const ORDER: readonly MealSlot[] = ['breakfast', 'lunch', 'dinner'];

/**
 * Up to `limit` things eaten before at this meal, those that suit the rest of the day first: near this meal's share of
 * the energy left, with the protein, fibre and vegetables still missing, and without passing a limit. Lunches and
 * dinners stand in for each other. Drinks with alcohol, batches with no portions left and foods tagged with a flagged
 * allergen are never offered. Nothing is offered once the day's energy is as good as used up.
 */
export function fitsToday(entries: DiaryEntry[], meal: MealSlot, dayKey: string, targets: Targets, lookup: FoodLookup, { limit = 3, clock = meal, flagged = [] }: { limit?: number; clock?: MealSlot; flagged?: readonly string[] } = {}): Fit[] {
  const mine = entries.filter((e) => localDayKey(e.at) === dayKey);
  const day = dayTotals(mine, dayKey);
  // Something eaten today has no energy figure, so what is left cannot be said and nothing is offered on it.
  if (day.entryCount > 0 && day.coverage.energyKcal !== 'known') return [];
  const left = targets.energyKcal - (day.nutrients.energyKcal ?? 0);
  if (left < 80) return [];
  const logged = new Set(mine.map(slotOf));
  /** Where the day has got to: the meal itself, or for a snack the meal the clock says. */
  const from = meal === 'snack' ? clock : meal;
  // Meals before this one that were skipped are not coming any more.
  const ahead = (from === 'snack' ? [] : ORDER.slice(ORDER.indexOf(from))).filter((m) => m === meal || !logged.has(m));
  const slots = new Set<MealSlot>([meal, ...ahead, ...(logged.has('snack') ? [] : ['snack' as const])]);
  const part = SHARE[meal] / [...slots].reduce((n, m) => n + SHARE[m], 0);
  const budget = left * part;
  /** Unknown is not missing: with a gap in today's figure nothing is claimed about it. */
  const missing = (k: 'proteinG' | 'fibreG'): number => (day.entryCount > 0 && day.coverage[k] !== 'known' ? 0 : Math.max(0, targets[k] - (day.nutrients[k] ?? 0)) * part);
  const room = (k: 'sodiumMg' | 'satFatG' | 'addedSugarsG'): number => targets[k] - (day.nutrients[k] ?? 0);
  const alike = (m: MealSlot): boolean => m === meal || (meal !== 'snack' && meal !== 'breakfast' && (m === 'lunch' || m === 'dinner'));

  const groups = new Map<string, DiaryEntry>();
  for (const e of [...entries].sort((a, b) => a.at.localeCompare(b.at))) {
    if (e.classification?.alcohol || e.items.some((r) => (r.source === 'batch' && batchIsEmpty(r.foodId)) || hasFlaggedAllergen(lookup.get(r.source, r.foodId)?.allergens ?? [], flagged))) continue;
    if (alike(slotOf(e)) && repeatable(e)) groups.set(e.items.map(keyOf).sort().join('+'), e);
  }
  const had = new Set(mine.map((e) => e.items.map(keyOf).sort().join('+')));
  const rated = [...groups].flatMap(([key, e]) => {
    const n = e.nutrients;
    const kcal = n.energyKcal;
    if (had.has(key) || kcal === undefined || kcal < 30 || kcal > left * 1.05) return [];
    const helps = (have: number | undefined, want: number): number => (want <= 0 ? 0 : Math.min(1, (have ?? 0) / want));
    const protein = helps(n.proteinG, missing('proteinG'));
    const fibre = helps(n.fibreG, missing('fibreG'));
    const plants = Math.min(1, ((e.fped?.vegCupEq ?? 0) + (e.fped?.fruitCupEq ?? 0)) / 1);
    const passed = (['sodiumMg', 'satFatG', 'addedSugarsG'] as const).filter((k) => (n[k] ?? 0) > Math.max(room(k), targets[k] * 0.02));
    /** Near a limit, not knowing what this adds to it is worth saying. */
    const unsure = (['sodiumMg', 'satFatG', 'addedSugarsG'] as const).find((k) => n[k] === undefined && (room(k) < targets[k] / 4 || day.nutrients[k] === undefined && day.entryCount > 0));
    const off = Math.abs(kcal - budget) / budget;
    const rate = protein + 0.6 * fibre + 0.6 * plants - Math.min(1.5, off) - 0.7 * passed.length;
    const name = { sodiumMg: 'sodium', satFatG: 'saturated fat', addedSugarsG: 'added sugar' } as const;
    const why = passed.length > 0 ? (room(passed[0]!) < 0 ? `adds more ${name[passed[0]!]}, and you are over the limit already` : `takes you over your ${name[passed[0]!]} limit`)
      : protein >= 0.9 && missing('proteinG') > 5 ? 'brings the protein this meal needs'
        : fibre >= 0.9 && missing('fibreG') > 2 ? 'brings the fibre this meal needs'
          : plants >= 0.8 ? 'plenty of fruit or vegetables' : 'fits the calories left';
    const note = unsure && passed.length === 0 ? `${why}, but its ${name[unsure]} is not known` : why;
    const text = label(e.items, lookup);
    return text === undefined ? [] : [{ rate, fit: { key, label: text, refs: e.items, kcal, ...(n.proteinG !== undefined ? { proteinG: n.proteinG } : {}), why: note } }];
  });
  return rated.sort((a, b) => b.rate - a.rate).slice(0, limit).map((x) => x.fit);
}
