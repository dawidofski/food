import { useEffect, useState } from 'react';
import { allWorkouts } from '@/data/db';
import { localDayKey } from '@/domain/dayBoundary';
import type { Workout } from '@/types/health';

/** The day's workouts, one line each. Nothing at all on a day without one: a rest day is not a gap. */
export default function DayWorkouts({ dayKey, reloadToken = 0 }: { dayKey: string; reloadToken?: number }) {
  const [all, setAll] = useState<Workout[]>([]);
  useEffect(() => {
    let live = true;
    allWorkouts().then((w) => { if (live) setAll(w); }, () => undefined);
    return () => { live = false; };
  }, [reloadToken]);
  const day = all.filter((w) => localDayKey(w.startAt) === dayKey).sort((a, b) => (a.startAt < b.startAt ? -1 : 1));
  if (day.length === 0) return null;
  return (
    <ul aria-label="Workouts" className="rounded-xl border border-slate-300 dark:border-slate-700 px-3 py-2 text-sm">
      {day.map((w) => (
        <li key={w.id} className="flex justify-between gap-3 py-1">
          <span className="font-medium">{w.title}</span>
          <span className="shrink-0">
            {[
              ...(w.endAt ? [`${Math.round((new Date(w.endAt).getTime() - new Date(w.startAt).getTime()) / 60_000)} min`] : []),
              `${w.exercises.length} exercise${w.exercises.length === 1 ? '' : 's'}`,
            ].join(' · ')}
          </span>
        </li>
      ))}
    </ul>
  );
}
