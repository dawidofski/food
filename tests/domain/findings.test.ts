// @vitest-environment node
import { describe, expect, test } from 'vitest';
import { dayTable, weekTable } from '@/domain/dayTable';
import { findLinks, lagsOf, THINGS } from '@/domain/findings';
import { chanceOfT, correctForMany, helpsPredict, independentDays, link, ranks } from '@/domain/stats';
import type { DiaryEntry } from '@/types/diary';
import type { SupplementDose } from '@/types/supplement';
import { chance, madeUpDays } from '../fixtures/madeUpDays';

describe('the arithmetic', () => {
  test('ranks share ties, and the chance of a t matches the printed tables', () => {
    expect(ranks([10, 30, 20, 20])).toEqual([1, 4, 2.5, 2.5]);
    // Two-sided 5% points of Student's t.
    expect(chanceOfT(2.228, 10)).toBeCloseTo(0.05, 3);
    expect(chanceOfT(2.042, 30)).toBeCloseTo(0.05, 3);
    expect(chanceOfT(0, 10)).toBeCloseTo(1, 6);
  });
  test('Benjamini and Hochberg’s own steps', () => {
    const q = correctForMany([0.01, 0.04, 0.03, 0.5]);
    [0.04, 0.0533, 0.0533, 0.5].forEach((v, i) => expect(q[i]).toBeCloseTo(v, 3));
  });
  test('days that run in streaks count for fewer days', () => {
    const { bell } = chance(3);
    const streak = (): number[] => { let v = 0; return Array.from({ length: 100 }, () => (v = 0.9 * v + bell())); };
    const day = Array.from({ length: 100 }, (_, i) => i);
    expect(independentDays(streak(), streak(), day)).toBeLessThan(50);
    const loose = (): number[] => day.map(bell);
    expect(independentDays(loose(), loose(), day)).toBeGreaterThan(70);
  });
  test('a slow drift both things share is not a link, and a cause helps to guess unseen days', () => {
    const { bell } = chance(5);
    const day = Array.from({ length: 80 }, (_, i) => i);
    const a = day.map((d) => d + 5 * bell());
    const b = day.map((d) => d + 5 * bell());
    expect(link(a, b, day, [day]).p).toBeGreaterThan(0.05);
    expect(link(a, b, day, []).p).toBeLessThan(0.05);
    const x = day.map(bell);
    expect(helpsPredict(x, x.map((v) => v + 0.5 * bell()), [day])).toBeGreaterThan(0.5);
    expect(helpsPredict(x, day.map(bell), [day])).toBeLessThan(0.05);
  });
});

describe('on made-up diaries', () => {
  const RUNS = 25;
  test('where nothing is linked, few show a link that holds up', () => {
    let wrong = 0;
    for (let s = 0; s < RUNS; s++) {
      const f = findLinks(madeUpDays(500 + s, 45));
      if (f.found.some((x) => x.verdict === 'holds' && x.x.group !== x.y.group && x.x.group !== 'weekend')) wrong++;
    }
    expect(wrong / RUNS).toBeLessThanOrEqual(0.25);
  });
  test('where short nights do lead to eating more, it is found, and the right way round', () => {
    let hit = 0;
    for (let s = 0; s < RUNS; s++) {
      const f = findLinks(madeUpDays(900 + s, 60, 0.8)).found.find((x) => x.id === 'sleepMinutes>energyKcal>0')!;
      if (f.verdict === 'holds') { hit++; expect(f.low.mean).toBeGreaterThan(f.high.mean); }
    }
    expect(hit / RUNS).toBeGreaterThanOrEqual(0.8);
  });
  test('the energy score is only ever what follows, so a short night is named and not hidden behind it', () => {
    const energy = THINGS.find((t) => t.id === 'energyScore')!;
    expect(THINGS.flatMap((y) => lagsOf(energy, y))).toEqual([]);
    expect(lagsOf(THINGS.find((t) => t.id === 'alcohol')!, energy)).toEqual([1]);
  });
  test('under three weeks nothing is judged, and it says how many days there are', () => {
    const f = findLinks(madeUpDays(1, 20));
    expect(f.found).toEqual([]);
    expect(f.waiting.find((w) => w.x.id === 'sleepMinutes' && w.y.id === 'energyKcal')).toMatchObject({ need: 21 });
  });
  test('two things that always come together do not both disappear behind each other', () => {
    const { bell } = chance(8);
    let before = 0;
    const rows = madeUpDays(8, 90).map((r) => { const last = before; before = bell() > 0 ? 1 : 0; return { ...r, v: { ...r.v, a: before, b: before, sleepMinutes: 400 + 60 * last + 20 * bell() } }; });
    const f = findLinks(rows, [], [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }]).found.filter((x) => x.y.id === 'sleepMinutes' && x.x.group === 'supplement');
    expect(f.map((x) => x.verdict)).toEqual(['holds', 'holds']);
    expect(f.filter((x) => x.mayBe)).toHaveLength(1);
  });
  test('nothing is compared with what it is made of, nor with something before it', () => {
    const f = findLinks(madeUpDays(2, 60)).found;
    expect(f.some((x) => x.lag === 0 && x.x.id === 'fatG')).toBe(false);
    expect(f.some((x) => x.lag === 0 && x.x.group === 'food' && x.y.group === 'night')).toBe(false);
  });
});

describe('the table of days', () => {
  const entry = (id: string, at: string, kcal: number, more: Partial<DiaryEntry> = {}): DiaryEntry => ({
    id, at, rawText: id, items: [], nutrients: { energyKcal: kcal, caffeineMg: 50 }, coverage: { energyKcal: 'known', caffeineMg: 'known' },
    classification: { processedMeat: false, redMeat: false, sweetDrink: false, alcohol: false, novaGroup: 1, refinedGrain: false, vegetable: false, fruit: false, legume: false, oilyFish: false },
    userAction: 'added', state: 'active', ...more,
  } as unknown as DiaryEntry);
  const base = { health: [], workouts: [], activities: [], doses: [], checkIns: {}, maintenanceKcal: 2000 };

  test('a day logged by half says nothing about eating, and a made-up time says nothing about when', () => {
    const [half, full, backdated] = dayTable({
      ...base, keys: ['2026-12-01', '2026-12-02', '2026-12-03'],
      entries: [
        entry('a', '2026-12-01T09:00:00', 400),
        entry('b', '2026-12-02T09:00:00', 900), entry('c', '2026-12-02T21:30:00', 1100),
        entry('d', '2026-12-03T14:00:00', 1900, { timeUnknown: true }),
      ],
    });
    expect(half!.v).toEqual({});
    expect(full!.v).toMatchObject({ energyKcal: 2000, lastMeal: 21.5, lateCaffeine: 50 });
    expect(backdated!.v.energyKcal).toBe(1900);
    expect(backdated!.v.lastMeal).toBeUndefined();
    expect(backdated!.v.lateCaffeine).toBeUndefined();
  });
  test('steps of a day read before it ended are left out, and days before the first tick of a supplement are unknown', () => {
    const rows = dayTable({
      ...base, entries: [], keys: ['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04'], cutDay: '2026-12-02',
      health: [{ date: '2026-12-01', steps: 5000 }, { date: '2026-12-02', steps: 100 }],
      doses: [...['2026-12-02', '2026-12-04'].map((date) => ({ id: date, date, supplementId: 'm', name: 'M', unit: 'tablet', units: 1, amounts: {} }) as SupplementDose)],
    });
    expect(rows.map((r) => r.v.steps)).toEqual([5000, undefined, undefined, undefined]);
    expect(rows.map((r) => r.v['supplement:m'])).toEqual([undefined, 1, 0, 1]);
  });
  test('food after midnight belongs to the evening before, and a meal nobody knows the energy of leaves the last one unknown', () => {
    const keys = ['2026-12-01', '2026-12-02'];
    const late = (more: Partial<DiaryEntry> = {}) => dayTable({ ...base, keys, entries: [entry('a', '2026-12-01T14:00:00', 1500), entry('b', '2026-12-02T00:30:00', 900, more)] })[0]!.v;
    expect(late().lastMeal).toBe(24.5);
    expect(late().lateCaffeine).toBe(100);
    expect(late({ nutrients: {} }).lastMeal).toBeUndefined();
  });
  test('a day without training is a rest day only between the first one and the last time it was looked for', () => {
    const keys = ['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05'];
    const workouts = [{ id: 'w', title: 'Push', startAt: '2026-12-02T17:00:00Z', exercises: [] }];
    const run = (type: number) => ({ id: 'r', type, startAt: '2026-12-03T09:00:00Z', endAt: '2026-12-03T10:00:00Z' });
    const trained = (more: object) => dayTable({ ...base, entries: [], keys, workouts, ...more }).map((r) => r.v.trained);
    expect(trained({ trainingRead: '2026-12-05' })).toEqual([undefined, 1, 0, 0, undefined]);
    expect(trained({})).toEqual([undefined, 1, undefined, undefined, undefined]);
    // A run counts, a walk does not.
    expect(trained({ trainingRead: '2026-12-05', activities: [run(56)] })).toEqual([undefined, 1, 1, 0, undefined]);
    expect(trained({ trainingRead: '2026-12-05', activities: [run(79)] })).toEqual([undefined, 1, 0, 0, undefined]);
  });
  test('a week’s weight change is measured between weigh-ins about a week apart', () => {
    const keys = Array.from({ length: 28 }, (_, i) => `2026-12-${String(i + 1).padStart(2, '0')}`);
    const rows = dayTable({ ...base, entries: [], keys, health: keys.map((date) => ({ date, steps: 7000 })) });
    const at = (...w: [number, number][]) => weekTable(rows, w.map(([d, kg]) => ({ date: keys[d - 1]!, kg })));
    expect(at([1, 80], [8, 79.5]).map((w) => w.v)).toEqual([{ weightChange: -0.5, steps: 7000 }]);
    // Weighed every day, it is stretches of six days. After a gap of over ten it starts again.
    expect(at(...Array.from({ length: 13 }, (_, i): [number, number] => [i + 1, 80])).length).toBe(2);
    expect(at([1, 80], [20, 78], [27, 77])).toHaveLength(1);
    expect(at([1, 80])).toEqual([]);
  });
});
