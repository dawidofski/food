import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import {
  addEntry, allBatches, allCustomFoods, allEntriesIncludingTombstones, deleteEntry, eraseEverything, getProfile,
  allSavedMeals, getHealthDay, healthDaysBetween, lsKey, putBatch, putHealthDay, putCustomFood, putProfile,
  putSavedMeal, reviseEntry,
} from '@/data/db';
import { exportAll, importAll } from '@/data/exportImport';
import type { SavedMeal } from '@/domain/savedMeals';
import { setApiKey } from '@/state/aiSettings';
import type { Batch, CustomFood, DiaryEntry } from '@/types/diary';
import type { ClassificationFlags } from '@/types/nutrients';
import type { Profile } from '@/types/profile';
import { ownerProfile } from '../fixtures/profile';

const flags: ClassificationFlags = {
  processedMeat: false, redMeat: false, sweetDrink: false, alcohol: false, novaGroup: 1,
  refinedGrain: false, vegetable: false, fruit: false, legume: false, oilyFish: false,
};

const entry = (id: string, over: Partial<DiaryEntry> = {}): DiaryEntry => ({
  id,
  at: '2026-11-10T12:00:00.000Z',
  rawText: 'a meal',
  resolution: 'local',
  items: [{ source: 'dataset', foodId: 'f1', grams: 100, classification: flags }],
  nutrients: { energyKcal: 500, proteinG: 20 },
  coverage: { energyKcal: 'known', proteinG: 'known' },
  classification: flags,
  warningsShown: [],
  userAction: 'added',
  state: 'active',
  ...over,
});

const food: CustomFood = {
  id: 'cf1', name: 'My soup', nutrientsPer100g: { energyKcal: 50 }, classification: flags, allergens: ['celery'],
  referencePortion: { label: 'bowl', grams: 300 }, synonyms: [],
};
const batch: Batch = {
  id: 'b1', name: 'Chilli', ingredients: [{ text: 'beans', refs: [] }], portionCount: 4, portionsRemaining: 3,
  nutrientsPerPortion: { energyKcal: 400 }, coverage: { energyKcal: 'known' }, classification: flags,
  cookedAt: '2026-11-10T10:00:00.000Z',
};

/** Entries (one active, one tombstone, one superseded pair), a custom food, a batch, a profile and a setting. */
const savedMeal: SavedMeal = {
  id: 'sm1', name: 'my usual lunch', savedAt: '2026-11-12T12:00:00.000Z',
  refs: [{ source: 'dataset', foodId: 'f-1', grams: 150, classification: flags }],
};

async function seedEverything(): Promise<number> {
  await addEntry(entry('e1'));
  await addEntry(entry('e2'));
  await deleteEntry('e2');
  await addEntry(entry('e3'));
  await reviseEntry('e3', { ...entry('ignored'), rawText: 'a revised meal' });
  await putCustomFood(food);
  await putBatch(batch);
  await putProfile(ownerProfile);
  await putHealthDay({ date: '2026-11-10', sleepScore: 82, steps: 9100, energyBurnedKcal: 2450 });
  await putHealthDay({ date: '2026-11-11', steps: 0 }); // a real zero, not unknown
  await putSavedMeal(savedMeal);
  localStorage.setItem(lsKey('ai.enabled'), '1');
  return (await allEntriesIncludingTombstones()).length + 5; // entries + 1 custom food + 1 batch + 2 health days + 1 saved meal
}

const file = (text: string | Blob) => new File([text], 'diary.json');
const snapshot = async () => ({
  entries: await allEntriesIncludingTombstones(),
  foods: await allCustomFoods(),
  batches: await allBatches(),
  healthDays: await healthDaysBetween('0000-01-01', '9999-12-31'),
  savedMeals: await allSavedMeals(),
  profile: await getProfile(),
  ls: { ...localStorage },
});

beforeEach(async () => {
  await eraseEverything();
});
afterEach(() => vi.restoreAllMocks());

describe('export and import', () => {
  test('export then import into an empty store restores everything, tombstones and superseded rows included', async () => {
    const records = await seedEverything();
    const before = await snapshot();
    const blob = await exportAll();
    await eraseEverything();
    expect(await allEntriesIncludingTombstones()).toHaveLength(0);
    const r = await importAll(file(blob), 'replace');
    expect(r).toEqual({ added: records, skipped: 0 });
    const after = await snapshot();
    expect(after.entries).toHaveLength(4);
    expect(after.entries.map((e) => e.state).sort()).toEqual(['active', 'active', 'deleted', 'superseded']);
    expect(after.entries).toEqual(before.entries);
    expect(after.foods).toEqual(before.foods);
    expect(after.batches).toEqual(before.batches);
    expect(after.profile).toEqual(before.profile);
    expect(after.ls[lsKey('ai.enabled')]).toBe('1');
  });

  test('the export never contains the DeepSeek key', async () => {
    await seedEverything();
    setApiKey('test-key-abcd1234');
    const text = await (await exportAll()).text();
    expect(text).not.toContain('abcd1234');
  });

  test('merge import does not duplicate entries already present', async () => {
    const records = await seedEverything();
    const blob = await exportAll();
    const { added, skipped } = await importAll(file(blob), 'merge');
    expect(added).toBe(0);
    expect(skipped).toBe(records);
    expect(await allEntriesIncludingTombstones()).toHaveLength(4);
    expect(await allCustomFoods()).toHaveLength(1);
    expect(await allBatches()).toHaveLength(1);
  });

  test('merge adds only what is missing, keeps local rows as they are and keeps the local profile', async () => {
    await seedEverything();
    const blob = await exportAll();
    await deleteEntry('e1'); // local now differs from the file
    const other: Profile = { ...ownerProfile, heightCm: 180 };
    await putProfile(other);
    await addEntry(entry('only-local'));
    const parsed = JSON.parse(await blob.text());
    parsed.entries.push(entry('extra'));
    const r = await importAll(file(JSON.stringify(parsed)), 'merge');
    expect(r).toEqual({ added: 1, skipped: 9 });
    const entries = await allEntriesIncludingTombstones();
    expect(entries.map((e) => e.id)).toContain('extra');
    expect(entries.find((e) => e.id === 'e1')?.state).toBe('deleted'); // not resurrected by the file
    expect(entries.map((e) => e.id)).toContain('only-local');
    expect((await getProfile())?.heightCm).toBe(180);
  });

  test('replace makes the store match the file, dropping what the file does not have', async () => {
    await seedEverything();
    const blob = await exportAll();
    await addEntry(entry('only-local'));
    await importAll(file(blob), 'replace');
    expect((await allEntriesIncludingTombstones()).map((e) => e.id)).not.toContain('only-local');
  });

  test('a profile holding only flags round-trips', async () => {
    await putProfile({ weightLog: [], flaggedAllergens: ['peanuts'], conditions: [] });
    const blob = await exportAll();
    await eraseEverything();
    await importAll(file(blob), 'replace');
    expect(await getProfile()).toEqual({ weightLog: [], flaggedAllergens: ['peanuts'], conditions: [] });
  });

  test('export and import carry body fat and the goal', async () => {
    await putProfile({ ...ownerProfile, bodyFatPct: 23, goal: { kind: 'lose', rateKgPerWeek: 0.5 } });
    const blob = await exportAll();
    await eraseEverything();
    await importAll(file(blob), 'replace');
    const p = await getProfile();
    expect(p?.bodyFatPct).toBe(23);
    expect(p?.goal).toEqual({ kind: 'lose', rateKgPerWeek: 0.5 });
  });

  test('an import with no goal leaves it absent, not defaulted to hold', async () => {
    // Absent means unknown. A profile that never stated a goal has not chosen to hold steady.
    await putProfile(ownerProfile);
    const blob = await exportAll();
    await eraseEverything();
    await importAll(file(blob), 'replace');
    const p = await getProfile();
    expect(p).not.toBeNull();
    expect(p?.goal).toBeUndefined();
    expect('goal' in (p ?? {})).toBe(false);
    expect(p?.bodyFatPct).toBeUndefined();
    expect('bodyFatPct' in (p ?? {})).toBe(false);
  });

  test('a stated hold goal stays a hold, and a body fat of 0 is kept as a value, not read as absent', async () => {
    await putProfile({ ...ownerProfile, bodyFatPct: 0, goal: { kind: 'hold' } });
    const blob = await exportAll();
    await eraseEverything();
    await importAll(file(blob), 'replace');
    const p = await getProfile();
    expect(p?.goal).toEqual({ kind: 'hold' });
    expect(p?.bodyFatPct).toBe(0);
  });

  describe('malformed body-composition and goal values are refused, like every other profile field', () => {
    const importWith = async (extra: Record<string, unknown>) => {
      const g = JSON.parse(await (await exportAll()).text());
      g.profile = { ...ownerProfile, ...extra };
      const before = await snapshot();
      await expect(importAll(file(JSON.stringify(g)), 'replace')).rejects.toThrow(/profile/);
      expect(await snapshot()).toEqual(before);
    };
    beforeEach(async () => {
      await seedEverything();
    });

    test.each([
      ['a string', '23'],
      ['null', null],
    ])('body fat that is %s is refused', async (_n, v) => importWith({ bodyFatPct: v }));

    test.each([
      ['a kind outside the union', { kind: 'bulk' }],
      ['no kind', { rateKgPerWeek: 0.5 }],
      ['not an object', 'lose'],
      ['null', null],
      ['a list', []],
      ['a rate that is not a number', { kind: 'gain', rateKgPerWeek: 'fast' }],
      ['a null rate', { kind: 'gain', rateKgPerWeek: null }],
    ])('a goal with %s is refused', async (_n, v) => importWith({ goal: v }));

    test('a body fat that is not finite is refused (the file text carries 1e999)', async () => {
      const text = (await (await exportAll()).text()).replace('"weightLog"', '"bodyFatPct": 1e999, "weightLog"');
      await expect(importAll(file(text), 'replace')).rejects.toThrow(/profile body fat/);
    });
  });

  // Review Focus 4.
  test('corrected figures and the record of which keys were corrected both survive a round trip', async () => {
    await addEntry(entry('c1', {
      nutrients: { energyKcal: 612, proteinG: 31 },
      coverage: { energyKcal: 'known', proteinG: 'known' },
      correctedKeys: ['energyKcal', 'proteinG'],
    }));
    const blob = await exportAll();
    await eraseEverything();
    await importAll(file(blob), 'replace');
    const back = (await allEntriesIncludingTombstones()).find((e) => e.id === 'c1');
    expect(back?.nutrients).toEqual({ energyKcal: 612, proteinG: 31 });
    expect(back?.coverage).toEqual({ energyKcal: 'known', proteinG: 'known' });
    expect(back?.correctedKeys).toEqual(['energyKcal', 'proteinG']);
  });

  test.each([
    ['a string', 'energyKcal'],
    ['null', null],
    ['an object', { energyKcal: true }],
    ['a list holding a non-text item', ['energyKcal', 5]],
    ['a list holding null', [null]],
  ])('a correctedKeys that is %s rejects the file, leaving the store unchanged', async (_n, bad) => {
    await seedEverything();
    for (const mode of ['replace', 'merge'] as const) {
      const g = JSON.parse(await (await exportAll()).text());
      g.entries.push({ ...entry('bad'), correctedKeys: bad });
      const before = await snapshot();
      await expect(importAll(file(JSON.stringify(g)), mode)).rejects.toThrow(/corrected/);
      expect(await snapshot()).toEqual(before);
    }
  });

  test('an unknown string key in correctedKeys is accepted and kept: a backup from a newer version still imports', async () => {
    await seedEverything();
    for (const mode of ['replace', 'merge'] as const) {
      const g = JSON.parse(await (await exportAll()).text());
      g.entries.push({ ...entry(`future-${mode}`), correctedKeys: ['energyKcal', 'caloriez'] });
      await importAll(file(JSON.stringify(g)), mode);
      const back = (await allEntriesIncludingTombstones()).find((e) => e.id === `future-${mode}`);
      expect(back?.correctedKeys).toEqual(['energyKcal', 'caloriez']);
    }
  });

  test('an entry with no correctedKeys imports with the field absent, not an empty array', async () => {
    await addEntry(entry('plain'));
    const blob = await exportAll();
    await eraseEverything();
    await importAll(file(blob), 'replace');
    const back = (await allEntriesIncludingTombstones()).find((e) => e.id === 'plain');
    expect(back).toBeDefined();
    expect(back?.correctedKeys).toBeUndefined();
    expect('correctedKeys' in (back ?? {})).toBe(false);
  });

  test('carries a meal slot through a backup round trip', async () => {
    await addEntry(entry('m1', { meal: 'dinner' }));
    const blob = await exportAll();
    await eraseEverything();
    await importAll(file(blob), 'replace');
    const back = (await allEntriesIncludingTombstones()).find((e) => e.id === 'm1');
    expect(back?.meal).toBe('dinner');
  });

  test('leaves an entry with no meal slot without one', async () => {
    // 12:00 is lunchtime: a timestamp-based guess would have filled this in.
    await addEntry(entry('nomeal', { at: '2026-11-10T12:00:00.000Z' }));
    const blob = await exportAll();
    await eraseEverything();
    await importAll(file(blob), 'replace');
    const back = (await allEntriesIncludingTombstones()).find((e) => e.id === 'nomeal');
    expect(back).toBeDefined();
    expect(back?.meal).toBeUndefined();
    expect('meal' in (back ?? {})).toBe(false);
  });

  test('refuses a file whose entry names a slot this build does not have', async () => {
    await seedEverything();
    for (const mode of ['replace', 'merge'] as const) {
      const g = JSON.parse(await (await exportAll()).text());
      g.entries.push({ ...entry('brunch-entry'), meal: 'brunch' });
      const before = await snapshot();
      await expect(importAll(file(JSON.stringify(g)), mode)).rejects.toThrow(/meal/);
      expect(await snapshot()).toEqual(before);
    }
  });

  test('replace with a file that has no profile removes the local one', async () => {
    await putProfile(ownerProfile);
    const parsed = JSON.parse(await (await exportAll()).text());
    parsed.profile = null;
    await importAll(file(JSON.stringify(parsed)), 'replace');
    expect(await getProfile()).toBeNull();
  });
});

describe('daily health data in a backup', () => {
  test('health days round-trip through export and import, a real zero staying a zero and an absent figure staying absent', async () => {
    await seedEverything();
    const blob = await exportAll();
    await eraseEverything();
    await importAll(file(blob), 'replace');
    expect(await getHealthDay('2026-11-10')).toEqual({ date: '2026-11-10', sleepScore: 82, steps: 9100, energyBurnedKcal: 2450 });
    const second = await getHealthDay('2026-11-11');
    expect(second).toEqual({ date: '2026-11-11', steps: 0 });
    expect(second).not.toHaveProperty('sleepScore');
  });

  test('replace mode clears health days that are not in the file, and merge keeps the local figures over the file\'s', async () => {
    await seedEverything();
    const blob = await exportAll();
    await putHealthDay({ date: '2026-11-12', steps: 500 }); // only local
    await putHealthDay({ date: '2026-11-10', steps: 1 }); // differs from the file
    const merged = await importAll(file(blob), 'merge');
    expect(merged).toEqual({ added: 1, skipped: 8 }); // both file days exist here; one lacked the file's sleep score
    expect((await getHealthDay('2026-11-10'))?.steps).toBe(1);
    expect(await getHealthDay('2026-11-12')).toBeDefined();
    await importAll(file(blob), 'replace');
    expect(await getHealthDay('2026-11-12')).toBeUndefined();
    expect((await getHealthDay('2026-11-10'))?.steps).toBe(9100);
  });

  // Characterisation test: eraseEverything already cleared healthDays (Task 1). This pins it.
  test('erasing everything removes health days', async () => {
    await seedEverything();
    await eraseEverything();
    expect(await healthDaysBetween('0000-01-01', '9999-12-31')).toEqual([]);
  });

  test('a backup written before this feature imports with no health days and no error', async () => {
    await seedEverything();
    const g = JSON.parse(await (await exportAll()).text());
    delete g.healthDays;
    await putHealthDay({ date: '2026-11-12', steps: 500 });
    const r = await importAll(file(JSON.stringify(g)), 'replace');
    expect(r).toEqual({ added: 7, skipped: 0 });
    expect(await healthDaysBetween('0000-01-01', '9999-12-31')).toEqual([]);
    expect((await allEntriesIncludingTombstones()).length).toBe(4);
  });

  test('an unknown top-level field is still accepted, so a backup from a later version imports', async () => {
    await seedEverything();
    const g = JSON.parse(await (await exportAll()).text());
    g.somethingNewer = { x: 1 };
    await expect(importAll(file(JSON.stringify(g)), 'replace')).resolves.toBeDefined();
  });

  test.each([
    ['an explicit null figure names the record and the field', { date: '2026-11-13', steps: null }, /health day 3 \(2026-11-13\) steps is empty \(null\)/],
    ['a misspelt figure names the key instead of clearing the day', { date: '2026-11-13', step: 4000 }, /health day 3 \(2026-11-13\) has "step"/],
    ['a negative figure', { date: '2026-11-13', steps: -1 }, /steps must not be negative/],
    ['a sleep score above 100', { date: '2026-11-13', sleepScore: 101 }, /sleepScore must be between 0 and 100/],
    ['a figure that is text', { date: '2026-11-13', steps: '4000' }, /steps must be a finite number/],
    ['a date that is not a real day', { date: '2026-02-30', steps: 1 }, /health day 3 \(2026-02-30\) date must be a real date/],
    ['the same day twice', { date: '2026-11-10', steps: 1 }, /more than once/],
  ])('%s', async (_n, bad, message) => {
    await seedEverything();
    const g = JSON.parse(await (await exportAll()).text());
    g.healthDays.push(bad);
    const before = await snapshot();
    await expect(importAll(file(JSON.stringify(g)), 'replace')).rejects.toThrow(message);
    expect(await snapshot()).toEqual(before);
  });

  // Dropping a figure loses information and is forbidden; dropping a record that holds none loses nothing.
  test('a health day with a date and no figures imports, is not written and is not counted', async () => {
    await seedEverything();
    const g = JSON.parse(await (await exportAll()).text());
    g.healthDays.push({ date: '2026-11-13' });
    const r = await importAll(file(JSON.stringify(g)), 'replace');
    expect(r).toEqual({ added: 9, skipped: 0 });
    expect(await getHealthDay('2026-11-13')).toBeUndefined();
    expect((await healthDaysBetween('0000-01-01', '9999-12-31')).map((h) => h.date)).toEqual(['2026-11-10', '2026-11-11']);
  });

  test('healthDays that is not a list rejects the file', async () => {
    await seedEverything();
    const g = JSON.parse(await (await exportAll()).text());
    g.healthDays = { '2026-11-10': { steps: 1 } };
    const before = await snapshot();
    await expect(importAll(file(JSON.stringify(g)), 'merge')).rejects.toThrow(/health days must be a list/);
    expect(await snapshot()).toEqual(before);
  });
});

describe('a malformed import changes nothing', () => {
  const good = async () => JSON.parse(await (await exportAll()).text());
  const cases: [string, (g: any) => unknown][] = [
    ['not JSON at all', () => '{oops'],
    ['JSON but not an export', () => ({ hello: 'world' })],
    ['an array', () => []],
    ['a newer format version', (g) => ({ ...g, version: 999 })],
    ['entries is not a list', (g) => ({ ...g, entries: {} })],
    ['one entry with a non-numeric nutrient', (g) => ({ ...g, entries: [...g.entries, entry('bad', { nutrients: { energyKcal: 'lots' as unknown as number } })] })],
    ['one entry with an unknown state', (g) => ({ ...g, entries: [...g.entries, entry('bad', { state: 'zombie' as never })] })],
    ['one entry with an unparseable time', (g) => ({ ...g, entries: [...g.entries, entry('bad', { at: 'yesterday-ish' })] })],
    ['an entry with no id', (g) => ({ ...g, entries: [...g.entries, { ...entry('x'), id: undefined }] })],
    ['duplicate ids inside the file', (g) => ({ ...g, entries: [...g.entries, g.entries[0]] })],
    ['a custom food with a null portion weight', (g) => ({ ...g, customFoods: [{ ...food, id: 'cf2', referencePortion: { label: 'x', grams: null } }] })],
    ['a batch with no ingredients list', (g) => ({ ...g, batches: [{ ...batch, id: 'b2', ingredients: undefined }] })],
    ['a profile with an invalid sex', (g) => ({ ...g, profile: { ...ownerProfile, sex: 'robot' } })],
    ['a profile with an impossible birth date', (g) => ({ ...g, profile: { ...ownerProfile, dob: '2026-13-45' } })],
    ['a settings value that is not text', (g) => ({ ...g, settings: { [lsKey('x')]: 5 } })],
    ['a health day with a null step count', (g) => ({ ...g, healthDays: [...g.healthDays, { date: '2026-11-13', steps: null }] })],
    ['a health day with a misspelt key', (g) => ({ ...g, healthDays: [...g.healthDays, { date: '2026-11-13', step: 4000 }] })],
    ['a settings key outside the app prefix', (g) => ({ ...g, settings: { 'other.key': '1' } })],
    // Stricter than an entry's: a saved meal is an instruction to log something again, so a weight or a name
    // the app would refuse from the person must not get in through a file either.
    ['a saved meal with a blank name', (g) => ({ ...g, savedMeals: [{ ...savedMeal, id: 'sm2', name: '   ' }] })],
    ['a saved meal with no foods', (g) => ({ ...g, savedMeals: [{ ...savedMeal, id: 'sm2', refs: [] }] })],
    ['a saved meal with a negative weight', (g) => ({ ...g, savedMeals: [{ ...savedMeal, id: 'sm2', refs: [{ ...savedMeal.refs[0], grams: -500 }] }] })],
    ['a saved meal with a weight of zero', (g) => ({ ...g, savedMeals: [{ ...savedMeal, id: 'sm2', refs: [{ ...savedMeal.refs[0], grams: 0 }] }] })],
    ['a saved meal with an absurd weight', (g) => ({ ...g, savedMeals: [{ ...savedMeal, id: 'sm2', refs: [{ ...savedMeal.refs[0], grams: 1e300 }] }] })],
  ];
  const textOf = (m: unknown) => (typeof m === 'string' ? m : JSON.stringify(m));

  test.each(cases)('%s, in replace mode', async (_name, mutate) => {
    await seedEverything();
    const g = await good();
    const before = await snapshot();
    await expect(importAll(file(textOf(mutate(g))), 'replace')).rejects.toThrow();
    expect(await snapshot()).toEqual(before);
  });

  test.each(cases)('%s, in merge mode', async (_name, mutate) => {
    await seedEverything();
    const g = await good();
    const before = await snapshot();
    await expect(importAll(file(textOf(mutate(g))), 'merge')).rejects.toThrow();
    expect(await snapshot()).toEqual(before);
  });

  test('a storage failure part-way through leaves both stores as they were', async () => {
    await seedEverything();
    const blob = await exportAll();
    await addEntry(entry('only-local'));
    const before = await snapshot();
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('quota');
    });
    await expect(importAll(file(blob), 'replace')).rejects.toThrow();
    vi.restoreAllMocks();
    expect(await snapshot()).toEqual(before);
  });
});
