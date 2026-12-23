import { describe, expect, test } from 'vitest';
import { parseCsv } from '@/domain/csv';
import { hevyDate, workoutFromApi, workoutsFromCsv } from '@/domain/hevy';
import { average, lifts, proteinDays, targetNeeds, volumeOf, weekSoFar, weightProgress, workoutWeeks } from '@/domain/progress';
import { readSamsung, samsungFileName } from '@/domain/samsungHealth';
import { dayTotals } from '@/domain/totals';
import type { WeightTrend } from '@/domain/weightTrend';
import type { Workout, WorkoutSet } from '@/types/health';

const TODAY = '2026-12-22';
const file = (type: string, header: string, rows: string[], stamp = '20261221101010') => ({
  name: `${type}.${stamp}.csv`,
  // As Samsung writes it: a byte-order mark, a line about the file, and one comma more on each row than on the header.
  text: `\uFEFF${type},6295017,12\r\n${header}\r\n${rows.map((r) => `${r},`).join('\r\n')}\r\n`,
});

test('parseCsv reads quotes, doubled quotes, commas and line breaks inside quotes', () => {
  expect(parseCsv('a,"b, ""c""\nd"\r\n1,\n')).toEqual([['a', 'b, "c"\nd'], ['1', '']]);
});

describe('Samsung Health export', () => {
  const STEPS = 'com.samsung.shealth.tracker.pedometer_day_summary';
  const day = (d: string) => String(Date.parse(`${d}T00:00:00Z`));

  test('takes the combined row, never the sum of the devices, and the larger of repeated rows', () => {
    const f = file(STEPS, 'step_count,day_time,deviceuuid', [
      `6000,${day('2026-12-19')},phone`, `7000,${day('2026-12-19')},watch`, `9100,${day('2026-12-19')},VfS0qUERdZ`, `8000,${day('2026-12-19')},VfS0qUERdZ`,
      `4000,2026-12-20 00:00:00.000,phone`, `5000,2026-12-20 00:00:00.000,watch`, `0,${day('2026-12-18')},VfS0qUERdZ`,
    ]);
    expect(readSamsung([f], TODAY).days).toEqual([{ date: '2026-12-19', steps: 9100 }, { date: '2026-12-20', steps: 5000 }]);
  });

  test('leaves out the day of the export, which was not over', () => {
    const f = file(STEPS, 'step_count,day_time,deviceuuid', [`300,${day('2026-12-21')},x`, `400,${day('2026-12-20')},x`]);
    expect(readSamsung([f], TODAY).days.map((d) => d.date)).toEqual(['2026-12-20']);
  });

  test('a night belongs to the local day it ended on, and a nap does not replace it', () => {
    const P = 'com.samsung.health.sleep.';
    const f = file('com.samsung.shealth.sleep', `sleep_score,${P}start_time,${P}end_time,${P}time_offset`, [
      '81,2026-12-18 22:15:00.000,2026-12-19 05:45:00.000,UTC+0100', '40,2026-12-19 14:00:00.000,2026-12-19 14:30:00.000,UTC+0100',
      ',2026-12-19 22:30:00.000,2026-12-20 05:30:00.000,UTC+0100', '70,2026-12-20 16:00:00.000,2026-12-20 23:30:00.000,UTC+0100',
    ]);
    expect(readSamsung([f], TODAY).days).toEqual([
      { date: '2026-12-19', sleepScore: 81, sleepMinutes: 450, bedAt: 675, wakeAt: 405 }, { date: '2026-12-20', sleepMinutes: 420, bedAt: 690, wakeAt: 390 }, { date: '2026-12-21', sleepScore: 70, sleepMinutes: 450, bedAt: 300, wakeAt: 30 },
    ]);
  });

  test('energy is resting plus active, and a repeated empty row does not win', () => {
    const P = 'com.samsung.shealth.calories_burned.';
    const f = file('com.samsung.shealth.calories_burned.details', `${P}active_calorie,${P}rest_calorie,${P}day_time`, [`500.4,1800.2,${day('2026-12-19')}`, `0,0,${day('2026-12-19')}`, `500,,${day('2026-12-20')}`]);
    expect(readSamsung([f], TODAY).days).toEqual([{ date: '2026-12-19', energyBurnedKcal: 2301 }]);
  });

  test('the last weigh-in of a day, and files that are something else are named', () => {
    const f = file('com.samsung.health.weight', 'start_time,weight,time_offset', ['2026-12-19 07:00:00.000,80.04,UTC+0100', '2026-12-19 19:00:00.000,79.5,UTC+0100', '2026-12-19 23:30:00.000,79.1,UTC+0100']);
    const r = readSamsung([f, { name: 'notes.txt', text: 'hello' }], TODAY);
    expect(r.weights).toEqual([{ date: '2026-12-19', kg: 79.5 }, { date: '2026-12-20', kg: 79.1 }]);
    expect(r.notUsed).toEqual(['notes.txt']);
  });

  test('knows its files by name, and not the near-namesake', () => {
    expect(samsungFileName('com.samsung.shealth.sleep.202612211010.csv')?.kind).toBe('sleep');
    expect(samsungFileName('com.samsung.shealth.sleep_combined.202612211010.csv')).toBeNull();
  });
});

describe('Hevy', () => {
  test.each([
    ['30 Jun 2025, 19:56', new Date(2025, 5, 30, 19, 56)], ['1 sept 2026, 8:41', new Date(2026, 8, 1, 8, 41)], ['9 ene 2026, 22:15', new Date(2026, 0, 9, 22, 15)],
    ['Oct 3, 2026, 4:20\u202fPM', new Date(2026, 9, 3, 16, 20)], ['Oct 3, 2026, 12:05 AM', new Date(2026, 9, 3, 0, 5)],
  ])('reads the date %s', (text, d) => expect(hevyDate(text)).toEqual(d));

  const H = '"title","start_time","end_time","description","exercise_title","superset_id","exercise_notes","set_index","set_type"';
  test('groups sets into one workout, in kilograms and metres', () => {
    const [w, ...more] = workoutsFromCsv(`${H},"weight_lbs","reps","distance_miles","duration_seconds","rpe"
"Push","30 Jun 2025, 19:56","30 Jun 2025, 20:56","","Bench Press","","",0,"warmup",100,5,,,
"Push","30 Jun 2025, 19:56","30 Jun 2025, 20:56","","Bench Press","","",1,"normal",220,5,,,
"Push","30 Jun 2025, 19:56","30 Jun 2025, 20:56","","Running","","",0,"normal",,,1,600,`);
    expect(more).toEqual([]);
    expect(w!.exercises).toEqual([
      { title: 'Bench Press', sets: [{ type: 'warmup', weightKg: 45.359, reps: 5 }, { type: 'normal', weightKg: 99.79, reps: 5 }] },
      { title: 'Running', sets: [{ type: 'normal', distanceM: 1609.344, durationS: 600 }] },
    ]);
  });
  test('refuses a file that is something else, or a date it cannot read', () => {
    expect(() => workoutsFromCsv('a,b\n1,2')).toThrow(/not a Hevy/);
    expect(() => workoutsFromCsv(`${H}\n"x","30 Foo 2025, 19:56","","","Row","","",0,"normal"`)).toThrow(/30 Foo 2025/);
  });
  test('an API workout keeps unknown figures unknown', () => {
    expect(workoutFromApi({ id: 'a', title: '', start_time: '2026-12-01T10:00:00+00:00', exercises: [{ title: 'Pull Up', sets: [{ type: 'normal', weight_kg: null, reps: 8 }] }] }))
      .toEqual({ id: 'hevy:a', title: 'Workout', startAt: '2026-12-01T10:00:00.000Z', exercises: [{ title: 'Pull Up', sets: [{ type: 'normal', reps: 8 }] }] });
    expect(workoutFromApi({ id: 'a', start_time: 'soon' })).toBeNull();
  });
});

describe('progress', () => {
  const now = new Date(2026, 11, 22, 12); // a Tuesday
  const w = (daysAgo: number, title: string, ...sets: WorkoutSet[]): Workout => ({ id: `w${daysAgo}${title}`, title: 'W', startAt: new Date(2026, 11, 22 - daysAgo, 10).toISOString(), exercises: [{ title, sets }] });
  const set = (weightKg: number, reps: number, type: WorkoutSet['type'] = 'normal'): WorkoutSet => ({ type, weightKg, reps });

  test('weeks run Monday to Sunday', () => {
    expect(weekSoFar(now)).toEqual(['2026-12-21', '2026-12-22']);
    expect(weekSoFar(new Date(2026, 11, 20, 23))).toHaveLength(7);
    expect(workoutWeeks([w(0, 'a', set(10, 10)), w(1, 'a', set(10, 5, 'warmup')), w(2, 'a')], now, 2)).toEqual([
      { startKey: '2026-12-14', count: 1, volumeKg: 0 }, { startKey: '2026-12-21', count: 2, volumeKg: 100 },
    ]);
  });
  test('assisted sets, where more weight is easier, are not lifts', () => {
    expect(volumeOf(w(0, 'Pull Up (Assisted)', set(40, 10)))).toBe(0);
    expect(lifts([w(0, 'Pull Up (Assisted)', set(40, 10))], now)).toEqual([]);
  });
  test('the heaviest working set now and in the four weeks before', () => {
    expect(lifts([w(1, 'Squat', set(120, 1, 'warmup'), set(100, 5), set(100, 6)), w(30, 'Squat', set(95, 5)), w(60, 'Squat', set(200, 5))], now))
      .toEqual([{ title: 'Squat', now: set(100, 6), before: set(95, 5) }]);
  });
  const losing = { kind: 'losing', kgPerWeek: -0.5, spanDays: 30, points: 9, seKgPerDay: 0 } as WeightTrend;
  test('weight: how far, how long, and when it is going the wrong way', () => {
    expect(weightProgress(80, 75, 78, losing)).toMatchObject({ share: 0.4, leftKg: 3, reached: false, weeks: 6, away: false });
    expect(weightProgress(70, 75, 72, losing)).toMatchObject({ leftKg: 3, away: true });
    expect(weightProgress(70, 75, 72, losing).weeks).toBeUndefined();
    expect(weightProgress(80, 75, 74.2, losing)).toMatchObject({ share: 1, leftKg: 0, reached: true, away: false });
    expect(weightProgress(80, 75, 81, losing).share).toBe(0);
    expect(weightProgress(80, 80, 80, losing)).toMatchObject({ reached: true, leftKg: 0 });
    expect(weightProgress(80, 80, 79, losing)).toMatchObject({ reached: false, leftKg: 1, away: true });
  });
  test('what the calories should be doing: a target passed is a weight to hold', () => {
    expect([targetNeeds(80, 75, 78), targetNeeds(80, 75, 74.2), targetNeeds(70, 75, 72), targetNeeds(80, 80, 79)]).toEqual(['lose', 'hold', 'gain', 'hold']);
  });
  test('protein: a partly known day counts once it is past the target, and is never called short', () => {
    const e = (protein: number | undefined) => dayTotals([{ id: 'x', at: now.toISOString(), rawText: '', resolution: 'local', items: [], nutrients: { energyKcal: 100, ...(protein === undefined ? {} : { proteinG: protein }) }, coverage: { energyKcal: 'known', proteinG: protein === undefined ? 'unknown' : 'known' }, classification: { processedMeat: false, redMeat: false, sweetDrink: false, alcohol: false, novaGroup: 1, refinedGrain: false, vegetable: false, fruit: false, legume: false, oilyFish: false }, warningsShown: [], userAction: 'added', state: 'active' }], '2026-12-22');
    expect(proteinDays([e(120), e(50), e(undefined), dayTotals([], '2026-12-21')], 100)).toEqual({ reached: 1, short: 1, unknown: 1 });
  });
  test('an average is over the days that have a figure', () => {
    expect(average([{ date: 'a', steps: 100 }, { date: 'b' }, { date: 'c', steps: 300 }], 'steps')).toEqual({ mean: 200, days: 2 });
    expect(average([{ date: 'b' }], 'steps')).toBeNull();
  });
});
