import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { allWorkouts, entriesBetween, getProfile } from '@/data/db';
import { healthDaysBetween } from '@/data/healthDays';
import { loadReportedEnergy } from '@/data/reportedEnergy';
import { lastNDayKeys, localDayKey, localDayRange } from '@/domain/dayBoundary';
import { LIFT_DAYS, average, lifts, proteinDays, targetNeeds, volumeOf, weekSoFar, weightProgress, workoutWeeks } from '@/domain/progress';
import { computeTargets } from '@/domain/targets';
import { dayTotals } from '@/domain/totals';
import { weightTrend } from '@/domain/weightTrend';
import { lastHealthLink } from '@/state/healthLink';
import { getGoals, setGoals, type Goals as GoalSet } from '@/state/goals';
import type { DiaryEntry } from '@/types/diary';
import type { HealthDay, Workout, WorkoutSet } from '@/types/health';
import type { Profile } from '@/types/profile';
import HealthConnectSource from '@/ui/components/HealthConnectSource';
import HevySource from '@/ui/components/HevySource';
import SamsungSource from '@/ui/components/SamsungSource';
import { fmtDay, hoursText } from '@/ui/format';
import { WeightForm } from './WeightView';

const card = 'space-y-3 rounded-xl border border-slate-300 dark:border-slate-700 p-4';
const field = 'min-h-12 w-full rounded-lg border border-slate-400 dark:border-slate-500 bg-white dark:bg-slate-950 px-3 text-base';
const whole = (n: number): string => Math.round(n).toLocaleString('en-US');
const plural = (n: number, one: string): string => `${n} ${one}${n === 1 ? '' : 's'}`;

type Data = { profile: Profile | null; entries: DiaryEntry[]; health: HealthDay[]; workouts: Workout[]; proteinG: number; generic: boolean };

/** What the person is working towards, and how far along they are. Only what was logged or read in; a gap is shown as a gap. */
export default function Goals({ reloadToken = 0, onBroughtIn }: { reloadToken?: number; /** Told when figures or workouts were brought in here. */ onBroughtIn?: () => void }) {
  const [data, setData] = useState<Data | null>(null);
  const [failed, setFailed] = useState(false);
  const [goals, setGoalsShown] = useState<GoalSet>(getGoals);
  const [reload, setReload] = useState(0);
  const again = () => setReload((n) => n + 1);
  const onChanged = () => { again(); onBroughtIn?.(); };
  const now = new Date();
  const today = localDayKey(now);
  const week = weekSoFar(now);
  /** The seven days before today: today's steps are not finished, and its sleep may not be in yet. */
  const lastWeek = lastNDayKeys(now, 8).slice(0, 7);

  useEffect(() => {
    let live = true;
    const at = new Date();
    const keys = weekSoFar(at);
    const back = lastNDayKeys(at, 8);
    void (async () => {
      try {
        const [profile, entries, health, workouts, reported] = await Promise.all([
          getProfile(),
          entriesBetween(localDayRange(keys[0]!).fromISO, localDayRange(keys[keys.length - 1]!).toISO),
          healthDaysBetween(back[0]!, back[7]!),
          allWorkouts(),
          loadReportedEnergy(at),
        ]);
        const t = computeTargets(profile, at, reported?.kcal);
        if (live) { setData({ profile, entries, health, workouts, proteinG: t.proteinG, generic: t.isGeneric }); setFailed(false); }
      } catch {
        if (live) setFailed(true);
      }
    })();
    return () => { live = false; };
  }, [reload, reloadToken]);

  if (failed) return <main className="mx-auto min-h-screen w-full max-w-xl p-4"><h1 className="text-xl font-semibold">Goals</h1><p role="alert">Your data could not be read.</p></main>;
  if (!data) return <main className="mx-auto min-h-screen w-full max-w-xl p-4"><h1 className="text-xl font-semibold">Goals</h1><p>Loading…</p></main>;

  const totals = week.map((k) => dayTotals(data.entries, k));
  const logged = totals.filter((d) => d.entryCount > 0).length;
  const protein = proteinDays(totals, data.proteinG);
  const past = data.health.filter((d) => lastWeek.includes(d.date));
  // The helper last read that day while it was still going, so its count is not the whole day's. It is completed the next time.
  const readAt = lastHealthLink();
  const partDay = past.find((d) => d.steps !== undefined && readAt !== null && d.date === localDayKey(new Date(readAt)));
  const counted = past.filter((d) => d !== partDay);
  const steps = average(counted, 'steps');
  // Last night's score belongs to today and is final once it is there.
  const nights = data.health.filter((d) => d.date !== lastWeek[0]);
  const sleep = average(nights, 'sleepScore');
  const asleep = average(nights, 'sleepMinutes');
  const weeks = workoutWeeks(data.workouts, now);
  const thisWeek = weeks[weeks.length - 1]!;

  return (
    <main className="mx-auto min-h-screen w-full max-w-xl space-y-4 p-4">
      <h1 className="text-xl font-semibold">Goals</h1>

      <WeightCard profile={data.profile} goals={goals} now={now} today={today} onSaved={again} />

      <section aria-labelledby="week-h" className={card}>
        <h2 id="week-h" className="text-lg font-semibold">This week</h2>
        <Row
          label="Workouts"
          text={goals.workoutsPerWeek ? `${thisWeek.count} of ${goals.workoutsPerWeek}` : String(thisWeek.count)}
          {...(goals.workoutsPerWeek ? { share: thisWeek.count / goals.workoutsPerWeek } : {})}
        >
          {data.workouts.length === 0 ? 'Connect Hevy below to fill this in.' : undefined}
        </Row>
        <Row label={`Protein, ${whole(data.proteinG)} g a day`} text={`${plural(protein.reached, 'day')} reached`} share={protein.reached / week.length}>
          {`${week.length === 1 ? 'The week has just started' : `${week.length} days so far, today included`}.${protein.unknown > 0 ? ` On ${plural(protein.unknown, 'day')} the protein in some foods is not known.` : ''}${data.generic ? ' This target is a general adult’s; fill in your profile in Settings for your own.' : ''}`}
        </Row>
        <Row label="Days with food logged" text={`${logged} of ${week.length}`} share={logged / week.length} />
      </section>

      <section aria-labelledby="body-h" className={card}>
        <h2 id="body-h" className="text-lg font-semibold">Last seven days</h2>
        <Row
          label="Steps a day"
          text={steps ? `${whole(steps.mean)}${goals.stepsPerDay ? ` of ${whole(goals.stepsPerDay)}` : ''}` : 'None recorded'}
          {...(steps && goals.stepsPerDay ? { share: steps.mean / goals.stepsPerDay } : {})}
        >
          {steps ? `Average of the ${plural(steps.days, 'day')} with a count, today left out.${goals.stepsPerDay ? ` Goal reached on ${counted.filter((d) => (d.steps ?? 0) >= goals.stepsPerDay!).length}.` : ''}` : undefined}
          {partDay && ` ${fmtDay(`${partDay.date}T12:00:00`)} is left out because it was read before the day was over. It is added the next time Samsung Health is read.`}
        </Row>
        {(asleep || !sleep) && (
          <Row label="Sleep a night" text={asleep ? hoursText(asleep.mean) : 'None recorded'}>
            {asleep ? `Average of ${plural(asleep.days, 'night')}.` : undefined}
          </Row>
        )}
        {sleep && (
          <Row label="Sleep score" text={`${whole(sleep.mean)} of 100`} share={sleep.mean / 100}>
            {`Average of ${plural(sleep.days, 'night')}, as Samsung scores it.`}
          </Row>
        )}
      </section>

      {data.workouts.length > 0 && <Training workouts={data.workouts} weeks={weeks} now={now} goal={goals.workoutsPerWeek} />}

      <GoalForm goals={goals} profile={data.profile} today={today} onSaved={(g) => setGoalsShown(g)} />

      <section aria-labelledby="from-h" className="space-y-3">
        <h2 id="from-h" className="text-lg font-semibold">Where the numbers come from</h2>
        <HealthConnectSource />
        <HevySource onChanged={onChanged} />
        <SamsungSource onChanged={onChanged} />
      </section>
    </main>
  );
}

function Row({ label, text, share, children }: { label: string; text: string; share?: number; children?: ReactNode }) {
  return (
    <div>
      <div className="flex items-baseline justify-between gap-3">
        <span className="text-base">{label}</span>
        <span className="text-base font-semibold tabular-nums">{text}</span>
      </div>
      {share !== undefined && <Bar share={share} />}
      {children && <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">{children}</p>}
    </div>
  );
}

/** Decoration beside figures already written out, so it is hidden from a screen reader. */
function Bar({ share }: { share: number }) {
  const pct = Math.min(100, Math.max(0, share * 100));
  return (
    <div aria-hidden="true" className="mt-1 h-2 rounded-full bg-slate-200 dark:bg-slate-800">
      <div className={`h-2 rounded-full ${pct >= 100 ? 'bg-emerald-700 dark:bg-emerald-500' : 'bg-sky-700 dark:bg-sky-500'}`} style={{ width: `${pct}%` }} />
    </div>
  );
}

const latestOf = (p: Profile | null) => [...(p?.weightLog ?? [])].sort((a, b) => (a.date < b.date ? -1 : 1)).pop();

function WeightCard({ profile, goals, now, today, onSaved }: { profile: Profile | null; goals: GoalSet; now: Date; today: string; onSaved: () => void }) {
  const latest = latestOf(profile);
  const trend = weightTrend(profile?.weightLog ?? [], now);
  const g = goals.weight;
  const p = g && latest ? weightProgress(g.startKg, g.targetKg, latest.kg, trend) : null;
  const hold = g !== undefined && g.startKg === g.targetKg;
  const rate = trend.kind === 'losing' || trend.kind === 'gaining' ? `${trend.kind === 'losing' ? 'Down' : 'Up'} ${Math.abs(trend.kgPerWeek).toFixed(2)} kg a week by your scale.` : trend.kind === 'holding' ? 'Holding steady by your scale.' : null;
  return (
    <section aria-labelledby="w-h" className={card} data-testid="weight-goal">
      <h2 id="w-h" className="text-lg font-semibold">Weight</h2>
      {latest ? (
        <>
          <div className="flex items-end justify-between gap-3">
            <p><span className="text-3xl font-bold tabular-nums">{latest.kg.toFixed(1)}</span> kg</p>
            <p className="text-right text-base font-semibold">{!g ? 'No target set' : p!.reached ? (hold ? 'On target' : 'Target reached') : `${p!.leftKg.toFixed(1)} kg ${hold ? 'off target' : 'to go'}`}</p>
          </div>
          {g && p && (
            <>
              {!hold && <Bar share={p.share} />}
              <p className="flex justify-between text-xs text-slate-600 dark:text-slate-400"><span>{`${g.startKg.toFixed(1)} kg at the start`}</span><span>{`target ${g.targetKg.toFixed(1)} kg`}</span></p>
            </>
          )}
          <p className="text-sm">
            {[
              rate ?? 'Not enough recent weigh-ins to say which way it is going.',
              p?.weeks !== undefined ? `At that rate, about ${plural(p.weeks, 'week')} to go.` : '',
              p?.away ? 'That is away from your target.' : '',
            ].filter(Boolean).join(' ')}
          </p>
          <p className="text-xs text-slate-600 dark:text-slate-400">{`Last weighed ${fmtDay(`${latest.date}T12:00:00`)}.`}</p>
        </>
      ) : (
        <p className="text-sm">{profile ? 'No weight yet. Add one, or bring it in from Samsung Health below.' : 'No weight yet.'}</p>
      )}
      <WeightForm profile={profile} today={today} onSaved={onSaved} />
    </section>
  );
}

const setText = (s: WorkoutSet): string => (s.weightKg ? `${Math.round(s.weightKg * 10) / 10} kg × ${s.reps}` : `${s.reps} reps`);

function Training({ workouts, weeks, now, goal }: { workouts: Workout[]; weeks: ReturnType<typeof workoutWeeks>; now: Date; goal: number | undefined }) {
  const most = Math.max(goal ?? 0, 1, ...weeks.map((w) => w.count));
  const top = lifts(workouts, now);
  const last = [...workouts].filter((w) => new Date(w.startAt) <= now).sort((a, b) => (a.startAt < b.startAt ? 1 : -1))[0];
  const lastKg = last ? volumeOf(last) : 0;
  return (
    <section aria-labelledby="train-h" className={card}>
      <h2 id="train-h" className="text-lg font-semibold">Training</h2>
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

const numberIn = (s: string): number | null => (s.trim() === '' ? null : Number(s.trim().replace(',', '.')));

function GoalForm({ goals, profile, today, onSaved }: { goals: GoalSet; profile: Profile | null; today: string; onSaved: (g: GoalSet) => void }) {
  const [kg, setKg] = useState(goals.weight ? String(goals.weight.targetKg) : '');
  const [perWeek, setPerWeek] = useState(goals.workoutsPerWeek ? String(goals.workoutsPerWeek) : '');
  const [steps, setSteps] = useState(goals.stepsPerDay ? String(goals.stepsPerDay) : '');
  const [note, setNote] = useState<{ bad: boolean; text: string } | null>(null);
  const latest = latestOf(profile);

  const save = (e: FormEvent) => {
    e.preventDefault();
    const target = numberIn(kg);
    const w = numberIn(perWeek);
    const s = numberIn(steps);
    const bad = (text: string) => setNote({ bad: true, text });
    if (target !== null && !(target >= 20 && target <= 400)) return bad('A target weight is a number of kilograms between 20 and 400.');
    if (target !== null && !latest) return bad('Add your weight above first, so there is somewhere to start from.');
    if (w !== null && !(Number.isInteger(w) && w >= 1 && w <= 14)) return bad('Workouts a week is a whole number from 1 to 14.');
    if (s !== null && !(s >= 100 && s <= 100_000)) return bad('Steps a day is a number from 100 to 100000.');
    const next: GoalSet = {
      // The start stays where it was while the target is unchanged; a new target starts from today's weight.
      ...(target !== null && latest
        ? { weight: goals.weight?.targetKg === target ? goals.weight : { targetKg: target, startKg: latest.kg, startDate: today } } : {}),
      ...(w !== null ? { workoutsPerWeek: w } : {}),
      ...(s !== null ? { stepsPerDay: Math.round(s) } : {}),
    };
    try {
      setGoals(next);
    } catch {
      return bad('That could not be saved: this browser is not allowing local storage.');
    }
    onSaved(next);
    setNote({ bad: false, text: 'Saved.' });
  };

  const w = goals.weight;
  const want = w && latest ? targetNeeds(w.startKg, w.targetKg, latest.kg) : null;
  const plan = profile?.goal?.kind;
  const bmi = w && profile?.heightCm ? w.targetKg / (profile.heightCm / 100) ** 2 : undefined;

  return (
    <form onSubmit={save} className={card} aria-labelledby="set-h">
      <h2 id="set-h" className="text-lg font-semibold">What you are working towards</h2>
      <div>
        <label htmlFor="goal-kg" className="block text-sm font-medium">Target weight (kg)</label>
        <input id="goal-kg" inputMode="decimal" value={kg} onChange={(e) => setKg(e.target.value)} className={field} />
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div>
          <label htmlFor="goal-week" className="block text-sm font-medium">Workouts a week</label>
          <input id="goal-week" inputMode="numeric" value={perWeek} onChange={(e) => setPerWeek(e.target.value)} className={field} />
        </div>
        <div>
          <label htmlFor="goal-steps" className="block text-sm font-medium">Steps a day</label>
          <input id="goal-steps" inputMode="numeric" value={steps} onChange={(e) => setSteps(e.target.value)} className={field} />
        </div>
      </div>
      {bmi !== undefined && bmi < 18.5 && (
        <p data-testid="low-target" className="text-sm text-amber-900 dark:text-amber-200">{`That target is a BMI of ${bmi.toFixed(1)}. The World Health Organization counts under 18.5 as underweight for adults.`}</p>
      )}
      {want === 'hold' && (plan === 'lose' || plan === 'gain') && (
        <p data-testid="plan-differs" className="text-sm">{`You are at your target, but your daily calories are still set to ${plan} weight. Change that in Settings, under your profile.`}</p>
      )}
      {want && want !== 'hold' && plan !== want && (
        <p data-testid="plan-differs" className="text-sm">
          {`Your daily calories do not follow this target yet: your profile ${plan ? `is set to ${plan === 'hold' ? 'hold your weight' : `${plan} weight`}` : 'has no weight goal'}. Change it in Settings, under your profile.`}
        </p>
      )}
      <button type="submit" className="min-h-12 w-full rounded-lg bg-slate-900 dark:bg-slate-100 px-4 text-base font-semibold text-white dark:text-slate-900">Save goals</button>
      {note && <p role={note.bad ? 'alert' : 'status'} className="text-sm">{note.text}</p>}
    </form>
  );
}
