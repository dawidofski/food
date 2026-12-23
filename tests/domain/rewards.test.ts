// @vitest-environment node
import { describe, expect, test } from 'vitest';
import type { DayRow } from '@/domain/dayTable';
import { beforeOf, progressOf, resultOf, RULES, watchable, type Experiment } from '@/domain/experiments';
import { addDays, badges, bestStreak, levelOf, levelStart, mondayOf, pickChallenge, pointsOf, weekStreak, type RewardDay } from '@/domain/rewards';
import { scoreDay } from '@/domain/score';
import { computeTargets } from '@/domain/targets';
import type { DayTotals } from '@/domain/totals';
import { chance } from '../fixtures/madeUpDays';

const t = computeTargets(null, new Date('2026-12-23T12:00:00'));
const day = (n: Partial<DayTotals['nutrients']>, more: Partial<DayTotals> = {}): DayTotals => ({
  entryCount: 3, nutrients: n, coverage: Object.fromEntries(Object.keys(n).map((k) => [k, 'known'])), energyCoveredShare: {}, vegCupEq: 3, vegCoverage: 'known', hasVegetableFlag: true, nova4EntryCount: 0, ...more,
} as unknown as DayTotals);
const perfect = { energyKcal: t.energyKcal, proteinG: t.proteinG, fibreG: t.fibreG, sodiumMg: t.sodiumMg * 0.8, satFatG: t.satFatG * 0.8, addedSugarsG: t.addedSugarsG * 0.5 };

describe('the score', () => {
  test('a day on every target is 100, and one far under its energy is not rewarded for it', () => {
    expect(scoreDay(day(perfect), [], t)!.score).toBe(100);
    const share = (f: number): number => scoreDay(day(Object.fromEntries(Object.entries(perfect).map(([k, v]) => [k, v * f])), { vegCupEq: 3 * f }), [], t)!.score;
    expect(share(0.5)).toBeLessThan(55);
    expect(share(0.25)).toBeLessThan(share(0.5));
    expect(share(0.9)).toBeLessThan(100);
  });
  test('the same day in smaller helpings does not win, over its limits or under them', () => {
    for (const k of [1, 1.3, 2]) {
      const at = (f: number): number => scoreDay(day({ energyKcal: t.energyKcal * f, proteinG: t.proteinG * k * f, fibreG: t.fibreG * k * f, sodiumMg: t.sodiumMg * k * f, satFatG: t.satFatG * k * f, addedSugarsG: t.addedSugarsG * k * f }, { vegCupEq: 3 * k * f }), [], t)!.score;
      const steps = [0.8, 0.7, 0.6, 0.5, 0.3].map(at);
      expect(Math.max(...steps)).toBeLessThan(at(1));
      expect(steps).toEqual([...steps].sort((a, b) => b - a));
      expect(at(0.6)).toBeLessThan(70);
    }
  });
  test('energy known only in part says nothing until it reaches the day', () => {
    const gap = day({ ...perfect, energyKcal: t.energyKcal * 0.5 });
    gap.coverage.energyKcal = 'partial';
    expect(scoreDay(gap, [], t)).toBeUndefined();
  });
  test('nothing eaten has no score, and neither has a day too little is known about', () => {
    expect(scoreDay(day({}, { entryCount: 0 }), [], t)).toBeUndefined();
    expect(scoreDay(day({ energyKcal: 2000 }, { vegCoverage: 'unknown' }), [], t)).toBeUndefined();
  });
  test('an unknown part is left out; a limit passed even without the unknown foods is passed', () => {
    const gap = day({ ...perfect, sodiumMg: t.sodiumMg * 1.5 });
    gap.coverage.sodiumMg = 'partial';
    gap.coverage.satFatG = 'partial';
    const s = scoreDay(gap, [], t)!;
    expect(s.parts.find((p) => p.id === 'sodiumMg')!.share).toBe(0);
    expect(s.parts.find((p) => p.id === 'satFatG')!.share).toBeUndefined();
    expect(s.met).not.toContain('satFatG');
  });
});

const rd = (key: string, score = 80, more: Partial<RewardDay> = {}): RewardDay => ({ key, logged: true, full: true, over: true, score, met: ['proteinG'], known: ['proteinG', 'fibreG', 'produce', 'sodiumMg', 'satFatG', 'addedSugarsG'], oilyFish: false, ...more });
/** Days from a Monday. */
const run = (from: string, n: number, f: (i: number) => RewardDay = (i) => rd(addDays(from, i))): RewardDay[] => Array.from({ length: n }, (_, i) => f(i));

describe('points, weeks and badges', () => {
  test('a bad day logged is worth more than no day', () => {
    expect(pointsOf(rd('2026-12-01', 5))).toBe(35);
    expect(pointsOf({ logged: true, full: false, score: 50 })).toBe(10);
    expect(pointsOf({ logged: false, full: false })).toBe(0);
  });
  test('levels start where they say', () => {
    expect([1, 2, 3, 4].map(levelStart)).toEqual([0, 200, 500, 900]);
    expect(levelOf(199)).toEqual({ level: 1, into: 199, size: 200 });
    expect(levelOf(500)).toEqual({ level: 3, into: 0, size: 400 });
  });
  test('two bad days do not break a week, three do, and the week still going never breaks the row', () => {
    expect(mondayOf('2026-12-27')).toBe('2026-12-21');
    const weeks = [...run('2026-12-07', 7, (i) => rd(addDays('2026-12-07', i), i < 2 ? 10 : 80)), ...run('2026-12-14', 7)];
    expect(weekStreak([...weeks, rd('2026-12-21')], '2026-12-22')).toEqual({ weeks: 2, now: 1, kept: false });
    expect(weekStreak([...weeks, ...run('2026-12-21', 5)], '2026-12-25')).toEqual({ weeks: 3, now: 5, kept: true });
    weeks[2] = rd('2026-12-09', 10);
    expect(weekStreak(weeks, '2026-12-22').weeks).toBe(1);
  });
  test('the challenge is the weakest part of the two weeks before, and not the same one twice', () => {
    const before = run('2026-12-07', 14, (i) => rd(addDays('2026-12-07', i), 60, { met: ['proteinG', 'produce', 'sodiumMg', 'satFatG', ...(i < 7 ? (['addedSugarsG'] as const) : [])] }));
    expect(pickChallenge(before, '2026-12-21')).toEqual({ week: '2026-12-21', part: 'fibreG', need: 2 });
    expect(pickChallenge(before, '2026-12-21', 'fibreG')).toEqual({ week: '2026-12-21', part: 'addedSugarsG', need: 5 });
    expect(pickChallenge(before.slice(0, 3), '2026-12-21')).toBeUndefined();
  });
  test('what the food data never knows is no challenge, and an old row of good weeks still counts', () => {
    const before = run('2026-12-07', 14, (i) => rd(addDays('2026-12-07', i), 60, { known: ['proteinG', 'sodiumMg'], met: ['proteinG'] }));
    expect(pickChallenge(before, '2026-12-21')!.part).toBe('sodiumMg');
    expect(bestStreak([...run('2026-10-05', 21), rd('2026-12-01')])).toBe(3);
    expect(bestStreak([...run('2026-10-05', 7), ...run('2026-10-19', 7)])).toBe(1);
  });
  test('a gap breaks days in a row, and a record needs three workouts to beat', () => {
    const w = (n: number, kg: number) => ({ id: String(n), title: 'x', startAt: `2026-12-0${n}T10:00:00Z`, exercises: [{ title: 'Squat', sets: [{ type: 'normal' as const, weightKg: kg, reps: 5 }] }] });
    const at = (days: RewardDay[], kgs: number[], id: string) => badges({ days, health: [], workouts: kgs.map((kg, i) => w(i + 1, kg)), streakWeeks: 0, challengesWon: 0, experimentsDone: 0, weightReached: false }).find((b) => b.id === id)!.at;
    expect(at(run('2026-12-01', 5), [], 'protein5')).toEqual([5, 5]);
    expect(at(run('2026-12-01', 5).filter((_, i) => i !== 2), [], 'protein5')).toEqual([2, 5]);
    expect(at([], [100, 105, 110], 'record')).toEqual([0, 1]);
    expect(at([], [100, 100, 100, 102], 'record')).toEqual([1, 1]);
  });
});

describe('experiments', () => {
  const e: Experiment = { id: 'e', rule: 'noLateCaffeine', watch: 'sleepMinutes', start: '2026-12-01' };
  const rows = (gain: number, keep = (_i: number) => true): DayRow[] => {
    const { bell } = chance(11);
    return Array.from({ length: 43 }, (_, i) => {
      const key = addDays('2026-11-03', i);
      const on = i >= 28 && i < 42;
      return { key, day: Math.round(Date.parse(`${key}T00:00:00Z`) / 86_400_000), weekend: 0, v: { lateCaffeine: on && keep(i - 28) ? 0 : 80, sleepMinutes: 400 + 20 * bell() + (i > 28 && keep(i - 29) ? gain : 0) } };
    });
  };
  test('every change has something to watch, and offers one that is on its list', () => {
    for (const r of RULES) expect(watchable(r).map((y) => y.id)).toContain(r.first);
  });
  test('a real difference is clear, none is not, and too few kept days are not judged', () => {
    expect(resultOf(e, rows(50))).toMatchObject({ kind: 'judged', duringDays: 14, clear: true });
    expect(resultOf(e, rows(0))).toMatchObject({ kind: 'judged', clear: false });
    expect(resultOf(e, rows(50, (i) => i < 5))).toMatchObject({ kind: 'too-few', during: 5 });
  });
  test('it counts the days kept, starts at none, and is over once the last night is known', () => {
    const r = rows(0, (i) => i !== 3);
    expect(progressOf(e, r, '2026-11-30')).toEqual({ gone: 0, kept: 0, unknown: 0, over: false });
    expect(progressOf(e, r, '2026-12-06')).toEqual({ gone: 5, kept: 4, unknown: 0, over: false });
    expect(progressOf(e, r, '2026-12-15').over).toBe(false);
    expect(progressOf(e, r, '2026-12-16').over).toBe(true);
    expect(beforeOf(RULES[0]!, 'sleepMinutes', r, '2026-12-01')).toEqual({ kept: 0, known: 28, watched: 28 });
  });
});
