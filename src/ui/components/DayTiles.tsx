import { useEffect, useState, type ReactNode } from 'react';
import { getHealthDay } from '@/data/db';
import { localDayKey } from '@/domain/dayBoundary';
import type { Targets } from '@/types/profile';
import type { HealthDay } from '@/types/health';
import { getGoals } from '@/state/goals';
import { hasHelper, lastHealthLink } from '@/state/healthLink';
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
  if (d.avgHr !== undefined) out.push(['Average heart rate', String(d.avgHr)]);
  if (d.maxHr !== undefined) out.push(['Highest heart rate', String(d.maxHr)]);
  if (d.hrvMs !== undefined) out.push(['Heart rate variability', `${d.hrvMs} ms`]);
  if (d.spo2Pct !== undefined) out.push(['Blood oxygen', `${one(d.spo2Pct)}%`]);
  if (d.systolic !== undefined && d.diastolic !== undefined) out.push(['Blood pressure', `${d.systolic}/${d.diastolic}`]);
  if (d.vo2max !== undefined) out.push(['VO₂ max', one(d.vo2max)]);
  if (d.bodyFatPct !== undefined) out.push(['Body fat', `${one(d.bodyFatPct)}%`]);
  return out;
}

/**
 * Steps, sleep and energy burned for the day, without anything to type. A figure nobody has is a dash, never a zero, and
 * the burn then shows the profile's own estimate and says so.
 */
export default function DayTiles({ dayKey, todayKey, targets, reloadToken = 0 }: { dayKey: string; todayKey: string; targets: Targets; reloadToken?: number }) {
  const [held, setHeld] = useState<{ key: string; day?: HealthDay } | null>(null);
  useEffect(() => {
    let live = true;
    getHealthDay(dayKey).then((day) => { if (live) setHeld({ key: dayKey, ...(day ? { day } : {}) }); }, () => undefined);
    return () => { live = false; };
  }, [dayKey, reloadToken]);
  if (held?.key !== dayKey) return null;
  const d = held.day ?? { date: dayKey };
  const goal = getGoals().stepsPerDay;
  const read = lastHealthLink();
  const readOn = read === null ? undefined : new Date(read);
  const clock = readOn?.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  const more = rest(d);
  /** Read on this very day, so its figures are only up to then. */
  const cut = readOn !== undefined && localDayKey(readOn) === dayKey;
  const lacking = [...(d.steps === undefined ? ['steps'] : []), ...(d.sleepMinutes === undefined && d.sleepScore === undefined ? ['sleep'] : [])];

  return (
    <section aria-label="Steps, sleep and energy burned" data-testid="day-tiles" className="space-y-2">
      <div className="grid grid-cols-3 gap-3">
        <Tile id="steps" label="Steps" main={d.steps === undefined ? '–' : fmtAmount(d.steps)}>
          {goal ? `of ${fmtAmount(goal)}` : undefined}
        </Tile>
        <Tile id="sleep" label="Sleep" main={d.sleepMinutes !== undefined ? hoursText(d.sleepMinutes).replace(' min', ' m') : d.sleepScore !== undefined ? `${fmtAmount(d.sleepScore)} of 100` : '–'}>
          {d.sleepMinutes !== undefined && d.sleepScore !== undefined
            ? `score ${fmtAmount(d.sleepScore)}`
            : d.deepMinutes !== undefined ? `${hoursText(d.deepMinutes)} deep` : undefined}
        </Tile>
        <Tile id="burned" label="Burned" main={`${d.energyBurnedKcal === undefined ? '~' : ''}${fmtAmount(d.energyBurnedKcal ?? targets.maintenanceKcal)}`}>
          {d.energyBurnedKcal !== undefined ? 'kcal' : `kcal a day, ${targets.basis.expenditure === 'reported' ? 'your recent average' : 'estimated'}`}
          {d.activeKcal !== undefined && `, ${fmtAmount(d.activeKcal)} from moving`}
        </Tile>
      </div>
      {cut && <p className="text-xs text-slate-600 dark:text-slate-400">{`Read at ${clock}.${lacking.length > 0 ? ` Samsung Health had shared no ${lacking.join(' or ')} for this day by then.` : ''}`}</p>}
      {lacking.length > 0 && dayKey === todayKey && !cut && (
        <p data-testid="health-hint" className="text-xs text-slate-600 dark:text-slate-400">
          {hasHelper()
            ? `Nothing read yet today${readOn ? `; last read ${readOn.toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}` : ''}.${isApp() ? '' : ' Opening the Food Diary Health app fills these in.'}`
            : isApp() ? 'These fill in from Samsung Health. Connect it in Settings.' : 'These fill in from Samsung Health. Open the Food Diary Health app once and answer Yes to its question here.'}
        </p>
      )}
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
