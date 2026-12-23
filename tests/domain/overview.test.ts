import { describe, expect, test } from 'vitest';
import { averageFood, averageHealth, bars, habits, mealRows, movement, periodKeys, topSources, weekendSplit, weightChange, wellLogged } from '@/domain/overview';
import { foodIntakeOn, needsFoods, usualFood } from '@/domain/foodIntake';
import { dayTotals } from '@/domain/totals';
import { sessionsOf } from '@/domain/workoutEnergy';
import type { DiaryEntry } from '@/types/diary';
import type { DatasetFood } from '@/types/food';
import type { Activity, Workout } from '@/types/health';
import type { ClassificationFlags, NutrientSet } from '@/types/nutrients';

const flags: ClassificationFlags = { processedMeat: false, redMeat: false, sweetDrink: false, alcohol: false, novaGroup: 1, refinedGrain: false, vegetable: false, fruit: false, legume: false, oilyFish: false };
let n = 0;
const entry = (day: string, nutrients: NutrientSet, over: Partial<DiaryEntry> = {}): DiaryEntry => ({
  id: `e${n++}`, at: new Date(`${day}T12:00:00`).toISOString(), rawText: 'food', resolution: 'local', items: [{ source: 'dataset', foodId: 'x', grams: 200, classification: flags }],
  nutrients, coverage: Object.fromEntries(Object.keys(nutrients).map((k) => [k, 'known'])), classification: flags, warningsShown: [], userAction: 'added', state: 'active', ...over,
});

describe('periods', () => {
  test('are finished days, and the ones before them', () => {
    const p = periodKeys(new Date('2026-12-23T09:00:00'), 7);
    expect([p.now[0], p.now[6], p.before[0], p.before[6]]).toEqual(['2026-12-16', '2026-12-22', '2026-12-09', '2026-12-15']);
  });
});

describe('averages', () => {
  const days = [dayTotals([entry('2026-12-20', { energyKcal: 2000, proteinG: 100 })], '2026-12-20'), dayTotals([entry('2026-12-21', { energyKcal: 1000 })], '2026-12-21'), dayTotals([], '2026-12-22')];
  test('an unknown day is not a zero', () => {
    expect(averageFood(days, 'proteinG')).toEqual({ mean: 100, days: 1, atLeast: false });
    expect(averageFood(days, 'fibreG')).toBeUndefined();
  });
  test('a day with little logged is not a day of eating little', () => {
    expect(days.map((d) => wellLogged(d, 2400))).toEqual([true, false, false]);
  });
  test('health figures only over the days that have them', () => {
    expect(averageHealth([{ date: '2026-12-20', steps: 4000 }, { date: '2026-12-21' }, { date: '2026-12-01', steps: 9 }], ['2026-12-20', '2026-12-21'], 'steps')).toEqual({ mean: 4000, days: 1, atLeast: false });
  });
});

test('ninety days are drawn by week, with gaps left as gaps', () => {
  const keys = periodKeys(new Date('2026-12-23T09:00:00'), 90).now;
  const b = bars(keys, (k) => (k >= '2026-12-21' ? { value: k === '2026-12-21' ? 10 : 20 } : undefined));
  expect(b).toHaveLength(13);
  expect(b[12]).toEqual({ from: '2026-12-16', to: '2026-12-22', value: 15, days: 2 });
  expect(b[11]!.value).toBeUndefined();
});

test('sources are added up by what was logged, whatever the amount', () => {
  const s = topSources([entry('2026-12-20', { proteinG: 40 }, { rawText: '200 g chicken breast' }), entry('2026-12-21', { proteinG: 30 }, { rawText: '150g Chicken breast' }), entry('2026-12-21', { proteinG: 30 }, { rawText: 'yogurt' }), entry('2026-12-21', {}, { rawText: 'mystery' })], 'proteinG');
  expect(s).toEqual([{ name: 'chicken breast', amount: 70, times: 2, share: 0.7 }, { name: 'yogurt', amount: 30, times: 1, share: 0.3 }]);
});

test('only a real amount is taken off the front of a name', () => {
  const name = (rawText: string) => topSources([entry('2026-12-20', { proteinG: 1 }, { rawText })], 'proteinG')[0]!.name;
  expect(['0% Greek yogurt', '7up', '2 boiled eggs', '200g lentils', '1,5 l de leche'].map(name)).toEqual(['0% Greek yogurt', '7up', 'boiled eggs', 'lentils', 'leche']);
});

test('a meal is averaged over the days it was logged', () => {
  const rows = mealRows([entry('2026-12-20', { energyKcal: 300 }, { meal: 'breakfast' }), entry('2026-12-21', { energyKcal: 500 }, { meal: 'breakfast' }), entry('2026-12-21', {}, { meal: 'dinner' })], ['2026-12-20', '2026-12-21', '2026-12-22']);
  expect(rows).toEqual([{ group: 'breakfast', days: 2, kcal: 400 }, { group: 'dinner', days: 1 }]);
});

test('weekends are compared only with two days of each', () => {
  const d = (k: string, kcal: number) => dayTotals([entry(k, { energyKcal: kcal })], k);
  expect(weekendSplit([d('2026-12-19', 3000), d('2026-12-20', 2600), d('2026-12-21', 2000), d('2026-12-22', 2200)])).toEqual({ weekend: 2800, weekday: 2100 });
  expect(weekendSplit([d('2026-12-19', 3000), d('2026-12-21', 2000), d('2026-12-22', 2200)])).toBeUndefined();
});

test('habits count days, and cancelled entries are not eaten', () => {
  const h = habits([entry('2026-12-20', {}, { classification: { ...flags, processedMeat: true, vegetable: true, novaGroup: 4 } }), entry('2026-12-21', {}), entry('2026-12-21', {}, { userAction: 'cancelled', classification: { ...flags, alcohol: true } })], ['2026-12-20', '2026-12-21']);
  expect(h).toMatchObject({ loggedDays: 2, vegetableDays: 1, vegetableUnknown: 1, processedMeatMeals: 1, ultraProcessedMeals: 1, alcohol: 0, meals: 2 });
});

describe('workouts and walks', () => {
  const w: Workout = { id: 'hevy:a', title: 'Push', startAt: '2026-12-20T17:00:00.000Z', endAt: '2026-12-20T18:00:00.000Z', exercises: [{ title: 'Bench', sets: [{ type: 'warmup', weightKg: 20, reps: 10 }, { type: 'normal', weightKg: 60, reps: 10 }] }] };
  const gym: Activity = { id: 'g', type: 70, startAt: '2026-12-20T17:05:00.000Z', endAt: '2026-12-20T18:00:00.000Z', kcal: 333 };
  const walk: Activity = { id: 'w', type: 79, startAt: '2026-12-20T09:00:00.000Z', endAt: '2026-12-20T09:30:00.000Z', distanceM: 2000, kcal: 100 };
  test('the watch’s figure comes before an estimate, and an estimate says so', () => {
    const one = (x: Workout, kg: number | undefined, a: Activity[]) => sessionsOf([x], a, kg).energy.get(x.id);
    expect(one(w, 80, [gym])).toEqual({ kcal: 333, from: 'recorded' });
    expect(one(w, 80, [walk])).toEqual({ kcal: 280, from: 'estimate' });
    expect(one(w, undefined, [])).toBeUndefined();
    expect(one({ ...w, endAt: '2026-12-21T17:00:00.000Z' }, 80, [])).toBeUndefined();
  });
  test('copies of one session from two apps count once, and the one that knows its energy is used', () => {
    const copy: Activity = { id: 'g2', type: 81, startAt: '2026-12-20T17:00:00.000Z', endAt: '2026-12-20T18:00:00.000Z' };
    const s = sessionsOf([w], [copy, gym], 80);
    expect(s.others).toEqual([]);
    expect(s.energy.get(w.id)).toEqual({ kcal: 333, from: 'recorded' });
    const again: Activity = { ...walk, id: 'w2', startAt: '2026-12-20T09:01:00.000Z', kcal: undefined as never };
    delete again.kcal;
    expect(sessionsOf([], [again, walk], 80).others.map((a) => a.id)).toEqual(['w']);
  });
  test('two workouts inside one recording share its energy', () => {
    const a = { ...w, id: 'a', endAt: '2026-12-20T17:30:00.000Z' };
    const b = { ...w, id: 'b', startAt: '2026-12-20T17:30:00.000Z' };
    const whole: Activity = { ...gym, startAt: w.startAt, kcal: 350 };
    expect([...sessionsOf([a, b], [whole], 80).energy.values()].map((e) => e.kcal)).toEqual([175, 175]);
  });
  test('a sum that lacks some of them says so', () => {
    expect(movement([w], [walk], ['2026-12-20'], undefined)).toMatchObject({ kcal: 100, partKnown: true });
  });
  test('one session recorded by both is counted once', () => {
    expect(movement([w], [gym, walk], ['2026-12-20'], 80)).toEqual({ workouts: 1, minutes: 60, volumeKg: 600, kcal: 433, estimated: false, partKnown: false, outings: 1, outingMinutes: 30, distanceM: 2000 });
  });
});

test('weight change needs two different days', () => {
  const keys = ['2026-12-16', '2026-12-22'];
  expect(weightChange([{ date: '2026-12-22', kg: 79 }, { date: '2026-12-16', kg: 80 }, { date: '2026-11-01', kg: 90 }], keys, '2026-12-23')).toEqual({ from: 80, to: 79, days: 6 });
  expect(weightChange([{ date: '2026-12-22', kg: 79 }], keys, '2026-12-23')).toBeUndefined();
});

describe('vitamins of entries logged before they were followed', () => {
  const food = (id: string) => (id === 'x' ? ({ per100g: { seleniumUg: 10 } } as unknown as DatasetFood) : undefined);
  test('are worked out from the foods, and the entry stays as it was', () => {
    const e = entry('2026-12-20', { energyKcal: 2000 });
    const copy = structuredClone(e);
    expect(needsFoods([e])).toBe(true);
    const d = foodIntakeOn([e], '2026-12-20', food);
    expect(d.amounts.seleniumUg).toBe(20);
    expect(d.atLeast.has('seleniumUg')).toBe(false);
    expect(d.amounts.copperMg).toBeUndefined();
    expect(d.atLeast.has('copperMg')).toBe(true);
    expect(e).toEqual(copy);
  });
  test('the usual day leaves out days hardly logged', () => {
    const u = usualFood([entry('2026-12-20', { energyKcal: 2000, zincMg: 10 }), entry('2026-12-21', { energyKcal: 200, zincMg: 1 })], ['2026-12-20', '2026-12-21'], 2400, () => undefined);
    expect(u.days).toBe(1);
    expect(u.amounts.zincMg).toBe(10);
  });
});
