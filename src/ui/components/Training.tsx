import { LIFT_DAYS, lifts, volumeOf, type workoutWeeks } from '@/domain/progress';
import type { Workout, WorkoutSet } from '@/types/health';
import { fmtDay } from '@/ui/format';

const whole = (n: number): string => Math.round(n).toLocaleString('en-US');

const setText = (s: WorkoutSet): string => (s.weightKg ? `${Math.round(s.weightKg * 10) / 10} kg × ${s.reps}` : `${s.reps} reps`);

/** The last workout, workouts a week over eight weeks, and the heaviest sets. */
export default function Training({ workouts, weeks, now, goal }: { workouts: Workout[]; weeks: ReturnType<typeof workoutWeeks>; now: Date; goal: number | undefined }) {
  const most = Math.max(goal ?? 0, 1, ...weeks.map((w) => w.count));
  const top = lifts(workouts, now);
  const last = [...workouts].filter((w) => new Date(w.startAt) <= now).sort((a, b) => (a.startAt < b.startAt ? 1 : -1))[0];
  const lastKg = last ? volumeOf(last) : 0;
  return (
    <section aria-labelledby="train-h" className="space-y-3 card">
      <h2 id="train-h" className="text-base font-semibold">Workouts over time</h2>
      {last && (
        <p className="text-sm">
          {`Last: ${last.title}, ${fmtDay(last.startAt)}${last.endAt ? `, ${Math.round((new Date(last.endAt).getTime() - new Date(last.startAt).getTime()) / 60_000)} min` : ''}${lastKg > 0 ? `, ${whole(lastKg)} kg lifted in total` : ''}.`}
        </p>
      )}
      <div>
        <p className="text-sm font-medium">Workouts a week</p>
        <ol className="mt-1 flex h-24 items-end gap-1" aria-label="Workouts a week, oldest first">
          {weeks.map((w, i) => (
            <li key={w.startKey} className="flex h-full flex-1 flex-col items-center justify-end text-xs">
              <span className="sr-only">{`Week of ${fmtDay(`${w.startKey}T12:00:00`)}: `}</span>
              <span>{w.count}</span>
              <span aria-hidden="true" className={`w-full rounded-t ${i === weeks.length - 1 ? 'bg-sky-400 dark:bg-sky-700' : 'bg-sky-700 dark:bg-sky-500'}`} style={{ height: `${(w.count / most) * 75}%` }} />
            </li>
          ))}
        </ol>
        <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">Eight weeks, Monday to Sunday. The last bar is this week, still going.</p>
      </div>
      {top.length > 0 && (
        <div>
          <p className="text-sm font-medium">Heaviest set, last four weeks</p>
          <ul className="mt-1 divide-y divide-slate-200 dark:divide-slate-800">
            {top.map((l) => (
              <li key={l.title} className="flex items-baseline justify-between gap-3 py-2 text-sm">
                <span>{l.title}</span>
                <span className="shrink-0 text-right">
                  <span className="font-semibold tabular-nums">{setText(l.now)}</span>
                  <span className="block text-xs text-slate-600 dark:text-slate-400">{l.before ? `${setText(l.before)} the four weeks before` : 'not done the four weeks before'}</span>
                </span>
              </li>
            ))}
          </ul>
          <p className="text-xs text-slate-600 dark:text-slate-400">{`The exercises you did in the most workouts over ${LIFT_DAYS} days. Warm-up sets and assisted exercises are left out.`}</p>
        </div>
      )}
    </section>
  );
}
