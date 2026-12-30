import { useState } from 'react';
import { momentOn } from '@/domain/entryDetails';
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
    on ? 'border-slate-900 dark:border-slate-100 bg-yolk-400 text-ink' : 'border-slate-500'
  }`;

/** Which day, meal and time the next entry goes to. Starts at now, so it only needs touching when that is wrong. */
export default function PlacePicker({
  id = 'entry', dayKey, meal, time, todayKey, now, onDay, onMeal, onTime,
}: {
  /** Starts the ids of its boxes. Two of these on one page need two. */
  id?: string;
  dayKey: string;
  meal: MealSlot;
  /** The time eaten the person gave. Absent means now, or on an earlier day not known. */
  time?: string | undefined;
  todayKey: string;
  now: () => Date;
  onDay: (dayKey: string) => void;
  onMeal: (meal: MealSlot) => void;
  onTime: (time: string | undefined) => void;
}) {
  const [early, setEarly] = useState(false);
  const isToday = dayKey === todayKey;
  const yesterday = shift(todayKey, -1);
  return (
    <div className="space-y-2">
      <div role="group" aria-label="Which meal?" className="grid grid-cols-[1.3fr_1fr_1fr_1fr] gap-1">
        {MEAL_SLOTS.map((m) => (
          <button key={m} type="button" aria-pressed={m === meal} onClick={() => onMeal(m)} className={`${chip(m === meal)} px-1`}>
            {MEAL_NAME[m]}
          </button>
        ))}
      </div>
      <div role="group" aria-label="Which day?" className="flex items-center gap-1">
        <button type="button" aria-pressed={dayKey === todayKey} onClick={() => onDay(todayKey)} className={chip(dayKey === todayKey)}>Today</button>
        <button type="button" aria-pressed={dayKey === yesterday} onClick={() => onDay(yesterday)} className={chip(dayKey === yesterday)}>Yesterday</button>
        <label className="sr-only" htmlFor={`${id}-day`}>Another day</label>
        <input
          id={`${id}-day`}
          type="date"
          value={dayKey}
          max={todayKey}
          onChange={(e) => { if (/^\d{4}-\d{2}-\d{2}$/.test(e.target.value) && e.target.value <= todayKey) onDay(e.target.value); }}
          className="min-h-11 min-w-0 flex-1 rounded-full border border-slate-500 bg-white dark:bg-slate-950 px-3 text-sm"
        />
      </div>
      <div role="group" aria-label="When did you eat it?" className="flex items-center gap-1">
        <button type="button" aria-pressed={time === undefined} onClick={() => { setEarly(false); onTime(undefined); }} className={chip(time === undefined)}>
          {isToday ? 'Eaten now' : 'Time not known'}
        </button>
        <label className="pl-2 text-sm" htmlFor={`${id}-eaten-at`}>{isToday ? 'or at' : 'or about'}</label>
        <input
          id={`${id}-eaten-at`}
          type="time"
          value={time ?? ''}
          onChange={(e) => {
            const t = e.target.value;
            const ahead = t !== '' && momentOn(dayKey, t) > now();
            setEarly(ahead);
            onTime(t === '' || ahead ? undefined : t);
          }}
          className="min-h-11 min-w-0 flex-1 rounded-full border border-slate-500 bg-white dark:bg-slate-950 px-3 text-sm"
        />
      </div>
      {early && <p role="alert" className="text-sm">That time has not come yet today. If you ate it then yesterday, choose Yesterday first.</p>}
    </div>
  );
}
