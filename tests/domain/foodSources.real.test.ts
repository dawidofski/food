import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { HSN_PRODUCTS } from '@/data/hsnProducts';
import { avoiding, HELPINGS, hasFoodData, judgeSupplement, NAMED_SOURCES, swapsFor } from '@/domain/foodSources';
import { searchHsn } from '@/domain/hsnSearch';
import { INTAKE_ORDER } from '@/domain/intake';
import type { DatasetFood } from '@/types/food';
import type { NutrientKey } from '@/types/nutrients';
import type { SupplementOnlyKey } from '@/types/supplement';

const meta = JSON.parse(readFileSync('public/data/meta.json', 'utf8')) as { file: string };
const foods = new Map((JSON.parse(readFileSync(`public/data/${meta.file}`, 'utf8')) as DatasetFood[]).map((f) => [f.id, f]));
const food = (id: string) => foods.get(id);
const none = () => false;

describe('foods instead of a supplement', () => {
  test('every helping is a food in the bundled data, once', () => {
    expect(HELPINGS.filter((h) => !foods.has(h.id)).map((h) => h.say)).toEqual([]);
    expect(new Set(HELPINGS.map((h) => h.id)).size).toBe(HELPINGS.length);
  });
  test('every nutrient a supplement may hold has foods or a sentence', () => {
    for (const k of INTAKE_ORDER) {
      if (!hasFoodData(k)) expect(NAMED_SOURCES[k as SupplementOnlyKey].length, k).toBeGreaterThan(10);
      else if (k !== 'caffeineMg') expect(swapsFor(k as NutrientKey, 1, food, none).richest.length, k).toBeGreaterThan(0);
    }
  });
  test('what is offered really brings the amount', () => {
    const { enough } = swapsFor('magnesiumMg', 100, food, none);
    expect(enough.length).toBeGreaterThan(0);
    for (const s of enough) expect(s.each * s.times).toBeGreaterThanOrEqual(100);
  });
  test('says when no food does it alone', () => {
    const r = swapsFor('vitaminDUg', 100, food, none);
    expect(r.enough).toEqual([]);
    expect(r.richest[0]!.say).toMatch(/salmon|trout|mackerel|sardines/);
  });
  test('milk is not offered for the vitamin D that only American milk has', () => {
    const r = swapsFor('vitaminDUg', 0.5, food, none, 99);
    expect([...r.enough, ...r.richest].some((s) => /milk|yogurt/.test(s.say))).toBe(false);
  });
  test('an allergy takes the foods out', () => {
    const r = swapsFor('epaDhaMg', 250, food, avoiding(['fish', 'shellfish']), 99);
    expect(r.richest.some((s) => /sardines|salmon|mussels|prawns|oysters/.test(s.say))).toBe(false);
  });
});

test('gluten takes out oats and wheat germ, which the data does not mark, and a plain word takes out its food', () => {
  const said = (k: NutrientKey, flags: string[]) => swapsFor(k, 1, food, avoiding(flags), 99).richest.map((s) => s.say).join(' ');
  expect(said('zincMg', [])).toMatch(/wheat germ.*|oats/);
  for (const f of ['gluten', 'wheat']) expect(said('zincMg', [f])).not.toMatch(/wheat germ|oats|bread|pasta/);
  expect(said('vitaminCMg', ['kiwi'])).not.toMatch(/kiwi/);
});

describe('judging a supplement against food', () => {
  test('food below the reference with figures missing is unknown, not short', () => {
    const verdicts = judgeSupplement({ zincMg: 5, folateUg: 200 }, { zincMg: 12, folateUg: 300 }, guide, new Set(['zincMg', 'folateUg'] as const)).map((r) => r.verdict);
    expect(verdicts).toEqual(['covered', 'unknown']);
  });
  const guide = { reference: { zincMg: { amount: 10, kind: 'PRI' as const }, folateUg: { amount: 330, kind: 'PRI' as const }, iodineUg: { amount: 150, kind: 'AI' as const } }, limit: {} };
  test('covered, short with the gap, unknown, and nothing to compare with', () => {
    const rows = judgeSupplement({ zincMg: 5, folateUg: 200, iodineUg: 75, chromiumUg: 40 }, { zincMg: 12, folateUg: 300 }, guide);
    expect(rows.map((r) => [r.key, r.verdict, r.gap])).toEqual([['zincMg', 'covered', undefined], ['folateUg', 'short', 30], ['iodineUg', 'unknown', undefined], ['chromiumUg', 'no-reference', undefined]]);
  });
  test('without enough food logged nothing is judged', () => {
    expect(judgeSupplement({ zincMg: 5 }, null, guide)[0]!.verdict).toBe('unknown');
  });
});

describe('finding an HSN product', () => {
  test('every product has a name, a unit and at least one amount above zero', () => {
    for (const p of HSN_PRODUCTS) {
      expect(p.usual, p.name).toBeGreaterThan(0);
      const v = Object.values(p.amounts);
      expect(v.length, p.name).toBeGreaterThan(0);
      for (const n of v) expect(n, p.name).toBeGreaterThan(0);
    }
    expect(new Set(HSN_PRODUCTS.map((p) => p.name)).size).toBe(HSN_PRODUCTS.length);
  });
  test('by English or Spanish words', () => {
    expect(searchHsn('magnesium').length).toBeGreaterThan(0);
    expect(searchHsn('magnesium').every((p) => p.amounts.magnesiumMg !== undefined)).toBe(true);
    expect(searchHsn('vitamin d 4000')[0]?.name).toMatch(/D3.*4000/i);
    expect(searchHsn('creatina').length).toBeGreaterThan(0);
    expect(searchHsn('omega 3').every((p) => (p.amounts.epaDhaMg ?? 0) > 0)).toBe(true);
    expect(searchHsn('nothing like this')).toEqual([]);
  });
  test('from the name a barcode gives', () => {
    expect(searchHsn('Vitamina D3 4000UI HSN Essentials 120 softgels', { loose: true, limit: 5 })[0]?.name).toMatch(/D3.*4000/i);
  });
});
