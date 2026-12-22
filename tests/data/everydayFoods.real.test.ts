// @vitest-environment node
import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { datasetLookup } from '@/data/datasetLookup';
import { EVERYDAY_FOODS, everydayFood, everydaySuggestions } from '@/data/everydayFoods';
import { loadFoods, resetFoodRepository } from '@/data/foodRepository';
import { parseEntry } from '@/domain/parseEntry';
import { resolveItems, splitWith } from '@/domain/resolveItems';

const file = (p: string) => readFileSync(`public/data/${p}`, 'utf8');
const fromDisk = (async (url: string) => {
  const text = file(String(url).split('data/')[1]!);
  return { ok: true, status: 200, text: async () => text };
}) as unknown as typeof fetch;

beforeAll(async () => {
  resetFoodRepository();
  await loadFoods(fromDisk);
});

/** What the app would log for this text: name and whole grams, or the phrases it could not place. */
function logged(text: string): string[] {
  const items = splitWith(parseEntry(text).items, datasetLookup);
  const r = resolveItems(items, datasetLookup);
  return [
    ...r.refs.map((x) => `${datasetLookup.get(x.source, x.foodId)?.name} ${Math.round(x.grams)}`),
    ...r.needsHelp.map((n) => `? ${n.foodQuery}`),
  ];
}

describe('the everyday list against the real dataset', () => {
  it('names only foods that exist, with a usable helping', () => {
    const names = new Set((JSON.parse(file(JSON.parse(file('meta.json')).file)) as { name: string }[]).map((f) => f.name));
    expect(EVERYDAY_FOODS.filter((e) => !names.has(e.food)).map((e) => e.food)).toEqual([]);
    expect(EVERYDAY_FOODS.filter((e) => !(e.grams > 0 && e.grams <= 500 && e.serving !== ''))).toEqual([]);
  });

  it('gives every name to one entry only', () => {
    const seen = new Map<string, string>();
    const twice: string[] = [];
    for (const e of EVERYDAY_FOODS) for (const n of e.names) {
      if (seen.has(n)) twice.push(n);
      seen.set(n, e.food);
    }
    expect(twice).toEqual([]);
  });

  it.each([
    // Each of these logged a different food, or nothing, before the list existed.
    ['coffee', ['Coffee, brewed 200']],
    ['bread', ['Bread, white 30']],
    ['toast with butter', ['Bread, white, toasted 27', 'Butter, NFS 10']],
    ['leche', ['Milk, reduced fat (2%) 200']],
    ['200 g de pollo', ['Chicken breast, NS as to cooking method, skin not eaten 200']],
    ['pan con tomate', ['Bread, white 30', 'Tomatoes, raw 120']],
    ['2 cervezas y pan', ['Beer 660', 'Bread, white 30']],
    ['Jamón', ['Ham, prosciutto 40']],
    ['copa de vino', ['Wine, red 150']],
    ['a bowl of cereal', ['Cereal, ready-to-eat, NFS 40']],
    // Counting one of them, not one helping of them.
    ['10 almonds', ['Almonds, NFS 12']],
    ['almonds', ['Almonds, NFS 30']],
    ['3 cookies', ['Cookie, NFS 90']],
    ['2 slices of ham', ['Ham 40']],
    ['half an avocado', ['Avocado, raw 75']],
    ['3 eggs', ['Egg, whole, boiled or poached 150']],
    ['eggs and bacon', ['Egg, whole, boiled or poached 100', 'Pork bacon, smoked or cured, cooked 24']],
    ['handful of peanuts', ['Peanuts, NFS 30']],
    ['some rice', ['Rice, white, cooked, no added fat 158']],
    ['he comido arroz con pollo', ['Rice, white, cooked, no added fat 158', 'Chicken breast, NS as to cooking method, skin not eaten 120']],
    // Nothing in the dataset is this, so it asks rather than logging something that sounds near.
    ['salmorejo', ['? salmorejo']],
    ['fabada', ['? fabada']],
  ])('%s', (text, want) => expect(logged(text)).toEqual(want));

  it('never matches part of a phrase', () => {
    expect(everydayFood('bread pudding')).toBeUndefined();
    expect(everydayFood('chocolate milkshake')).toBeUndefined();
  });

  it('suggests from the first letters, best match first', () => {
    expect(everydaySuggestions('pla', 3).map((s) => s.name)).toContain('platano');
    expect(everydaySuggestions('rice', 3)[0]?.name).toBe('rice');
    expect(everydaySuggestions('', 3)).toEqual([]);
  });
});
