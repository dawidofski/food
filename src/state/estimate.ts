import { estimatePhrases, type AiDeps } from '@/ai/aiFallback';
import type { AiFailure } from '@/ai/deepseek';
import type { AiEstimate } from '@/ai/schemas';
import { keepEstimate, NO_FLAGS } from '@/domain/customFoods';
import type { FoodLookup } from '@/domain/foodLookup';
import type { ParsedItem } from '@/domain/parseEntry';
import { replaySavedMeal } from '@/domain/savedMeals';
import type { FoodRef, FoodSource, Resolution } from '@/types/diary';
import type { DatasetFood } from '@/types/food';

/** Why nothing came of asking. 'nothing' is an answer that held no food the app could use. */
export type NoEstimate = AiFailure | 'nothing';

const keep = (e: AiEstimate, typed?: string): Promise<{ source: FoodSource; food: DatasetFood }> =>
  keepEstimate({ name: e.name, per100g: e.per100g, classification: e.classification, allergens: e.allergens, referencePortion: e.portion }, typed);

/** The words to remember a food by: not a whole sentence, and not words the app already knows as another food. */
const nameToKeep = (item: ParsedItem, found: AiEstimate[], lookup: FoodLookup): string | undefined =>
  found.length === 1 && item.foodQuery.length <= 60 && lookup.search(item.foodQuery, 1).length === 0 ? item.foodQuery : undefined;

/**
 * Fills in the foods of an entry the app does not know, from DeepSeek, and works the entry's figures out over all of them.
 * Foods the app did find keep their own figures. Whatever nothing came back for stays in `needsHelp`.
 *
 * Resolves with null when nothing could be filled in. `wanted` is asked before anything is kept, so an entry the person
 * has left meanwhile leaves nothing behind.
 */
export async function fillIn(
  text: string,
  items: ParsedItem[],
  resolution: Resolution,
  lookup: FoodLookup,
  ai: AiDeps | undefined,
  wanted: () => boolean,
  onFailure: (why: NoEstimate) => void,
): Promise<{ items: ParsedItem[]; resolution: Resolution } | null> {
  const unknown = new Set(resolution.needsHelp);
  // Foods picked from a list come with only the typed ones that were found, so what was not found is added back.
  const all = [...items, ...resolution.needsHelp.filter((i) => !items.includes(i))];
  // Nothing could be read as a food at all: then the whole line is what is not known.
  if (all.length === 0) {
    const whole: ParsedItem = { rawFragment: text.trim(), quantity: { count: 1, assumed: true }, foodQuery: text.trim() };
    all.push(whole);
    unknown.add(whole);
  }
  const ask = all.filter((i) => unknown.has(i));
  let failed: NoEstimate = 'nothing';
  const answers = await estimatePhrases(ask.map((i) => i.rawFragment), ai, (f) => { failed = f === 'bad-response' ? 'nothing' : f; });
  if (!wanted()) return null;
  if (answers === null) {
    if (failed !== 'nothing') onFailure(failed);
    return null;
  }
  if (answers.every((a) => a.length === 0)) { onFailure(failed); return null; }

  const refs: FoodRef[] = [];
  const out: ParsedItem[] = [];
  const left: ParsedItem[] = [];
  const fresh = new Map<string, DatasetFood>();
  let known = 0;
  for (const item of all) {
    if (!unknown.has(item)) {
      refs.push(resolution.refs[known++]!);
      out.push(item);
      continue;
    }
    const found = answers[ask.indexOf(item)] ?? [];
    if (found.length === 0) { left.push(item); out.push(item); continue; }
    const typed = nameToKeep(item, found, lookup);
    for (const e of found) {
      const { source, food } = await keep(e, typed);
      fresh.set(food.id, food);
      const one = found.length === 1;
      // A weight the person gave is theirs, whatever the estimate made of it.
      const stated = one ? item.quantity.grams : undefined;
      const grams = stated ?? e.grams;
      const count = one ? (item.quantity.count ?? 1) : 1;
      const each = stated === undefined && Math.abs(count * e.portion.grams - grams) < 1;
      refs.push({ source, foodId: food.id, grams, classification: NO_FLAGS, ...(each ? { portionLabel: e.portion.label } : {}) });
      out.push({ rawFragment: item.rawFragment, quantity: stated !== undefined ? { grams } : each ? { count } : { count: 1 }, foodQuery: food.name });
    }
  }
  const done = replaySavedMeal({ id: '', name: '', savedAt: '', refs }, { search: lookup.search, get: (s, id) => fresh.get(id) ?? lookup.get(s, id) });
  if (done.missing.length > 0) { onFailure('nothing'); return null; }
  if (left.length > 0) onFailure(failed);
  return { items: out, resolution: { ...done.resolution, needsHelp: left } };
}

/**
 * The same for a batch being cooked: each ingredient that was not found is worked out and kept under the words it was typed
 * in, so the batch finds it when it is worked out again. Says how many were kept.
 */
export async function keepIngredients(missing: ParsedItem[], lookup: FoodLookup, ai: AiDeps | undefined, onFailure: (why: NoEstimate) => void): Promise<number> {
  let failed: NoEstimate = 'nothing';
  const answers = await estimatePhrases(missing.map((i) => i.rawFragment), ai, (f) => { failed = f === 'bad-response' ? 'nothing' : f; });
  let kept = 0;
  for (const [n, item] of missing.entries()) {
    const found = answers?.[n] ?? [];
    const typed = nameToKeep(item, found, lookup);
    if (typed === undefined) continue;
    await keep(found[0]!, typed);
    kept += 1;
  }
  if (kept < missing.length && (answers !== null || failed !== 'nothing')) onFailure(failed);
  return kept;
}
