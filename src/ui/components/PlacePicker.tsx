import { localDayKey } from '@/domain/dayBoundary';
import { MEAL_SLOTS, type MealSlot } from '@/types/diary';

export const MEAL_NAME: Record<MealSlot, string> = { breakfast: 'Breakfast', lunch: 'Lunch', dinner: 'Dinner', snack: 'Snack' };

const shift = (dayKey: string, days: number): string => {
  const d = new Date(`${dayKey}T12:00:00`);
  d.setDate(d.getDate() + days);
  return localDayKey(d);
};

/** "today", "yesterday", or "Mon 15 Dec". For use inside a sentence. */
export function dayName(dayKey: string, todayKey: string): string {
  if (dayKey === todayKey) return 'today';
  if (dayKey === shift(todayKey, -1)) return 'yesterday';
  return new Date(`${dayKey}T12:00:00`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
}

const chip = (on: boolean): string =>
  `min-h-11 rounded-full border px-3 text-sm ${
    on ? 'border-slate-900 dark:border-slate-100 bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900' : 'border-slate-300 dark:border-slate-700'
  }`;

/** Which day and meal the next entry goes to. Starts at now, so it only needs touching when that is wrong. */
export default function PlacePicker({
  dayKey, meal, todayKey, onDay, onMeal,
}: {
  dayKey: string;
  meal: MealSlot;
  todayKey: string;
  onDay: (dayKey: string) => void;
  onMeal: (meal: MealSlot) => void;
}) {
  const yesterday = shift(todayKey, -1);
  return (
    <div className="space-y-2">
      <div role="group" aria-label="Which meal?" className="grid grid-cols-4 gap-1">
        {MEAL_SLOTS.map((m) => (
          <button key={m} type="button" aria-pressed={m === meal} onClick={() => onMeal(m)} className={`${chip(m === meal)} px-1`}>
            {MEAL_NAME[m]}
          </button>
        ))}
      </div>
      <div role="group" aria-label="Which day?" className="flex items-center gap-1">
        <button type="button" aria-pressed={dayKey === todayKey} onClick={() => onDay(todayKey)} className={chip(dayKey === todayKey)}>Today</button>
        <button type="button" aria-pressed={dayKey === yesterday} onClick={() => onDay(yesterday)} className={chip(dayKey === yesterday)}>Yesterday</button>
        <label className="sr-only" htmlFor="entry-day">Another day</label>
        <input
          id="entry-day"
          type="date"
          value={dayKey}
          max={todayKey}
          onChange={(e) => { if (/^\d{4}-\d{2}-\d{2}$/.test(e.target.value) && e.target.value <= todayKey) onDay(e.target.value); }}
          className="min-h-11 min-w-0 flex-1 rounded-full border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm"
        />
      </div>
    </div>
  );
}
