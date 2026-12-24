import type { ReactNode } from 'react';
import { localDayKey } from '@/domain/dayBoundary';
import { volumeOf } from '@/domain/progress';
import { minutesOf } from '@/domain/workoutEnergy';
import type { Targets } from '@/types/profile';
import type { HealthDay } from '@/types/health';
import type { DayHealth } from '@/state/dayHealth';
import { getGoals } from '@/state/goals';
import { hasHelper, lastHealthLink, whyNoSleep } from '@/state/healthLink';
import { isApp } from '@/state/native';
import { fmtAmount } from '@/ui/components/NutrientBar';
import { hoursText } from '@/ui/format';

function Tile({ id, label, main, children }: { id: string; label: string; main: string; children?: ReactNode }) {
  return (
    <div data-testid={`tile-${id}`} className="min-w-0">
      <p className="text-xs text-slate-600 dark:text-slate-400">{label}</p>
      <p className="figure text-xl leading-tight">{main}</p>
      {children && <p className="text-xs text-slate-600 dark:text-slate-400">{children}</p>}
    </div>
  );
}

const one = (n: number): string => n.toLocaleString('en-US', { maximumFractionDigits: 1 });

/** Everything else a day may carry, each only when it was brought in. */
function rest(d: HealthDay): [string, string][] {
  const out: [string, string][] = [];
  if (d.distanceM !== undefined) out.push(['Distance', `${one(d.distanceM / 1000)} km`]);
  if (d.floors !== undefined) out.push(['Floors climbed', fmtAmount(d.floors)]);
  if (d.restingHr !== undefined) out.push(['Resting heart rate', String(d.restingHr)]);
  if (d.sleepHr !== undefined) out.push(['Heart rate asleep', String(d.sleepHr)]);
  if (d.avgHr !== undefined) out.push(['Average heart rate', String(d.avgHr)]);
  if (d.maxHr !== undefined) out.push(['Highest heart rate', String(d.maxHr)]);
  if (d.hrvMs !== undefined) out.push(['Heart rate variability', `${d.hrvMs} ms`]);
  if (d.spo2Pct !== undefined) out.push(['Blood oxygen', `${one(d.spo2Pct)}%`]);
  if (d.systolic !== undefined && d.diastolic !== undefined) out.push(['Blood pressure', `${d.systolic}/${d.diastolic}`]);
  if (d.vo2max !== undefined) out.push(['VO₂ max', one(d.vo2max)]);
  if (d.bodyFatPct !== undefined) out.push(['Body fat', `${one(d.bodyFatPct)}%`]);
  return out;
}

const readAt = (): Date | undefined => { const t = lastHealthLink(); return t === null ? undefined : new Date(t); };

/** Why a day has no steps or no night yet, or nothing when there is nothing to say. */
function healthHint(health: DayHealth, todayKey: string): string | undefined {
  const d = health.day;
  // Today's missing night has a card of its own in the app, which knows why.
  const saidElsewhere = isApp() && health.key === todayKey && whyNoSleep() !== null;
  const lacking = [...(d?.steps === undefined ? ['steps'] : []), ...(!saidElsewhere && d?.sleepMinutes === undefined && d?.sleepScore === undefined ? ['sleep'] : [])];
  if (lacking.length === 0) return undefined;
  const at = readAt();
  // Read on this very day, so its figures are only up to then.
  if (at && localDayKey(at) === health.key) return `Samsung Health had shared no ${lacking.join(' or ')} for this day by ${at.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}.`;
  if (health.key !== todayKey) return undefined;
  return hasHelper()
    ? `Nothing read yet today${at ? `; last read ${at.toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}` : ''}.${isApp() ? '' : ' Opening the Food Diary Health app fills these in.'}`
    : isApp() ? 'Steps and sleep fill in from Samsung Health. Connect it in Settings.' : 'Steps and sleep fill in from Samsung Health. Open the Food Diary Health app once and answer Yes to its question here.';
}

/**
 * Steps, energy burned and training for the day, without anything to type. A figure nobody has is a dash, never a zero,
 * and the burn then shows the profile's own estimate and says so.
 */
export default function DayTiles({ health, todayKey, targets }: { health: DayHealth; todayKey: string; targets: Targets }) {
  const d = health.day ?? { date: health.key };
  const goal = getGoals().stepsPerDay;
  const more = rest(d);
  const hint = healthHint(health, todayKey);
  const { workouts, bests } = health;
  const minutes = workouts.reduce((n, w) => n + (minutesOf(w) ?? 0), 0);
  const kg = workouts.reduce((n, w) => n + volumeOf(w), 0);
  const records = workouts.reduce((n, w) => n + (bests.get(w.id)?.length ?? 0), 0);

  return (
    <section aria-label="Steps, energy burned and training" data-testid="day-tiles" className="space-y-2">
      <div className="grid grid-cols-3 gap-3">
        <Tile id="steps" label="Steps" main={d.steps === undefined ? '–' : fmtAmount(d.steps)}>
          {goal ? `of ${fmtAmount(goal)}` : undefined}
        </Tile>
        <Tile id="burned" label="Burned" main={`${d.energyBurnedKcal === undefined ? '~' : ''}${fmtAmount(d.energyBurnedKcal ?? targets.maintenanceKcal)}`}>
          {d.energyBurnedKcal !== undefined ? 'kcal' : `kcal a day, ${targets.basis.expenditure === 'reported' ? 'your recent average' : 'estimated'}`}
          {d.activeKcal !== undefined && `, ${fmtAmount(d.activeKcal)} from moving`}
        </Tile>
        {workouts.length > 0 ? (
          <Tile id="trained" label={workouts.length === 1 ? 'Workout' : `${workouts.length} workouts`} main={minutes > 0 ? hoursText(minutes).replace(' min', ' m') : 'Done'}>
            {[...(kg > 0 ? [`${fmtAmount(kg)} kg lifted`] : []), ...(records > 0 ? [`${records} ${records === 1 ? 'record' : 'records'}`] : [])].join(', ')}
          </Tile>
        ) : d.distanceM !== undefined && <Tile id="distance" label="Distance" main={`${one(d.distanceM / 1000)} km`} />}
      </div>
      {hint && <p data-testid="health-hint" className="text-xs text-slate-600 dark:text-slate-400">{hint}</p>}
      {more.length > 0 && (
        <details data-testid="more-health">
          <summary className="min-h-11 cursor-pointer py-3 text-sm">Heart rate, distance and more</summary>
          <dl className="space-y-1 pb-2 text-sm">
            {more.map(([label, value]) => <div key={label} className="flex justify-between gap-3"><dt>{label}</dt><dd className="font-semibold tabular-nums">{value}</dd></div>)}
          </dl>
        </details>
      )}
    </section>
  );
}
