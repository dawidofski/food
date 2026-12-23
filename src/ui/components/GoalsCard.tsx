import { useState, type ReactNode } from 'react';
import { average, latestWeight, proteinDays, weekSoFar, weightProgress, workoutWeeks } from '@/domain/progress';
import { lastNDayKeys, localDayKey } from '@/domain/dayBoundary';
import { dayTotals } from '@/domain/totals';
import { weightTrend } from '@/domain/weightTrend';
import { getGoals, type Goals as GoalSet } from '@/state/goals';
import { lastHealthLink } from '@/state/healthLink';
import type { DiaryEntry } from '@/types/diary';
import type { HealthDay, Workout } from '@/types/health';
import type { Profile, Targets } from '@/types/profile';
import GoalForm from '@/ui/components/GoalForm';
import { fmtDay } from '@/ui/format';

const whole = (n: number): string => Math.round(n).toLocaleString('en-US');
const plural = (n: number, one: string): string => `${n} ${one}${n === 1 ? '' : 's'}`;

/** What the person is working towards and how far along they are. Only what was logged or read in; a gap is shown as a gap. */
export default function GoalsCard({ profile, entries, health, workouts, targets, now, onWeight, onConnect, onChanged }: {
  profile: Profile | null;
  entries: DiaryEntry[];
  health: HealthDay[];
  workouts: Workout[];
  targets: Targets;
  now: Date;
  onWeight?: () => void;
  /** Opens Settings, where Hevy and Samsung Health are connected. */
  onConnect?: () => void;
  onChanged?: () => void;
}) {
  const [goals, setShown] = useState<GoalSet>(getGoals);
  const today = localDayKey(now);
  const week = weekSoFar(now);
  const totals = week.map((k) => dayTotals(entries, k));
  const logged = totals.filter((d) => d.entryCount > 0).length;
  const protein = proteinDays(totals, targets.proteinG);

  /** The seven days before today: today's steps are not finished. */
  const lastWeek = lastNDayKeys(now, 8).slice(0, 7);
  const past = health.filter((d) => lastWeek.includes(d.date));
  // Read while that day was still going, so its count is not the whole day's. It is completed the next time.
  const readAt = lastHealthLink();
  const partDay = past.find((d) => d.steps !== undefined && readAt !== null && d.date === localDayKey(new Date(readAt)));
  const counted = past.filter((d) => d !== partDay);
  const steps = average(counted, 'steps');

  const weeks = workoutWeeks(workouts, now);
  const done = weeks[weeks.length - 1]!.count;

  const latest = latestWeight(profile);
  const w = goals.weight;
  const p = w && latest ? weightProgress(w.startKg, w.targetKg, latest.kg, weightTrend(profile?.weightLog ?? [], now)) : null;
  const hold = w !== undefined && w.startKg === w.targetKg;
  const any = w !== undefined || goals.workoutsPerWeek !== undefined || goals.stepsPerDay !== undefined;

  const notes = [
    protein.unknown > 0 ? `On ${plural(protein.unknown, 'day')} the protein in some foods is not known.` : '',
    targets.isGeneric ? 'The protein target is a general adult’s; fill in your profile in Settings for your own.' : '',
    partDay ? `Steps leave out ${fmtDay(`${partDay.date}T12:00:00`)}, which was read before the day was over.` : '',
    `Food was logged on ${logged} of ${plural(week.length, 'day')} this week.`,
  ].filter(Boolean);

  return (
    <section aria-labelledby="goals-h" data-testid="goals" className="space-y-4 card">
      <h2 id="goals-h" className="text-base font-semibold">What you are working towards</h2>
      <Goal
        id="weight"
        label="Weight"
        text={!latest ? 'No weight yet' : !p ? `${latest.kg.toFixed(1)} kg` : p.reached ? (hold ? 'On target' : 'Target reached') : `${p.leftKg.toFixed(1)} kg ${hold ? 'off target' : 'to go'}`}
        {...(p && !hold ? { share: p.share } : {})}
      >
        {latest && w ? `${latest.kg.toFixed(1)} kg on ${fmtDay(`${latest.date}T12:00:00`)}, target ${w.targetKg.toFixed(1)} kg.${p?.weeks !== undefined ? ` About ${plural(p.weeks, 'week')} at the rate your scale shows.` : ''}${p?.away ? ' Your weight is moving away from it.' : ''}` : undefined}
        {onWeight && <button type="button" onClick={onWeight} className="-my-2 min-h-11 underline">{latest ? 'Weigh in' : 'Add your weight'}</button>}
      </Goal>
      <Goal id="workouts" label="Workouts this week" text={goals.workoutsPerWeek ? `${done} of ${goals.workoutsPerWeek}` : String(done)} {...(goals.workoutsPerWeek ? { share: done / goals.workoutsPerWeek } : {})}>
        {workouts.length === 0 && (onConnect
          ? <button type="button" onClick={onConnect} className="-my-2 min-h-11 underline">Connect Hevy in Settings to fill this in</button>
          : 'Connect Hevy in Settings to fill this in.')}
      </Goal>
      <Goal id="steps" label="Steps a day" text={steps ? `${whole(steps.mean)}${goals.stepsPerDay ? ` of ${whole(goals.stepsPerDay)}` : ''}` : 'None recorded'} {...(steps && goals.stepsPerDay ? { share: steps.mean / goals.stepsPerDay } : {})}>
        {steps && `Average of the ${plural(steps.days, 'day')} with a count in the last seven.`}
      </Goal>
      <Goal id="protein" label={`Protein, ${whole(targets.proteinG)} g a day`} text={`${protein.reached} of ${plural(week.length, 'day')}`} share={protein.reached / week.length} />
      <p className="text-xs text-slate-600 dark:text-slate-400">{notes.join(' ')}</p>
      <details className="border-t border-slate-200 dark:border-slate-800">
        <summary className="min-h-11 cursor-pointer pb-1 pt-3 text-sm font-medium">{any ? 'Change your goals' : 'Set your goals'}</summary>
        <div className="pt-2"><GoalForm goals={goals} profile={profile} today={today} onSaved={(g) => { setShown(g); onChanged?.(); }} /></div>
      </details>
    </section>
  );
}

function Goal({ id, label, text, share, children }: { id: string; label: string; text: string; share?: number; children?: ReactNode }) {
  return (
    <div data-testid={`goal-${id}`}>
      <p className="flex items-baseline justify-between gap-3">
        <span className="text-sm">{label}</span>
        <span className="font-semibold tabular-nums">{text}</span>
      </p>
      {share !== undefined && <GoalBar share={share} />}
      {children && <div className="mt-1 flex flex-wrap items-center gap-x-2 text-xs text-slate-600 dark:text-slate-400">{children}</div>}
    </div>
  );
}

/** Decoration beside figures already written out, so it is hidden from a screen reader. */
export function GoalBar({ share }: { share: number }) {
  const pct = Math.min(100, Math.max(0, share * 100));
  return (
    <div aria-hidden="true" className="mt-1.5 h-2.5 overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
      <div className={`h-full rounded-full ${pct >= 100 ? 'bg-emerald-700 dark:bg-emerald-500' : 'bg-sky-700 dark:bg-sky-500'}`} style={{ width: `${pct}%` }} />
    </div>
  );
}
