import type { Supplement } from '@/types/supplement';

type Schedule = Pick<Supplement, 'everyDays' | 'weekdays'>;

const DAY = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

/** 1 for Monday to 7 for Sunday, of a local day key. */
export const weekdayOf = (dayKey: string): number => new Date(`${dayKey}T12:00:00`).getDay() || 7;

/** How many days one dose is spread over: two set days a week make it three and a half. */
export const daysPerDose = (s: Schedule): number => (s.weekdays?.length ? 7 / s.weekdays.length : s.everyDays ?? 1);

/**
 * Whether it is to be taken on a day. On set weekdays only the day counts, so one missed on Monday is not carried over
 * to Tuesday. Otherwise it is due again once its days have passed since `lastTaken`, a day before this one.
 */
export function isDueOn(s: Schedule, dayKey: string, lastTaken: string | undefined): boolean {
  if (s.weekdays?.length) return s.weekdays.includes(weekdayOf(dayKey));
  if (lastTaken === undefined) return true;
  const days = Math.round((Date.parse(`${dayKey}T12:00:00Z`) - Date.parse(`${lastTaken}T12:00:00Z`)) / 86_400_000);
  return days >= (s.everyDays ?? 1);
}

/** "a day", "once a week", "every 3 days", "on Monday and Tuesday": what follows the dose. */
export function scheduleText(s: Schedule): string {
  if (s.weekdays?.length) {
    const names = [...s.weekdays].sort((a, b) => a - b).map((d) => DAY[d - 1]!);
    return `on ${names.length === 1 ? names[0]! : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]!}`}`;
  }
  if (s.everyDays === 7) return 'once a week';
  return s.everyDays && s.everyDays > 1 ? `every ${s.everyDays} days` : 'a day';
}
