import { describe, expect, test } from 'vitest';
import { parseEntry } from '@/domain/parseEntry';

describe('parseEntry', () => {
  test('parseEntry splits a multi-food sentence', () => {
    const { items } = parseEntry('two hot dogs and a cola');
    expect(items.map((i) => i.foodQuery)).toEqual(['hot dogs', 'cola']);
  });

  test('no quantity defaults to one', () => {
    expect(parseEntry('an apple').items[0]!.quantity).toEqual({ count: 1 });
    expect(parseEntry('pizza').items[0]!.quantity).toEqual({ count: 1, assumed: true });
  });

  // This layer does not judge whether a word names a food: without the dataset a nonsense word
  // is indistinguishable from a brand name or loanword. Task 7 resolves each phrase against the
  // dataset and routes misses to needsHelp, which is the authoritative path.
  test('a word that is not a known food is still an item, left for Task 7 to resolve', () => {
    const { items, unparseable } = parseEntry('asdf');
    expect(items.map((i) => [i.foodQuery, i.quantity])).toEqual([['asdf', { count: 1, assumed: true }]]);
    expect(unparseable).toEqual([]);
  });

  // Review Focus 1: empty text or text containing no words yields no items.
  // Whitespace-only is nothing to report; symbol-only text is reported once as unparseable.
  test.each([
    ['', []],
    ['   ', []],
    ['🍕🍕', ['🍕🍕']],
    ['...', ['...']],
    ['!?, ,', ['!?']],
  ])('input with no words yields no items: %s', (t, expected) => {
    const { items, unparseable } = parseEntry(t);
    expect(items).toEqual([]);
    expect(unparseable).toEqual(expected);
  });

  test('a 2,000-character string does not crash and is capped at 1,000 characters', () => {
    const { items } = parseEntry('x'.repeat(2000));
    expect(items).toHaveLength(1);
    expect(items[0]!.foodQuery).toHaveLength(1000);
  });

  test('compound dishes are not split on "and"; ordinary pairs still are', () => {
    expect(parseEntry('mac and cheese').items.map((i) => i.foodQuery)).toEqual(['mac and cheese']);
    expect(parseEntry('Fish And Chips').items.map((i) => i.foodQuery)).toEqual(['fish and chips']);
    expect(parseEntry('eggs and bacon').items.map((i) => i.foodQuery)).toEqual(['eggs', 'bacon']);
    const { items } = parseEntry('two hot dogs and a cola');
    expect(items.map((i) => [i.foodQuery, i.quantity])).toEqual([
      ['hot dogs', { count: 2 }],
      ['cola', { count: 1 }],
    ]);
  });

  test('a compound next to another food: only the compound stays whole', () => {
    const { items } = parseEntry('2 mac and cheese and a cola');
    expect(items.map((i) => [i.foodQuery, i.quantity])).toEqual([
      ['mac and cheese', { count: 2 }],
      ['cola', { count: 1 }],
    ]);
  });

  test('more compound dishes stay whole', () => {
    for (const d of ['half and half', 'peanut butter and jelly', 'bread and butter', 'cookies and cream', 'rice and beans']) {
      expect(parseEntry(d).items.map((i) => i.foodQuery)).toEqual([d]);
    }
  });

  test('a decimal comma is not a separator; a list comma still is', () => {
    expect(parseEntry('1,5 kg rice').items.map((i) => [i.foodQuery, i.quantity])).toEqual([['rice', { grams: 1500 }]]);
    expect(parseEntry('1.5 kg rice').items.map((i) => [i.foodQuery, i.quantity])).toEqual([['rice', { grams: 1500 }]]);
    expect(parseEntry('1,000 g rice').items.map((i) => [i.foodQuery, i.quantity])).toEqual([['rice', { grams: 1 }]]);
    expect(parseEntry('2 eggs,3 apples').items.map((i) => i.foodQuery)).toEqual(['eggs', 'apples']);
  });

  test('percent names a food and is not a quantity', () => {
    for (const [t, q] of [['2% milk', '2% milk'], ['1% milk', '1% milk'], ['0% yogurt', '0% yogurt'], ['100% orange juice', '100% orange juice']]) {
      expect(parseEntry(t!).items.map((i) => [i.foodQuery, i.quantity])).toEqual([[q, { count: 1, assumed: true }]]);
    }
  });

  test('commas, plus and newlines always split, even inside a compound', () => {
    expect(parseEntry('mac, cheese').items).toHaveLength(2);
    expect(parseEntry('salt + pepper').items).toHaveLength(2);
  });

  test('strips leading filler', () => {
    expect(parseEntry('I ate two eggs').items[0]).toMatchObject({ foodQuery: 'eggs', quantity: { count: 2 } });
    expect(parseEntry('I drank a cola').items[0]).toMatchObject({ foodQuery: 'cola' });
  });

  test('mixed entry with commas, and, quantities and units', () => {
    const { items, unparseable } = parseEntry('I had 2 eggs, 500 g penne and a cola');
    expect(unparseable).toEqual([]);
    expect(items.map((i) => [i.foodQuery, i.quantity])).toEqual([
      ['eggs', { count: 2 }],
      ['penne', { grams: 500 }],
      ['cola', { count: 1 }],
    ]);
  });

  test('splits on plus and newlines; keeps kitchen units', () => {
    const { items } = parseEntry('2 slices of white bread + 1 tbsp butter\n1/2 cup rice');
    expect(items.map((i) => [i.foodQuery, i.quantity])).toEqual([
      ['white bread', { count: 2, unitLabel: 'slice' }],
      ['butter', { count: 1, unitLabel: 'tbsp' }],
      ['rice', { count: 0.5, unitLabel: 'cup' }],
    ]);
  });

  test('half a banana', () => {
    expect(parseEntry('half a banana').items[0]).toMatchObject({ foodQuery: 'banana', quantity: { count: 0.5 } });
  });

  test('ambiguity pinned: "a cola and a half" yields the cola; "a half" has no food so is unparseable', () => {
    const { items, unparseable } = parseEntry('a cola and a half');
    expect(items.map((i) => i.foodQuery)).toEqual(['cola']);
    expect(unparseable).toEqual(['a half']);
  });

  test('quantity with no food is unparseable, not an item', () => {
    const { items, unparseable } = parseEntry('2 cups');
    expect(items).toEqual([]);
    expect(unparseable).toEqual(['2 cups']);
  });

  test('negative quantities are parsed faithfully for Task 7 to reject', () => {
    expect(parseEntry('-2 apples').items[0]!.quantity).toEqual({ count: -2 });
  });

  test('input is capped at 1000 characters', () => {
    const t = 'apple, '.repeat(300);
    expect(parseEntry(t).items.length).toBe(143);
  });
});
