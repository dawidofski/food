import type { ReactNode } from 'react';
import { activityName, paceText } from '@/domain/activityKind';
import { volumeOf } from '@/domain/progress';
import { minutesOf, sessionsOf } from '@/domain/workoutEnergy';
import type { DayHealth } from '@/state/dayHealth';
import type { Activity, WorkoutSet } from '@/types/health';
import { fmtAmount } from '@/ui/components/NutrientBar';

const time = (iso: string): string => new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
const n1 = (n: number): string => n.toLocaleString('en-US', { maximumFractionDigits: 1 });

function setText(s: WorkoutSet): string {
  const parts = [
    ...(s.weightKg !== undefined && s.reps !== undefined ? [`${n1(s.weightKg)} kg × ${s.reps}`]
      : s.reps !== undefined ? [`${s.reps} reps`]
        : s.weightKg !== undefined ? [`${n1(s.weightKg)} kg`] : []),
    ...(s.distanceM !== undefined ? [`${n1(s.distanceM / 1000)} km`] : []),
    ...(s.durationS !== undefined ? [`${Math.floor(s.durationS / 60)}:${String(Math.round(s.durationS % 60)).padStart(2, '0')}`] : []),
  ];
  const kind = s.type === 'warmup' ? ' warm-up' : s.type === 'dropset' ? ' drop set' : s.type === 'failure' ? ' to failure' : '';
  return `${parts.join(', ') || 'done'}${kind}`;
}

/** Heart rate in words, for a workout or a walk: highest, average, and the minutes that were hard. */
const heartText = (h: Pick<Activity, 'avgHr' | 'maxHr' | 'hardMinutes'>): string[] => [
  ...(h.maxHr !== undefined ? [`heart rate up to ${h.maxHr}${h.avgHr !== undefined ? `, ${h.avgHr} on average` : ''}`] : h.avgHr !== undefined ? [`heart rate ${h.avgHr} on average`] : []),
  ...(h.hardMinutes !== undefined ? [h.hardMinutes > 0 ? `${h.hardMinutes} min hard` : 'none of it hard'] : []),
];

type Row = { at: string; node: ReactNode };

/**
 * The day's Hevy workouts, with their exercises on a tap, and the walks, runs and rides the phone or watch recorded.
 * Nothing at all on a day without any: a rest day is not a gap. A gym session both recorded is shown once, as Hevy's.
 */
export default function DayWorkouts({ health: held, weightKg }: { health: DayHealth; weightKg?: number }) {
  if (held.workouts.length === 0 && held.activities.length === 0) return null;

  const { energy: energyOf, heart: heartOf, others } = sessionsOf(held.workouts, held.activities, weightKg);
  const rows: Row[] = [
    ...held.workouts.map((w): Row => {
      const energy = energyOf.get(w.id);
      const minutes = minutesOf(w);
      const heart = heartOf.get(w.id);
      const bests = held.bests.get(w.id) ?? [];
      const volume = volumeOf(w);
      const sets = w.exercises.reduce((n, x) => n + x.sets.filter((s) => s.type !== 'warmup').length, 0);
      return {
        at: w.startAt,
        node: (
          <details data-testid="workout">
            <summary className="min-h-11 cursor-pointer py-2">
              <span className="font-medium">{w.title}</span>
              <span className="block text-sm">
                {[
                  time(w.startAt),
                  ...(minutes !== undefined ? [`${minutes} min`] : []),
                  `${sets} set${sets === 1 ? '' : 's'}`,
                  ...(volume > 0 ? [`${fmtAmount(volume)} kg lifted`] : []),
                  ...(energy ? [energy.from === 'recorded' ? `${fmtAmount(energy.kcal)} kcal` : `about ${fmtAmount(energy.kcal)} kcal`] : []),
                ].join(', ')}
              </span>
              {heart && <span className="block text-sm">{heartText(heart).join(', ').replace(/^h/, 'H')}</span>}
              {bests.length > 0 && (
                <span data-testid="records" className="mt-1 block text-sm font-medium">
                  {`${bests.length === 1 ? 'New record' : `${bests.length} new records`}: ${bests.map((b) => `${b.title} ${n1(b.kg)} kg × ${b.reps}, was ${n1(b.was)}`).join('; ')}`}
                </span>
              )}
            </summary>
            <ul className="space-y-1 pb-2 text-sm">
              {w.exercises.map((x, i) => (
                <li key={i}><span className="font-medium">{x.title}</span><span className="block text-slate-700 dark:text-slate-300">{x.sets.map(setText).join('; ')}</span></li>
              ))}
            </ul>
            {energy?.from === 'estimate' && (
              <p className="pb-2 text-xs text-slate-600 dark:text-slate-400">Hevy records no calories. This is an estimate from your weight and the time taken, at the usual rate for strength training. It is not added to the day’s burn.</p>
            )}
          </details>
        ),
      };
    }),
    ...others.map((a): Row => ({
      at: a.startAt,
      node: (
        <div data-testid="activity" className="py-2">
          <span className="font-medium">{activityName(a)}</span>
          <span className="block text-sm">
            {[
              time(a.startAt),
              ...(minutesOf(a) !== undefined ? [`${minutesOf(a)} min`] : []),
              ...(a.distanceM !== undefined ? [`${n1(a.distanceM / 1000)} km`] : []),
              ...(paceText(a) !== undefined ? [paceText(a)!] : []),
              ...(a.steps !== undefined ? [`${fmtAmount(a.steps)} steps`] : []),
              ...(a.kcal !== undefined ? [`${fmtAmount(a.kcal)} kcal`] : []),
            ].join(', ')}
          </span>
          {heartText(a).length > 0 && <span className="block text-sm">{heartText(a).join(', ').replace(/^h/, 'H')}</span>}
        </div>
      ),
    })),
  ].sort((a, b) => (a.at < b.at ? -1 : 1));

  return (
    <section aria-labelledby="moved-h">
      <h2 id="moved-h" className="sr-only">Workouts and walks</h2>
      <ul aria-label="Workouts" className="divide-y border-t border-slate-200 dark:border-slate-800 divide-slate-200 dark:divide-slate-800">
        {rows.map((r, i) => <li key={i}>{r.node}</li>)}
      </ul>
    </section>
  );
}
