import { lsKey } from '@/data/db';

/** The days the person said they logged everything on. A day with nothing in it can be one: then they ate nothing. */
export const COMPLETE_DAYS_LS = lsKey('completeDays');

/** Anything unreadable, a storage that refuses included, counts as not said. */
export function readCompleteDays(raw?: string): Set<string> {
  try {
    const days: unknown = JSON.parse(raw ?? localStorage.getItem(COMPLETE_DAYS_LS) ?? '[]');
    return new Set(Array.isArray(days) ? days.filter((d): d is string => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d)) : []);
  } catch {
    return new Set();
  }
}

export function setDayComplete(day: string, complete: boolean): void {
  const days = readCompleteDays();
  if (complete) days.add(day);
  else days.delete(day);
  localStorage.setItem(COMPLETE_DAYS_LS, JSON.stringify([...days].sort()));
}

export const joinCompleteDays = (mine: string, theirs: string): string =>
  JSON.stringify([...new Set([...readCompleteDays(mine), ...readCompleteDays(theirs)])].sort());
