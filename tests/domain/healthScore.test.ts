import { describe, expect, test } from 'vitest';
import { bmiBand, bmiOf, pressureBand, waistBand } from '@/domain/bodyBands';
import { energyScore, exercisePoints, sleepPoints, totalScore, usualStepGoal, weekOfExercise } from '@/domain/healthScore';
import type { Activity, HealthDay, Workout } from '@/types/health';

const nights = (n: number, over: Partial<HealthDay> = {}): Map<string, HealthDay> => new Map(Array.from({ length: n }, (_, i) => {
  const date = `2026-12-${String(i + 1).padStart(2, '0')}`;
  return [date, { date, sleepMinutes: 450, deepMinutes: 90, remMinutes: 100, bedAt: 690, sleepHr: 52, activeKcal: 500, ...over }];
}));

describe('the energy score', () => {
  test('a night like every other is full marks, and a short, late one with a fast heart is far from it', () => {
    const usual = nights(15);
    expect(energyScore('2026-12-15', usual)!.score).toBe(100);
    usual.set('2026-12-15', { date: '2026-12-15', sleepMinutes: 300, deepMinutes: 50, remMinutes: 50, bedAt: 840, sleepHr: 60, activeKcal: 500 });
    // length 40 of 40 worth, depth 5, bedtime 0, heart 22, load 100
    expect(energyScore('2026-12-15', usual)!.score).toBe(31);
  });
  test('without a night there is no score, and with one night only its length counts', () => {
    expect(energyScore('2026-12-01', new Map([['2026-12-01', { date: '2026-12-01', steps: 9000 }]]))).toBeUndefined();
    const one = energyScore('2026-12-01', nights(1))!;
    expect(one.score).toBe(100);
    expect(one.parts.filter((p) => p.points !== undefined).map((p) => p.id)).toEqual(['length']);
  });
  test('what is unknown is left out and never counts as bad', () => {
    const few = nights(15);
    few.set('2026-12-15', { date: '2026-12-15', sleepMinutes: 450 });
    expect(energyScore('2026-12-15', few)!.score).toBe(100);
  });
  test('days after the one asked about change nothing', () => {
    const m = nights(20);
    const before = energyScore('2026-12-12', m);
    m.set('2026-12-19', { date: '2026-12-19', sleepMinutes: 100, sleepHr: 90 });
    expect(energyScore('2026-12-12', m)).toEqual(before);
  });
});

describe('the day score', () => {
  test('is the plain average of what is known, against the goals', () => {
    const s = totalScore({ food: 80, sleepMinutes: 390, steps: 5000, stepGoal: 10000, week: { minutes: 90, workouts: 3 }, workoutGoal: 4 })!;
    expect(s.parts.map((p) => [p.id, p.points])).toEqual([['food', 80], ['sleep', 70], ['steps', 50], ['training', 75]]);
    expect(s.score).toBe(69);
    expect(totalScore({ stepGoal: 8000 })).toBeUndefined();
    expect(totalScore({ food: 60, stepGoal: 8000 })!.score).toBe(60);
  });
  test('training and weight look back, so without anything of the day itself there is no score', () => {
    const back = { stepGoal: 8000, week: { minutes: 300, workouts: 5 }, weight: { trend: { kind: 'losing', kgPerWeek: 0.2 } as never, targetKg: 80, nowKg: 85 } };
    expect(totalScore(back)).toBeUndefined();
    expect(totalScore({ ...back, sleepMinutes: 390 })!.score).toBe(90);
  });
  test('the weight counts only with a goal: towards it is full, away is none, near it is full', () => {
    const at = (kind: 'losing' | 'gaining' | 'holding', nowKg: number) => totalScore({ steps: 8000, stepGoal: 8000, weight: { trend: { kind, kgPerWeek: 0.2 } as never, targetKg: 80, nowKg } })!.parts.find((p) => p.id === 'weight')!.points;
    expect([at('losing', 85), at('gaining', 85), at('holding', 85), at('gaining', 80.6)]).toEqual([100, 0, 50, 100]);
  });
  test('the published steps of sleep and exercise', () => {
    expect([239, 240, 300, 360, 420, 540, 600].map(sleepPoints)).toEqual([0, 20, 40, 70, 100, 90, 40]);
    expect([0, 1, 30, 60, 90, 120, 150].map(exercisePoints)).toEqual([0, 20, 40, 60, 80, 90, 100]);
    expect([usualStepGoal({ dob: '1990-01-01' }, new Date('2026-12-20')), usualStepGoal({ dob: '1960-01-01' }, new Date('2026-12-20')), usualStepGoal(null, new Date())]).toEqual([8000, 6000, 8000]);
  });
  test('a week counts seven days, hard minutes twice, and a session both apps recorded once', () => {
    const w = { id: 'a', title: 'Push', startAt: '2026-12-14T09:00:00Z', endAt: '2026-12-14T10:00:00Z', exercises: [] } as Workout;
    const old = { ...w, id: 'b', startAt: '2026-12-13T09:00:00Z', endAt: '2026-12-13T10:00:00Z' };
    const same = { id: 'x', type: 70, startAt: '2026-12-14T09:02:00Z', endAt: '2026-12-14T09:58:00Z', avgHr: 130, hardMinutes: 15 } as Activity;
    const walk = { id: 'y', type: 79, startAt: '2026-12-20T18:00:00Z', endAt: '2026-12-20T18:30:00Z' } as Activity;
    expect(weekOfExercise('2026-12-20', (iso) => iso.slice(0, 10), [w, old], [same, walk])).toEqual({ minutes: 60 + 15 + 30, workouts: 1 });
  });
});

test('body figures fall in the published bands', () => {
  expect(bmiOf(200, 80)).toBe(20);
  expect([18.4, 18.5, 25, 30].map((b) => bmiBand(b).name)).toEqual(['underweight', 'healthy weight', 'overweight', 'obesity']);
  expect([0.49, 0.5, 0.6].map((r) => waistBand(r).off)).toEqual([0, 1, 2]);
  expect([pressureBand(119, 69), pressureBand(120, 60), pressureBand(110, 70), pressureBand(110, 90), pressureBand(140, 60)].map((b) => b.name)).toEqual(['not elevated', 'elevated', 'elevated', 'high', 'high']);
});
