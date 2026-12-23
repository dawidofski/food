import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { entriesBetween, getProfile } from '@/data/db';
import { healthDaysBetween } from '@/data/healthDays';
import { loadReportedEnergy } from '@/data/reportedEnergy';
import { bmiBand, bmiOf, pressureBand, waistBand } from '@/domain/bodyBands';
import { localDayKey, localDayRange } from '@/domain/dayBoundary';
import { highestHeartRate } from '@/domain/heart';
import { sleepPoints, exercisePoints, type DayPartId } from '@/domain/healthScore';
import { averageFood, averageHealth, byDay, periodKeys, wellLogged, type Average } from '@/domain/overview';
import { latestWeight, weightProgress } from '@/domain/progress';
import { ageOn, BODY_FAT_PCT_PLAUSIBLE, computeTargets } from '@/domain/targets';
import { dayTotals, type DayTotals } from '@/domain/totals';
import { weightTrend } from '@/domain/weightTrend';
import { loadDayHealths, type DayHealth } from '@/state/dayHealth';
import { getGoals } from '@/state/goals';
import { saveProfileEdit } from '@/state/healthImport';
import { lastHealthLink } from '@/state/healthLink';
import { loadRewards, scoresOf } from '@/state/rewards';
import type { HealthDay, HealthFigure } from '@/types/health';
import type { NutrientKey } from '@/types/nutrients';
import type { Profile, Targets } from '@/types/profile';
import DayBars from '@/ui/components/DayBars';
import { fmtAmount } from '@/ui/components/NutrientBar';
import { DAY_PART } from '@/ui/components/ScoreLine';
import { bedText, clockText, fmtDay, hoursText } from '@/ui/format';
import { parseNumber } from './FirstRun';

/** Four weeks: long enough to be how someone is, short enough to be now. */
const DAYS = 28;
const muted = 'text-xs text-slate-600 dark:text-slate-400';

type Data = {
  profile: Profile | null;
  targets: Targets;
  days: { h: DayHealth; food?: number }[];
  health: HealthDay[];
  now: string[];
  before: string[];
  eaten: DayTotals[];
};

async function load(at: Date): Promise<Data> {
  const { now, before } = periodKeys(at, DAYS);
  const today = localDayKey(at);
  const [profile, health, entries, reported, rewards, days] = await Promise.all([
    getProfile(), healthDaysBetween(before[0]!, today), entriesBetween(localDayRange(now[0]!).fromISO, localDayRange(now[now.length - 1]!).toISO), loadReportedEnergy(at), loadRewards(at), loadDayHealths(now),
  ]);
  const targets = computeTargets(profile, at, reported?.kcal);
  const given = scoresOf(rewards);
  const grouped = byDay(entries);
  return {
    profile, targets, health, now, before,
    days: days.map((h) => { const food = given.get(h.key); return { h, ...(food !== undefined ? { food } : {}) }; }),
    eaten: now.map((k) => dayTotals(grouped.get(k) ?? [], k)).filter((d) => wellLogged(d, targets.maintenanceKcal)),
  };
}

const mean = (v: readonly number[]): number | undefined => (v.length === 0 ? undefined : v.reduce((a, b) => a + b, 0) / v.length);

function Card({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section aria-labelledby={`${id}-h`} data-testid={`profile-${id}`} className="space-y-1 card">
      <h2 id={`${id}-h`} className="text-base font-semibold">{title}</h2>
      {children}
    </section>
  );
}
/** To one decimal, for measures where it matters. */
const one = (n: number): string => n.toLocaleString('en-US', { maximumFractionDigits: 1 });
const sentence = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);
function Row({ label, value, note }: { label: string; value: string; note?: string | undefined }) {
  return (
    <div className="border-t border-slate-200 py-2 text-sm first:border-0 dark:border-slate-800">
      <p className="flex items-baseline justify-between gap-3"><span>{label}</span><span className="shrink-0 font-semibold tabular-nums">{value}</span></p>
      {note && <p className={muted}>{sentence(note)}</p>}
    </div>
  );
}

/** Everything known about how the person is doing, on one page: their scores, body, heart, sleep, movement and food against their goals. */
export default function HealthProfile({ now = () => new Date(), reloadToken = 0, onWeight, onSettings }: { now?: () => Date; reloadToken?: number; onWeight?: () => void; onSettings?: () => void }) {
  const [data, setData] = useState<Data | null>(null);
  const [failed, setFailed] = useState(false);
  const at = now();
  const today = localDayKey(at);
  useEffect(() => {
    let live = true;
    load(now()).then((d) => { if (live) { setData(d); setFailed(false); } }, () => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [reloadToken, today]); // eslint-disable-line react-hooks/exhaustive-deps

  const frame = (body: ReactNode) => <main className="mx-auto min-h-screen w-full max-w-xl space-y-4 p-4"><h1 className="sr-only">Health profile</h1>{body}</main>;
  if (failed) return frame(<p role="alert">Your data could not be read, so nothing is shown here. Nothing has been lost.</p>);
  if (!data) return frame(<p>Loading…</p>);

  const { profile: p, targets, health, days, eaten } = data;
  const goals = getGoals();
  const muscular = p?.build === 'muscular';
  // Steps go on counting through the day, so one last read before it ended is not a whole day.
  const readAt = lastHealthLink();
  const whole = readAt === null ? health : health.filter((d) => d.date !== localDayKey(new Date(readAt)));
  const of = (f: HealthFigure, keys = data.now): Average | undefined => averageHealth(f === 'steps' ? whole : health, keys, f);
  const enough = (a: Average | undefined): a is Average => a !== undefined && a.days >= 3;
  const newest = (f: HealthFigure): { value: number; date: string } | undefined => {
    const d = [...health].reverse().find((x) => x[f] !== undefined);
    return d && { value: d[f] as number, date: d.date };
  };
  const against = (f: HealthFigure, say: (n: number) => string, words: [string, string]): string | undefined => {
    const a = of(f);
    const b = of(f, data.before);
    if (!enough(a) || !enough(b)) return undefined;
    const d = a.mean - b.mean;
    return say(Math.abs(d)) === say(0) ? 'the same as the four weeks before' : `${say(Math.abs(d))} ${d > 0 ? words[0] : words[1]} than the four weeks before`;
  };

  // Scores
  const scored = days.filter((d) => d.food !== undefined && d.h.day?.date !== (readAt === null ? '' : localDayKey(new Date(readAt)))).map((d) => ({ key: d.h.key, total: d.h.total(d.food)! }));
  const byKey = new Map(scored.map((s) => [s.key, s.total.score]));
  const score = mean(scored.map((s) => s.total.score));
  const parts = (Object.keys(DAY_PART) as DayPartId[]).flatMap((id) => {
    const v = scored.flatMap((s) => s.total.parts.filter((x) => x.id === id && x.points !== undefined).map((x) => x.points!));
    const m = mean(v);
    return m === undefined ? [] : [{ id, points: Math.round(m), days: v.length }];
  }).sort((a, b) => a.points - b.points);
  const energy = days.flatMap((d) => (d.h.energy ? [d.h.energy.score] : []));
  const energyMean = mean(energy);

  // Body
  const kg = latestWeight(p);
  const age = p?.dob === undefined ? NaN : ageOn(p.dob, at);
  const bmi = kg && p?.heightCm ? bmiOf(p.heightCm, kg.kg) : undefined;
  const fatRead = newest('bodyFatPct');
  const fat = [fatRead?.value, p?.bodyFatPct].find((x) => x !== undefined && x >= BODY_FAT_PCT_PLAUSIBLE.min && x <= BODY_FAT_PCT_PLAUSIBLE.max);
  const ratio = p?.waistCm && p.heightCm ? p.waistCm / p.heightCm : undefined;
  const trend = weightTrend(p?.weightLog ?? [], at);

  // Heart
  const resting = of('restingHr');
  const asleepHr = of('sleepHr');
  const vo2 = newest('vo2max');
  const hrv = of('hrvMs');
  const oxygen = of('spo2Pct');
  const pressures = health.filter((d) => data.now.concat(today).includes(d.date) && d.systolic !== undefined && d.diastolic !== undefined);
  const sys = mean(pressures.map((d) => d.systolic!));
  const dia = mean(pressures.map((d) => d.diastolic!));
  const heart = [resting, asleepHr, vo2, hrv, oxygen, sys].some((x) => x !== undefined);

  // Sleep
  const sleep = of('sleepMinutes');
  const bed = of('bedAt');
  const wake = of('wakeAt');
  const beds = health.filter((d) => data.now.includes(d.date) && d.bedAt !== undefined).map((d) => d.bedAt!);
  const swing = bed && beds.length >= 5 ? mean(beds.map((b) => Math.abs(b - bed.mean))) : undefined;
  const stage = (f: HealthFigure): string | undefined => { const a = of(f); return a && sleep ? `${hoursText(a.mean)}` : undefined; };

  // Movement
  const steps = of('steps');
  const weekly = days.filter((_, i) => i % 7 === 6).flatMap((d) => (d.h.week ? [d.h.week] : []));
  const minutes = mean(weekly.map((w) => w.minutes));
  const workouts = mean(weekly.map((w) => w.workouts));
  const stepGoal = days[days.length - 1]?.h.stepGoal;

  // Food
  const food = (k: NutrientKey): Average | undefined => averageFood(eaten, k);
  const FOOD: { k: NutrientKey & keyof Targets; name: string; unit: string; limit?: true }[] = [
    { k: 'energyKcal', name: 'Calories', unit: 'kcal' }, { k: 'proteinG', name: 'Protein', unit: 'g' }, { k: 'carbG', name: 'Carbohydrate', unit: 'g' }, { k: 'fatG', name: 'Fat', unit: 'g' }, { k: 'fibreG', name: 'Fibre', unit: 'g' },
    { k: 'satFatG', name: 'Saturated fat', unit: 'g', limit: true }, { k: 'addedSugarsG', name: 'Added sugar', unit: 'g', limit: true }, { k: 'sodiumMg', name: 'Sodium', unit: 'mg', limit: true },
  ];

  const w = goals.weight;
  const way = w && kg ? weightProgress(w.startKg, w.targetKg, kg.kg, trend) : undefined;
  const missing = [
    !p?.heightCm || !p.dob ? 'Height and date of birth, in Settings, Profile' : '',
    kg ? '' : 'Your weight, under Weight',
    ratio === undefined ? 'Your waist, above' : '',
    fat === undefined ? 'Body fat, from a scale that measures it or in Settings, Profile' : '',
    heart ? '' : 'Heart rate, from your watch through Samsung Health',
    sys === undefined ? 'Blood pressure, from a meter that writes to Samsung Health' : '',
    vo2 ? '' : 'Cardio fitness (VO2 max), if your watch shares it',
    sleep ? '' : 'Sleep, from your watch through Samsung Health',
  ].filter(Boolean);

  return frame(
    <>
      <Card id="score" title="Your health score">
        {score === undefined ? <p className="text-sm">No finished day with food in it in the last four weeks yet. The score starts with the first one.</p> : (
          <>
            <p><span className="figure text-4xl">{Math.round(score)}</span><span className="text-sm">{` of 100, over ${scored.length} ${scored.length === 1 ? 'day' : 'days'} of the last ${DAYS}`}</span></p>
            {parts[0] && parts[0].points < 80 && <p className="text-sm">{`${DAY_PART[parts[0].id]} holds it back most.`}</p>}
            <ul className="space-y-2 py-2 text-sm">
              {parts.map((x) => (
                <li key={x.id} data-testid={`part-${x.id}`}>
                  <span className="flex justify-between gap-3"><span>{DAY_PART[x.id]}</span><span className="tabular-nums">{x.points}</span></span>
                  <span aria-hidden="true" className="mt-1 block h-2 overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800"><span className="block h-full rounded-full bg-sky-700 dark:bg-sky-500" style={{ width: `${x.points}%` }} /></span>
                </li>
              ))}
            </ul>
            <DayBars bars={data.now.map((k) => { const v = byKey.get(k); return { from: k, to: k, ...(v !== undefined ? { value: v } : {}) }; })} say={(n) => `${Math.round(n)} of 100`} label="Your score on each of the last 28 days" />
          </>
        )}
        <p className={muted}>The average of your day scores: food, sleep, steps, training and your weight goal, each out of 100 and held against your own goals. It is this app&rsquo;s own sum, not a medical measure.</p>
      </Card>

      <Card id="body" title="Body">
        <Row label="Weight" value={kg ? `${kg.kg.toFixed(1)} kg` : 'not known'} note={kg ? `${fmtDay(`${kg.date}T12:00:00`)}${trend.kind === 'unknown' ? '' : trend.kind === 'holding' ? ', holding steady' : `, ${trend.kind} ${Math.abs(trend.kgPerWeek).toFixed(2)} kg a week`}` : undefined} />
        {p?.heightCm !== undefined && <Row label="Height" value={`${one(p.heightCm)} cm`} />}
        {Number.isFinite(age) && <Row label="Age" value={String(age)} />}
        {bmi !== undefined && <Row label="BMI" value={bmi.toFixed(1)} note={bmi >= 25 && muscular ? `The tables call this ${bmiBand(bmi).name}, but BMI counts muscle as if it were fat. For someone muscular, waist and body fat say more.` : `${bmiBand(bmi).name}. It cannot tell muscle from fat.`} />}
        {ratio !== undefined && <Row label="Waist against height" value={ratio.toFixed(2)} note={`${one(p!.waistCm!)} cm: ${waistBand(ratio).name}.`} />}
        {fat !== undefined && <Row label="Body fat" value={`${one(fat)}%`} note={fat === fatRead?.value ? `Read on ${fmtDay(`${fatRead.date}T12:00:00`)}` : 'Your own figure from the profile'} />}
        {fat !== undefined && kg && <Row label="Weight without fat" value={`${(kg.kg * (1 - fat / 100)).toFixed(1)} kg`} />}
        {!targets.isGeneric && <Row label="Energy you use" value={`${fmtAmount(targets.maintenanceKcal)} kcal a day`} note={`${fmtAmount(targets.rmrKcal)} kcal of it lying still`} />}
        <Waist profile={p} onSaved={(next) => setData({ ...data, profile: next })} />
        {onWeight && <button type="button" onClick={onWeight} className="min-h-11 text-sm underline">Weigh in</button>}
      </Card>

      {heart && (
        <Card id="heart" title="Heart">
          {resting && <Row label="Resting heart rate" value={`${Math.round(resting.mean)} a minute`} note={against('restingHr', (n) => String(Math.round(n)), ['higher', 'lower'])} />}
          {asleepHr && <Row label="Heart rate asleep" value={`${Math.round(asleepHr.mean)} a minute`} note={against('sleepHr', (n) => String(Math.round(n)), ['higher', 'lower'])} />}
          {hrv && <Row label="Heart rate variability" value={`${Math.round(hrv.mean)} ms`} note={against('hrvMs', (n) => `${Math.round(n)} ms`, ['higher', 'lower'])} />}
          {vo2 && <Row label="Cardio fitness (VO2 max)" value={one(vo2.value)} note={`Read on ${fmtDay(`${vo2.date}T12:00:00`)}`} />}
          {sys !== undefined && dia !== undefined && <Row label="Blood pressure" value={`${Math.round(sys)} / ${Math.round(dia)}`} note={`${pressureBand(sys, dia).name}, over ${pressures.length} ${pressures.length === 1 ? 'reading' : 'days with a reading'}. Only a doctor can say what it means for you.`} />}
          {oxygen && <Row label="Oxygen in your blood" value={`${Math.round(oxygen.mean)}%`} />}
          {Number.isFinite(age) && <Row label="Highest heart rate to expect" value={`${Math.round(highestHeartRate(age))} a minute`} note="An average for your age; your own can be ten or more away from it." />}
        </Card>
      )}

      {sleep && (
        <Card id="sleep" title="Sleep">
          <Row label="Time asleep" value={hoursText(sleep.mean)} note={[sleepPoints(sleep.mean) === 100 ? 'Inside the 7 to 9 hours that score best for heart health.' : sleep.mean < 420 ? 'Under the 7 to 9 hours that score best for heart health.' : 'Over the 7 to 9 hours that score best for heart health.', sentence(against('sleepMinutes', hoursText, ['more', 'less']) ?? '')].filter(Boolean).join(' ')} />
          {bed && wake && <Row label="Usual night" value={`${bedText(bed.mean)} to ${clockText(wake.mean)}`} note={swing !== undefined ? `Your bedtime moves about ${hoursText(swing)} either way.` : undefined} />}
          {([['deepMinutes', 'Deep sleep'], ['remMinutes', 'REM sleep'], ['lightMinutes', 'Light sleep'], ['awakeMinutes', 'Awake in bed']] as const).map(([f, name]) => { const v = stage(f); return v ? <Row key={f} label={name} value={v} note={against(f, hoursText, ['more', 'less'])} /> : null; })}
          {energyMean !== undefined && <Row label="Energy score" value={`${Math.round(energyMean)} of 100`} note={`Over ${energy.length} ${energy.length === 1 ? 'night' : 'nights'}. This app’s own sum, from your sleep, bedtime, heart rate and the day before.`} />}
        </Card>
      )}

      <Card id="movement" title="Movement">
        <Row label="Steps a day" value={steps ? fmtAmount(steps.mean) : 'not known'} note={steps && stepGoal ? `${goals.stepsPerDay ? 'Your goal is' : 'Beyond about'} ${fmtAmount(stepGoal)}${goals.stepsPerDay ? '.' : ' a day, more adds little.'}` : undefined} />
        <Row label="Exercise a week" value={minutes === undefined ? 'not known' : `${fmtAmount(minutes)} min`} note={minutes === undefined ? undefined : `Hard minutes count twice. ${exercisePoints(minutes) === 100 ? 'At or over the 150 a week the WHO advises.' : 'The WHO advises 150 a week or more.'}`} />
        <Row label="Workouts a week" value={workouts === undefined ? 'not known' : fmtAmount(Math.round(workouts * 10) / 10)} note={goals.workoutsPerWeek ? `Your goal is ${goals.workoutsPerWeek}.` : undefined} />
      </Card>

      <Card id="food" title="Food">
        {eaten.length === 0 ? <p className="text-sm">No day was logged well enough in the last four weeks.</p> : (
          <>
            {FOOD.map(({ k, name, unit, limit }) => { const a = food(k); return a ? <Row key={k} label={`${name} a day`} value={`${a.atLeast ? 'at least ' : ''}${fmtAmount(a.mean)} ${unit}`} note={`${limit ? 'Limit' : 'Target'} ${fmtAmount(targets[k])} ${unit}`} /> : null; })}
            <p className={muted}>{`Averaged over ${eaten.length} well-logged ${eaten.length === 1 ? 'day' : 'days'}.`}</p>
          </>
        )}
      </Card>

      <Card id="goals" title="Goals">
        <Row label="Weight" value={w ? `${w.targetKg.toFixed(1)} kg` : 'none set'} note={way ? (way.reached ? 'Reached.' : `${way.leftKg.toFixed(1)} kg to go.${way.away ? ' Your weight is moving away from it.' : ''}`) : undefined} />
        <Row label="Workouts a week" value={goals.workoutsPerWeek ? String(goals.workoutsPerWeek) : 'none set'} />
        <Row label="Steps a day" value={goals.stepsPerDay ? fmtAmount(goals.stepsPerDay) : 'none set'} />
        <p className={muted}>Set them under Overview, Change your goals.</p>
      </Card>

      {missing.length > 0 && (
        <Card id="missing" title="Not known yet">
          <ul className="list-disc space-y-1 pl-5 text-sm">{missing.map((x) => <li key={x}>{x}</li>)}</ul>
          {onSettings && <button type="button" onClick={onSettings} className="min-h-11 text-sm underline">Open Settings</button>}
        </Card>
      )}
      <p className={`px-1 ${muted}`}>Averages are over the last four weeks. This page places your figures beside public guidelines; it cannot diagnose anything.</p>
    </>,
  );
}

function Waist({ profile, onSaved }: { profile: Profile | null; onSaved: (p: Profile) => void }) {
  const [text, setText] = useState('');
  const [note, setNote] = useState<string | null>(null);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const cm = parseNumber(text);
    if (!Number.isFinite(cm) || cm < 40 || cm > 250) return setNote('Enter your waist in centimetres, between 40 and 250.');
    const base: Profile = profile ?? { weightLog: [], flaggedAllergens: [], conditions: [] };
    saveProfileEdit({ ...base, waistCm: Math.round(cm * 10) / 10 }, profile).then((p) => { setText(''); setNote(null); onSaved(p); }, () => setNote('That could not be saved.'));
  };
  return (
    <details>
      <summary className="min-h-11 cursor-pointer py-3 text-sm">{profile?.waistCm ? 'Measure your waist again' : 'Add your waist'}</summary>
      <form onSubmit={submit} className="space-y-2 pb-2">
        <label htmlFor="waist" className="block text-sm">Waist (cm), halfway between your lowest rib and your hip bone, breathed out</label>
        <div className="flex gap-2">
          <input id="waist" type="text" inputMode="decimal" value={text} onChange={(e) => setText(e.target.value)} className="min-h-12 min-w-0 flex-1 rounded-xl border border-slate-500 bg-white px-3 dark:bg-slate-900" />
          <button type="submit" className="min-h-12 rounded-xl bg-yolk-400 px-4 text-sm font-semibold text-ink">Save waist</button>
        </div>
        {note && <p role="alert" className="text-sm">{note}</p>}
      </form>
    </details>
  );
}
