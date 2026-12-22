import { lsKey } from '@/data/db';

/** What the person is working towards, beyond the food targets, which live in the profile. Every one is optional. */
export type Goals = {
  weight?: { targetKg: number; startKg: number; startDate: string };
  workoutsPerWeek?: number;
  stepsPerDay?: number;
};

const KEY = lsKey('goals');
const n = (v: unknown, min: number, max: number): v is number => typeof v === 'number' && v >= min && v <= max;

/** Anything unreadable or out of range reads as not set: a damaged goal must not become a number on the screen. */
export function getGoals(): Goals {
  try {
    const o = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Record<string, unknown> | null;
    const w = o?.weight as Record<string, unknown> | undefined;
    return {
      ...(w && n(w.targetKg, 20, 400) && n(w.startKg, 20, 400) && typeof w.startDate === 'string'
        ? { weight: { targetKg: w.targetKg, startKg: w.startKg, startDate: w.startDate } } : {}),
      ...(n(o?.workoutsPerWeek, 1, 14) ? { workoutsPerWeek: o.workoutsPerWeek } : {}),
      ...(n(o?.stepsPerDay, 100, 100_000) ? { stepsPerDay: o.stepsPerDay } : {}),
    };
  } catch {
    return {};
  }
}

/** Throws if storage is unavailable, so the screen can say so. */
export function setGoals(g: Goals): void {
  localStorage.setItem(KEY, JSON.stringify(g));
}
