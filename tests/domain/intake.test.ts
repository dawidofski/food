import { describe, expect, test } from 'vitest';
import { countsTowards, doseTotals, INTAKE_ORDER, intakeGuide, isOverLimit } from '@/domain/intake';
import { computeTargets } from '@/domain/targets';
import type { Profile } from '@/types/profile';
import { ownerProfile } from '../fixtures/profile';

const ON = new Date('2026-12-23T12:00:00');
const guide = (over: Partial<Profile> = {}) => {
  const p = { ...ownerProfile, ...over } as Profile;
  return intakeGuide(p, ON, computeTargets(p, ON));
};

describe('reference intakes', () => {
  test('pins the EFSA values for a man over 25', () => {
    const r = guide({ sex: 'male', dob: '1990-01-01' }).reference;
    const amounts = Object.fromEntries(Object.entries(r).map(([k, v]) => [k, v!.amount]));
    expect(amounts).toMatchObject({
      vitaminAUg: 750, vitaminCMg: 110, vitaminDUg: 15, vitaminEMg: 13, vitaminKUg: 70, riboflavinMg: 1.6, vitaminB6Mg: 1.7, folateUg: 330, vitaminB12Ug: 4, cholineMg: 400,
      calciumMg: 950, magnesiumMg: 350, zincMg: 11.7, ironMg: 11, copperMg: 1.6, seleniumUg: 70, phosphorusMg: 550, potassiumMg: 3500, epaDhaMg: 250,
      iodineUg: 150, biotinUg: 40, pantothenicMg: 5, manganeseMg: 3, molybdenumUg: 65,
    });
  });
  test('go by age and sex', () => {
    expect(guide({ sex: 'female', dob: '1990-01-01' }).reference.ironMg!.amount).toBe(16);
    expect(guide({ sex: 'female', dob: '1970-01-01' }).reference.ironMg!.amount).toBe(11);
    expect(guide({ sex: 'unspecified', dob: '1990-01-01' }).reference).toMatchObject({ ironMg: { amount: 16 }, zincMg: { amount: 9.3 } });
    expect(guide({ dob: '2004-01-01' }).reference.calciumMg!.amount).toBe(1000);
  });
  test('thiamin and niacin follow the energy a person needs', () => {
    const p = ownerProfile as Profile;
    const t = computeTargets(p, ON);
    const g = intakeGuide(p, ON, { ...t, maintenanceKcal: 2390 });
    expect(g.reference.thiaminMg!.amount).toBeCloseTo(1, 5);
    expect(g.reference.niacinMg!.amount).toBeCloseTo(16, 5);
  });
  test('without a profile there is still a general adult to compare with', () => {
    const g = intakeGuide(null, ON, computeTargets(null, ON));
    for (const v of Object.values(g.reference)) expect(v!.amount).toBeGreaterThan(0);
    expect(g.limit.caffeineMg!.amount).toBe(400);
  });
  test('chromium has nothing to reach, and every shown nutrient is listed once', () => {
    expect(guide().reference.chromiumUg).toBeUndefined();
    expect(new Set(INTAKE_ORDER).size).toBe(INTAKE_ORDER.length);
  });
});

describe('limits', () => {
  const { limit } = guide();
  test('pins the EFSA upper levels', () => {
    expect(Object.fromEntries(Object.entries(limit).map(([k, v]) => [k, v!.amount]))).toMatchObject({
      calciumMg: 2500, copperMg: 5, iodineUg: 600, magnesiumMg: 250, molybdenumUg: 600, seleniumUg: 255, zincMg: 25, ironMg: 40, manganeseMg: 8,
      folateUg: 1000, niacinMg: 900, vitaminAUg: 3000, vitaminB6Mg: 12, vitaminEMg: 300, vitaminDUg: 100, epaDhaMg: 5000,
    });
    for (const k of ['vitaminCMg', 'vitaminB12Ug', 'vitaminKUg', 'biotinUg', 'potassiumMg'] as const) expect(limit[k]).toBeUndefined();
  });
  test('magnesium is judged on the supplement alone, zinc on everything', () => {
    expect(isOverLimit(limit.magnesiumMg, 500, 200)).toBe(false);
    expect(isOverLimit(limit.magnesiumMg, 0, 300)).toBe(true);
    expect(isOverLimit(limit.zincMg, 12, 15)).toBe(true);
    expect(isOverLimit(limit.zincMg, undefined, 15)).toBe(false);
  });
  test('food by itself is not called over a limit about supplements', () => {
    expect(isOverLimit(limit.seleniumUg, 300, 0)).toBe(false);
  });
});

test('doses add up, and folic acid counts 1.7 times', () => {
  expect(doseTotals([{ units: 2, amounts: { folateUg: 200, zincMg: 5 } }, { units: 1, amounts: { zincMg: 10 } }])).toEqual({ folateUg: 400, zincMg: 20 });
  expect(countsTowards('folateUg', 200)).toBe(340);
  expect(countsTowards('zincMg', 10)).toBe(10);
});
