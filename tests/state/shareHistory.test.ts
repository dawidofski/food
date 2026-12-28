import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { addEntry, deleteEntry, eraseEverything, putHealthDay, putProfile, reviseEntry, setDose } from '@/data/db';
import { localDayKey } from '@/domain/dayBoundary';
import { setDayComplete } from '@/state/completeDays';
import { localMoment, shareHistory } from '@/state/shareHistory';
import { sharedStats } from '@/state/shareStats';
import type { DiaryEntry } from '@/types/diary';
import type { ClassificationFlags } from '@/types/nutrients';
import { ownerProfile } from '../fixtures/profile';

/** The Android side (`History.kt`) in small: it keeps the rows and says which it has. */
type Kept = { id: string; date: string; at: number; sum: string; json: string };
let kept: Record<string, Map<string, Kept>>;
let sets: { kind: string; rows: Kept[]; gone: string[]; done: boolean }[];
let failAfter = Infinity;
const w = window as Window & { FoodDiaryAndroid?: unknown; fdNative?: (r: unknown) => void };

beforeEach(async () => {
  await eraseEverything();
  // Without the old weigh-ins, which would make the days begin with them.
  await putProfile({ ...ownerProfile, weightLog: [] });
  kept = { entries: new Map(), supplements: new Map(), days: new Map() };
  sets = [];
  failAfter = Infinity;
  w.FoodDiaryAndroid = {
    post: (m: string) => {
      const { id, what, data } = JSON.parse(m);
      const mine = kept[data.kind]!;
      let answer: unknown = null;
      if (what === 'history.have') answer = Object.fromEntries([...mine].map(([k, r]) => [k, r.sum]));
      else {
        if (sets.length >= failAfter) return queueMicrotask(() => w.fdNative!({ id, error: { name: 'Error', message: 'gone' } }));
        sets.push(data);
        for (const r of data.rows as Kept[]) mine.set(r.id, r);
        for (const g of data.gone as string[]) mine.delete(g);
      }
      queueMicrotask(() => w.fdNative!({ id, value: answer }));
    },
    dark: () => false, version: () => '1.7', updates: () => '', kept: () => '', keepAll: () => undefined, keep: () => undefined, forget: () => undefined,
  };
});
afterEach(() => { delete w.FoodDiaryAndroid; });

const NOW = new Date();
const ago = (days: number, h = 12) => { const d = new Date(NOW); d.setDate(d.getDate() - days); d.setHours(h, 0, 0, 0); return d; };
const flags: ClassificationFlags = { processedMeat: false, redMeat: false, sweetDrink: false, alcohol: false, novaGroup: 1, refinedGrain: false, vegetable: false, fruit: false, legume: false, oilyFish: false };
const eaten = (id: string, days: number, more: Partial<DiaryEntry> = {}): DiaryEntry => ({
  id, at: ago(days).toISOString(), rawText: id, resolution: 'local', items: [{ source: 'dataset', foodId: 'f1', grams: 100, classification: { ...flags, novaGroup: 3 } }],
  nutrients: { energyKcal: 300.004, caffeineMg: 95, fibreG: 2 }, coverage: { energyKcal: 'known', caffeineMg: 'known', fibreG: 'partial', proteinG: 'unknown' },
  classification: { ...flags, novaGroup: 3 }, warningsShown: [], userAction: 'added', state: 'active', ...more,
});
const rows = (kind: string) => [...kept[kind]!.values()].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.at - b.at)).map((r) => JSON.parse(r.json));
const row = (kind: string, id: string) => JSON.parse(kept[kind]!.get(id)!.json);

test('a moment is local time with its offset, and still the same moment', () => {
  for (const iso of ['2026-12-28T13:05:07.120Z', '2026-07-01T23:59:00.000Z']) {
    expect(localMoment(iso)).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}[+-]\d\d:\d\d$/);
    expect(Date.parse(localMoment(iso))).toBe(Date.parse(iso));
    expect(localMoment(iso).slice(0, 10)).toBe(localDayKey(iso));
  }
});

describe('the entries', () => {
  test('one from before times were asked has the moment it was logged, and no time eaten', async () => {
    await addEntry(eaten('oats', 0, { meal: 'breakfast' }));
    await shareHistory(NOW);
    expect(rows('entries')).toEqual([{
      v: 1, id: 'oats', date: localDayKey(NOW), loggedAt: localMoment(ago(0).toISOString()), timeUnknown: false, meal: 'breakfast', label: 'oats',
      nutrients: { energyKcal: 300, caffeineMg: 95, fibreG: 2 }, atLeast: ['fibreG'], flags: { alcohol: false, sweetDrink: false, nova: 3 }, state: 'live',
    }]);
  });
  test('one with a made-up time says so, and its made-up time is nowhere', async () => {
    await addEntry(eaten('soup', 3, { timeUnknown: true }));
    await addEntry(eaten('stew', 2, { timeUnknown: true, loggedAt: NOW.toISOString() }));
    await shareHistory(NOW);
    expect(row('entries', 'soup')).toMatchObject({ date: localDayKey(ago(3)), timeUnknown: true, meal: 'other' });
    expect(row('entries', 'soup')).not.toHaveProperty('loggedAt');
    expect(row('entries', 'soup')).not.toHaveProperty('eatenAt');
    expect(kept.entries!.get('soup')!.json).not.toContain('12:00:00');
    expect(row('entries', 'stew')).toMatchObject({ loggedAt: localMoment(NOW.toISOString()) });
  });
  test('the new facts are there when known', async () => {
    const at = ago(0).toISOString();
    await addEntry(eaten('beer', 0, { eatenAt: at, loggedAt: NOW.toISOString(), tags: ['snack', 'eating out'], tagsGuessed: ['snack'], waterMl: 330, alcoholG: 13, classification: { ...flags, alcohol: true, novaGroup: 1 }, items: [{ source: 'custom', foodId: 'c', grams: 330, classification: flags }] }));
    await shareHistory(NOW);
    const e = row('entries', 'beer');
    expect(e).toMatchObject({ eatenAt: localMoment(at), loggedAt: localMoment(NOW.toISOString()), tags: ['snack', 'eating out'], tagsGuessed: ['snack'], waterMl: 330, alcoholG: 13 });
    // 1 may only mean that nobody said, so it is not passed on as a class.
    expect(e.flags).toEqual({ alcohol: true, sweetDrink: false });
  });
  test('deleted and replaced ones stay, and say what became of them', async () => {
    await addEntry(eaten('apple', 1));
    await addEntry(eaten('toast', 1));
    await shareHistory(NOW);
    await deleteEntry('apple');
    const { id: _id, ...rest } = eaten('toast', 1, { rawText: 'two toasts' });
    const next = await reviseEntry('toast', rest);
    sets = [];
    await shareHistory(NOW);
    expect(row('entries', 'apple')).toMatchObject({ state: 'deleted', label: 'apple', date: localDayKey(ago(1)) });
    expect(row('entries', 'toast')).toMatchObject({ state: 'revised', replacedBy: next.id });
    expect(row('entries', next.id)).toMatchObject({ state: 'live', replaces: 'toast', label: 'two toasts' });
    // Only what changed goes across: the two old rows and the new one.
    expect(sets.filter((s) => s.kind === 'entries').flatMap((s) => s.rows.map((r) => r.id)).sort()).toEqual(['apple', 'toast', next.id].sort());
  });
  test('what was called off at a warning was never eaten', async () => {
    await addEntry(eaten('no', 0, { userAction: 'cancelled' }));
    await shareHistory(NOW);
    expect(rows('entries')).toEqual([]);
  });
  test('an unchanged diary sends nothing but that it is whole, and erasing names all that went', async () => {
    await addEntry(eaten('a', 1));
    await shareHistory(NOW);
    sets = [];
    await shareHistory(NOW);
    expect(sets.map((s) => [s.kind, s.rows.length, s.gone.length, s.done])).toEqual([['entries', 0, 0, true], ['supplements', 0, 0, true], ['days', 0, 0, true]]);
    await eraseEverything();
    await shareHistory(NOW);
    expect(kept.entries!.size + kept.days!.size).toBe(0);
  });
  test('many go in parts, and what was cut off goes the next time', async () => {
    for (let i = 0; i < 650; i++) await addEntry(eaten(`e${i}`, i % 20));
    failAfter = 1;
    await expect(shareHistory(NOW)).rejects.toThrow();
    expect(sets.map((s) => s.done)).toEqual([false]);
    failAfter = Infinity;
    sets = [];
    await shareHistory(NOW);
    expect(sets.filter((s) => s.kind === 'entries').map((s) => [s.rows.length, s.done])).toEqual([[300, false], [50, true]]);
    expect(kept.entries!.size).toBe(650);
  }, 20_000);
});

describe('the days', () => {
  test('are the same as in the summary, from the first one on, and an empty one is there', async () => {
    await addEntry(eaten('old', 40));
    await addEntry(eaten('new', 1));
    await putHealthDay({ date: localDayKey(ago(1)), steps: 8000 });
    await shareHistory(NOW);
    const days = rows('days');
    expect(days).toHaveLength(41);
    expect(days[1]).toMatchObject({ v: 1, date: localDayKey(ago(39)), food: { entries: 0 }, workouts: [], activities: [] });
    expect(days[1]).not.toHaveProperty('complete');
    const summary = JSON.parse(JSON.stringify(await sharedStats(NOW))) as { days: object[] };
    expect(days.slice(-30).map(({ v: _v, ...d }) => d)).toEqual(summary.days);
  });
  test('one called complete says so, also with nothing eaten, and the summary stays as it was', async () => {
    setDayComplete(localDayKey(ago(2)), true);
    await shareHistory(NOW);
    expect(rows('days')).toHaveLength(3);
    expect(rows('days')[0]).toMatchObject({ complete: true, food: { entries: 0 } });
    expect(JSON.stringify(await sharedStats(NOW))).not.toContain('complete');
    setDayComplete(localDayKey(ago(2)), false);
    await shareHistory(NOW);
    expect(JSON.stringify(rows('days'))).not.toContain('complete');
  });
  test('three years of them are worked out in reasonable time', async () => {
    await addEntry(eaten('first', 1095));
    for (let i = 0; i < 1000; i++) await addEntry(eaten(`y${i}`, i));
    const from = performance.now();
    await shareHistory(NOW);
    expect(rows('days')).toHaveLength(1096);
    console.info(`three years: ${Math.round(performance.now() - from)} ms`);
    expect(performance.now() - from).toBeLessThan(10_000);
  }, 40_000);
});

test('the supplements are there with what was in all that was taken', async () => {
  const zinc = { id: 's1', name: 'Zinc', unit: 'tablet' as const, amounts: { zincMg: 25 }, usual: 1, active: true, addedAt: NOW.toISOString() };
  await setDose(localDayKey(ago(1)), zinc, 2);
  await shareHistory(NOW);
  expect(rows('supplements')).toEqual([{ v: 1, id: `${localDayKey(ago(1))}|s1`, date: localDayKey(ago(1)), name: 'Zinc', units: 2, unit: 'tablet', amounts: { zincMg: 50 }, loggedAt: expect.stringMatching(/[+-]\d\d:\d\d$/) }]);
  await setDose(localDayKey(ago(1)), zinc, 0);
  await shareHistory(NOW);
  expect(rows('supplements')).toEqual([]);
});
