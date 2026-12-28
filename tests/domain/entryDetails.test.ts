import { describe, expect, test } from 'vitest';
import { guessTags, loggedAtOf, momentOn, tagsFor, withEatenAt, withTag } from '@/domain/entryDetails';
import { mapOffPayload } from '@/domain/openFoodFacts';
import { joinCompleteDays, readCompleteDays } from '@/state/completeDays';

const at = '2026-12-20T19:30:00.000Z';

describe('when it was logged and eaten', () => {
  test('an older entry was logged at its time, unless that was made up', () => {
    expect(loggedAtOf({ at })).toBe(at);
    expect(loggedAtOf({ at, timeUnknown: true })).toBeUndefined();
    expect(loggedAtOf({ at, eatenAt: at })).toBeUndefined();
  });
  test('giving a time keeps when it was logged and ends the not knowing', () => {
    const then = momentOn('2026-12-20', '08:15');
    expect(withEatenAt({ at }, then)).toEqual({ at: then.toISOString(), eatenAt: then.toISOString(), loggedAt: at });
    expect(withEatenAt({ at, timeUnknown: true as const }, then)).toEqual({ at: then.toISOString(), eatenAt: then.toISOString() });
  });
});

describe('tags', () => {
  test('are guessed from the meal, the words, the sugar and a cooked batch', () => {
    expect(guessTags({ text: 'burger from Glovo', meal: 'dinner' })).toEqual(['delivery']);
    expect(guessTags({ text: 'menú del día', meal: 'lunch' })).toEqual(['eating out']);
    expect(guessTags({ text: 'cookie', meal: 'snack', nutrients: { energyKcal: 200, addedSugarsG: 15 } })).toEqual(['snack', 'sweet']);
    expect(guessTags({ text: 'bread', nutrients: { energyKcal: 500, addedSugarsG: 6 } })).toEqual([]);
    expect(guessTags({ text: 'chili', items: [{ source: 'batch' }] })).toEqual(['home cooked']);
    expect(guessTags({ text: 'a chocolate bar and barley' })).toEqual([]);
  });
  test('what the person tapped stands over the guess', () => {
    expect(tagsFor(['snack', 'sweet'], { snack: false, delivery: true })).toEqual({ tags: ['sweet', 'delivery'], tagsGuessed: ['sweet'] });
    expect(tagsFor([])).toEqual({ tags: [] });
    expect(withTag({ tags: ['sweet'], tagsGuessed: ['sweet'] }, 'sweet', false)).toEqual({ tags: [] });
    expect(withTag({}, 'delivery', true)).toEqual({ tags: ['delivery'] });
  });
});

test('the strength on a label gives grams of alcohol, and none given gives none', () => {
  const beer = (nutriments: object) => {
    const r = mapOffPayload({ status: 1, code: '8410000000001', product: { product_name: 'Beer', nutrition_data_per: '100g', categories_tags: ['en:beverages', 'en:alcoholic-beverages', 'en:beers'], nutriments } }, at);
    return r.kind === 'found' ? r.product : undefined;
  };
  expect(beer({ 'energy-kcal_100g': 43, alcohol_100g: 5 })).toMatchObject({ drink: true, alcoholGPer100: 3.95 });
  expect(beer({ 'energy-kcal_100g': 43 })).not.toHaveProperty('alcoholGPer100');
});

test('complete days survive nonsense and are joined with those of a backup', () => {
  expect([...readCompleteDays('{"a":1}'), ...readCompleteDays('nonsense'), ...readCompleteDays('["x", 3]')]).toEqual([]);
  expect(joinCompleteDays('["2026-12-02"]', '["2026-12-01","2026-12-02"]')).toBe('["2026-12-01","2026-12-02"]');
});
