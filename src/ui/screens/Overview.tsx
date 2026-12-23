import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { allActivities, allWorkouts, dosesBetween, entriesBetween, getProfile } from '@/data/db';
import { getFood, loadFoods } from '@/data/foodRepository';
import { healthDaysBetween } from '@/data/healthDays';
import { loadReportedEnergy } from '@/data/reportedEnergy';
import { lastNDayKeys, localDayKey, localDayRange } from '@/domain/dayBoundary';
import { needsFoods, usualFood } from '@/domain/foodIntake';
import { hasFoodData } from '@/domain/foodSources';
import { countsTowards, doseTotals, INTAKE_ORDER, intakeGuide, isOverLimit, type FoodIntakeKey } from '@/domain/intake';
import { averageFood, averageHealth, bars, byDay, habits, mealRows, movement, PERIODS, periodKeys, topSources, weekendSplit, weightChange, wellLogged, type Average, type Measure, type MeasuredDay, type PeriodDays } from '@/domain/overview';
import { workoutWeeks } from '@/domain/progress';
import { directionOf } from '@/domain/targetDirection';
import { computeTargets, currentWeightKg } from '@/domain/targets';
import { dayTotals, type MealGroup } from '@/domain/totals';
import { loadDayHealths } from '@/state/dayHealth';
import { getGoals } from '@/state/goals';
import { lastHealthLink } from '@/state/healthLink';
import { loadRewards, scoresOf } from '@/state/rewards';
import type { DiaryEntry } from '@/types/diary';
import type { Activity, Workout } from '@/types/health';
import type { NutrientKey } from '@/types/nutrients';
import type { Profile } from '@/types/profile';
import type { IntakeKey, SupplementDose } from '@/types/supplement';
import { NUTRIENT_LABEL } from '@/ui/components/CoverageNote';
import DayBars from '@/ui/components/DayBars';
import GoalsCard from '@/ui/components/GoalsCard';
import RewardsCard from '@/ui/components/RewardsCard';
import IntakeRow, { IntakeLegend } from '@/ui/components/IntakeRow';
import { fmtAmount } from '@/ui/components/NutrientBar';
import Training from '@/ui/components/Training';
import { bedText, hoursText } from '@/ui/format';
import { intakeName } from '@/ui/intakeText';
import { MEAL_COLOR } from '@/ui/mealColor';

const LONGEST = Math.max(...PERIODS);
const card = 'space-y-2 card';
const muted = 'text-xs text-slate-600 dark:text-slate-400';
const plural = (n: number, one: string, many = `${one}s`): string => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;

type Data = { profile: Profile | null; entries: DiaryEntry[]; health: MeasuredDay[]; workouts: Workout[]; activities: Activity[]; doses: SupplementDose[]; reportedKcal: number | undefined };

type FoodMetric = Extract<NutrientKey, 'energyKcal' | 'proteinG' | 'carbG' | 'fatG' | 'fibreG' | 'sodiumMg' | 'satFatG' | 'addedSugarsG'>;
const FOOD_METRICS: FoodMetric[] = ['energyKcal', 'proteinG', 'carbG', 'fatG', 'fibreG', 'sodiumMg', 'satFatG', 'addedSugarsG'];
type HealthMetric = { id: Measure; name: string; say: (n: number) => string; /** How two of them differ, where that is not said as the figure itself. */ gap?: (n: number) => string; words?: [up: string, down: string]; /** Not drawn: bars from zero would all look the same. */ noChart?: true };
const higher: [string, string] = ['higher', 'lower'];
const points = (n: number): string => `${Math.round(n)} ${Math.round(n) === 1 ? 'point' : 'points'}`;
const HEALTH_METRICS: HealthMetric[] = [
  { id: 'dayScore', name: 'Day score', say: (n) => `${fmtAmount(n)} of 100`, gap: points, words: higher },
  { id: 'energyScore', name: 'Energy score', say: (n) => `${fmtAmount(n)} of 100`, gap: points, words: higher },
  { id: 'steps', name: 'Steps', say: (n) => `${fmtAmount(n)} steps` },
  { id: 'distanceM', name: 'Distance', say: (n) => `${fmtAmount(n / 1000)} km` },
  { id: 'activeKcal', name: 'Burned by moving', say: (n) => `${fmtAmount(n)} kcal` },
  { id: 'energyBurnedKcal', name: 'Energy burned', say: (n) => `${fmtAmount(n)} kcal` },
  { id: 'sleepMinutes', name: 'Sleep', say: hoursText },
  { id: 'deepMinutes', name: 'Deep sleep', say: hoursText },
  { id: 'remMinutes', name: 'REM sleep', say: hoursText },
  { id: 'lightMinutes', name: 'Light sleep', say: hoursText },
  { id: 'awakeMinutes', name: 'Awake in bed', say: hoursText },
  { id: 'bedAt', name: 'Bedtime', say: bedText, gap: hoursText, words: ['later', 'earlier'], noChart: true },
  { id: 'sleepHr', name: 'Heart rate asleep', say: (n) => `${fmtAmount(n)} beats a minute`, words: higher },
  { id: 'restingHr', name: 'Resting heart rate', say: (n) => `${fmtAmount(n)} beats a minute`, words: higher },
  { id: 'hrvMs', name: 'Heart rate variability', say: (n) => `${fmtAmount(n)} ms`, words: higher },
];
type MetricId = FoodMetric | Measure;
const isFood = (m: MetricId): m is FoodMetric => (FOOD_METRICS as string[]).includes(m);
/** These go on counting through the day, so a day last read before it ended is not finished. */
const COUNTING: readonly Measure[] = ['steps', 'distanceM', 'activeKcal', 'floors', 'dayScore'];
const cap = (s: string): string => `${s[0]!.toUpperCase()}${s.slice(1)}`;

const MEAL: Record<MealGroup, string> = { breakfast: 'Breakfast', lunch: 'Lunch', dinner: 'Dinner', snack: 'Snacks', earlier: 'No meal chosen' };

/** How the last days went: food, vitamins, habits, movement and sleep over a chosen stretch, against the stretch before it. */
export default function Overview({ now = () => new Date(), reloadToken = 0, onWeight, onConnect }: { now?: () => Date; reloadToken?: number; /** Opens the weight page. */ onWeight?: () => void; /** Opens Settings, where Hevy and Samsung Health are connected. */ onConnect?: () => void }) {
  const [data, setData] = useState<Data | null>(null);
  const [failed, setFailed] = useState(false);
  const [days, setDays] = useState<PeriodDays>(7);
  const [metric, setMetric] = useState<MetricId>('energyKcal');
  const [allNutrients, setAllNutrients] = useState(false);
  const [foodsIn, setFoodsIn] = useState(0);
  /** Bumped when a goal changes, so the figures measured against it follow. */
  const [goalsSet, setGoalsSet] = useState(0);
  const at = now();
  const todayKey = localDayKey(at);

  useEffect(() => {
    let live = true;
    const on = now();
    const keys = lastNDayKeys(on, LONGEST * 2 + 1);
    const first = keys[0]!;
    const last = keys[keys.length - 1]!;
    void (async () => {
      try {
        const [profile, entries, health, workouts, activities, doses, reported] = await Promise.all([
          getProfile(), entriesBetween(localDayRange(first).fromISO, localDayRange(last).toISO), healthDaysBetween(first, last), allWorkouts(), allActivities(), dosesBetween(first, last), loadReportedEnergy(on),
        ]);
        const [scored, given] = await Promise.all([loadDayHealths(keys.slice(0, -1)), loadRewards(on).then(scoresOf)]);
        const read = new Map(health.map((d) => [d.date, d]));
        const measured = scored.map((d): MeasuredDay => {
          const food = given.get(d.key);
          // Only a day with food in it: without, the score would be about steps and sleep alone and not compare.
          const whole = food === undefined ? undefined : d.total(food)?.score;
          return { ...(read.get(d.key) ?? { date: d.key }), ...(d.energy ? { energyScore: d.energy.score } : {}), ...(whole !== undefined ? { dayScore: whole } : {}) };
          // A day nothing is known of is no row, or an empty diary would look like one with days in it.
        }).filter((d) => Object.keys(d).length > 1);
        if (live) { setData({ profile, entries, health: measured, workouts, activities, doses, reportedKcal: reported?.kcal }); setFailed(false); }
      } catch {
        if (live) setFailed(true);
      }
    })();
    return () => { live = false; };
  }, [reloadToken, todayKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const lookUp = data !== null && needsFoods(data.entries);
  useEffect(() => {
    if (!lookUp) return;
    let live = true;
    loadFoods().then(() => { if (live) setFoodsIn((n) => n + 1); }, () => undefined);
    return () => { live = false; };
  }, [lookUp]);

  const v = useMemo(() => {
    if (!data) return null;
    const on = now();
    const targets = computeTargets(data.profile, on, data.reportedKcal);
    const period = periodKeys(on, days);
    const grouped = byDay(data.entries);
    const readAt = lastHealthLink();
    const cutDay = readAt === null ? undefined : localDayKey(new Date(readAt));
    const stretch = (keys: string[]) => {
      const food = keys.map((k) => dayTotals(grouped.get(k) ?? [], k)).filter((d) => wellLogged(d, targets.maintenanceKcal));
      const healthOf = (f: Measure): Average | undefined => averageHealth(COUNTING.includes(f) ? data.health.filter((d) => d.date !== cutDay) : data.health, keys, f);
      return {
        keys, food, healthOf,
        entries: keys.flatMap((k) => grouped.get(k) ?? []),
        moved: movement(data.workouts, data.activities, keys, data.profile ? currentWeightKg(data.profile) : undefined),
      };
    };
    const cur = stretch(period.now);
    const before = stretch(period.before);
    const doses = data.doses.filter((d) => cur.keys.includes(d.date));
    // Averaged from the first supplement ever ticked, so starting this week does not look like taking almost nothing.
    const started = data.doses.map((d) => d.date).sort()[0];
    const tracked = started === undefined ? 0 : cur.keys.filter((k) => k >= started).length;
    const taken = tracked === 0 ? {} : doseTotals(doses.map((d) => ({
      amounts: d.amounts,
      // One taken every fortnight is meant to last a fortnight, however few days have been ticked so far.
      units: d.units / Math.max(tracked, d.everyDays ?? 1),
    })));
    return { targets, cur, before, cutDay, guide: intakeGuide(data.profile, on, targets), usual: usualFood(data.entries, cur.keys, targets.maintenanceKcal, getFood), taken: taken as Partial<Record<IntakeKey, number>>, tracked };
  }, [data, days, foodsIn, todayKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const frame = (body: ReactNode) => (
    <main className="mx-auto min-h-screen w-full max-w-xl space-y-4 p-4">
      <h1 className="sr-only">Overview</h1>
      <RewardsCard now={at} reloadToken={reloadToken + goalsSet} />
      {data && v && (
        <GoalsCard profile={data.profile} entries={data.entries} health={data.health} workouts={data.workouts} targets={v.targets} now={at} onChanged={() => setGoalsSet((n) => n + 1)} {...(onWeight ? { onWeight } : {})} {...(onConnect ? { onConnect } : {})} />
      )}
      <h2 className="pt-2 text-lg font-bold">How it has been going</h2>
      <div role="group" aria-label="Period" className="segments">
        {PERIODS.map((p) => (
          <button key={p} type="button" aria-pressed={days === p} onClick={() => setDays(p)}>{`${p} days`}</button>
        ))}
      </div>
      {body}
    </main>
  );
  if (failed) return frame(<p role="alert">Your data could not be read, so nothing is shown here. Nothing has been lost.</p>);
  if (!data || !v) return frame(<p>Loading…</p>);

  const { targets, cur, before, guide, usual, taken } = v;
  const goals = getGoals();
  const targetOf: Partial<Record<MetricId, number>> = {
    energyKcal: targets.energyKcal, proteinG: targets.proteinG, fibreG: targets.fibreG, sodiumMg: targets.sodiumMg, satFatG: targets.satFatG, addedSugarsG: targets.addedSugarsG,
    ...(goals.stepsPerDay ? { steps: goals.stepsPerDay } : {}),
  };
  const avg = (m: MetricId, s = cur): Average | undefined => (isFood(m) ? averageFood(s.food, m) : s.healthOf(m));
  const sayOf = (m: MetricId): ((n: number) => string) => (isFood(m) ? (n) => `${fmtAmount(n)} ${NUTRIENT_LABEL[m].unit}` : metricOf(m)!.say);
  const enough = (a: Average | undefined): a is Average => a !== undefined && a.days >= Math.min(3, days);
  const metricOf = (m: MetricId): HealthMetric | undefined => HEALTH_METRICS.find((h) => h.id === m);
  const than = `than the ${days} days before`;
  const NOTHING = `too little known of the ${days} days before`;
  /** Against the stretch before, only when both have days enough to mean something. Otherwise it says there is nothing to go by. */
  const change = (m: MetricId): string | undefined => {
    const a = avg(m);
    const b = avg(m, before);
    if (!a) return undefined;
    if (!enough(a)) return `needs ${Math.min(3, days)} days to compare`;
    if (!enough(b)) return NOTHING;
    if (a.atLeast || b.atLeast) return 'not compared, some of it is not known';
    const d = a.mean - b.mean;
    const { gap, words = ['more', 'less'] } = metricOf(m) ?? {};
    const said = (gap ?? sayOf(m))(Math.abs(d));
    // Bedtime has no zero to take a share of; ten minutes is the least worth a word.
    if (m === 'bedAt' ? Math.abs(d) < 10 : Math.abs(d) < Math.abs(b.mean) * 0.02 || said === (gap ?? sayOf(m))(0)) return `same as the ${days} days before`;
    return `${said} ${d > 0 ? words[0] : words[1]} ${than}`;
  };
  /** Workouts and what was lifted are added up, not averaged; they compare when they were already being kept back then. */
  const firstWorkout = data.workouts.map((w) => localDayKey(w.startAt)).sort()[0];
  const summed = (now: number, then: number, say: (n: number) => string): string =>
    firstWorkout === undefined || firstWorkout > before.keys[0]! ? NOTHING : now === then ? `same as the ${days} days before` : `${say(Math.abs(now - then))} ${now > then ? 'more' : 'less'} ${than}`;

  const kcal = avg('energyKcal');
  const protein = avg('proteinG');
  const steps = avg('steps');
  const sleep = avg('sleepMinutes');
  const kg = weightChange(data.profile?.weightLog ?? [], cur.keys, todayKey);
  const kgBefore = weightChange(data.profile?.weightLog ?? [], before.keys, before.keys[before.keys.length - 1]!);
  const signed = (w: { from: number; to: number }): string => `${w.to - w.from > 0 ? '+' : w.to - w.from < 0 ? '−' : ''}${Math.abs(w.to - w.from).toFixed(1)} kg`;
  const nameOf = (m: MetricId): string => (isFood(m) ? cap(NUTRIENT_LABEL[m].name) : metricOf(m)!.name);
  const least = (a: Average): string => (a.atLeast ? 'at least ' : '');

  const options: MetricId[] = [...FOOD_METRICS, ...HEALTH_METRICS.filter((h) => !h.noChart).map((h) => h.id).filter((id) => data.health.some((d) => d[id] !== undefined))];
  const shownMetric = options.includes(metric) ? metric : 'energyKcal';
  const foodDay = new Map(cur.food.map((d) => [d.dayKey, d]));
  const healthDay = new Map(data.health.map((d) => [d.date, d]));
  const series = bars(cur.keys, (k) => {
    if (isFood(shownMetric)) {
      const d = foodDay.get(k);
      const value = d?.nutrients[shownMetric];
      return value === undefined ? undefined : { value, atLeast: d!.coverage[shownMetric] !== 'known' };
    }
    const partial = COUNTING.includes(shownMetric) && k === v.cutDay;
    // A bar for one day says it is not the whole day; in a week's average it would only pull the bar down.
    if (partial && days > 31) return undefined;
    const value = healthDay.get(k)?.[shownMetric];
    return value === undefined ? undefined : { value, atLeast: partial };
  });
  const mark = targetOf[shownMetric];
  const direction = isFood(shownMetric) ? directionOf(shownMetric) : 'floor';
  const chartAvg = avg(shownMetric);
  const sources = isFood(shownMetric) ? topSources(cur.entries, shownMetric) : [];

  const eaten = (k: IntakeKey): number | undefined => (hasFoodData(k) ? usual.amounts[k as FoodIntakeKey] : undefined);
  const nutrients = usual.days === 0 ? [] : INTAKE_ORDER.filter((k) => k !== 'caffeineMg' && k !== 'creatineG' && guide.reference[k] !== undefined && (eaten(k) !== undefined || (taken[k] ?? 0) > 0));
  const part = (k: IntakeKey): number => ((eaten(k) ?? 0) + countsTowards(k, taken[k] ?? 0)) / guide.reference[k]!.amount;
  const byNeed = [...nutrients].sort((a, b) => part(a) - part(b));
  const short = byNeed.filter((k) => part(k) < 0.9 && eaten(k) !== undefined && !usual.atLeast.has(k as FoodIntakeKey));
  const overLimit = INTAKE_ORDER.filter((k) => isOverLimit(guide.limit[k], eaten(k), taken[k] ?? 0));

  const h = habits(cur.entries, cur.keys);
  const meals = mealRows(cur.entries, cur.keys);
  const mealKcal = meals.reduce((a, m) => a + (m.kcal ?? 0), 0);
  const split = weekendSplit(cur.food);
  const m = cur.moved;

  const facts: string[] = [];
  if (cur.food.length >= 3) {
    if (overLimit.length > 0) facts.push(`${overLimit.map(intakeName).join(', ')}: above the safe limit with your supplements.`);
    for (const k of ['sodiumMg', 'satFatG', 'addedSugarsG'] as const) {
      const over = cur.food.filter((d) => (d.nutrients[k] ?? 0) > targetOf[k]!).length;
      if (over >= cur.food.length / 2) {
        const [most] = topSources(cur.entries, k, 1);
        facts.push(`${nameOf(k)} was over the limit on ${over} of ${plural(cur.food.length, 'day')}.${most ? ` The most came from “${most.name}”.` : ''}`);
      }
    }
    for (const k of ['proteinG', 'fibreG'] as const) {
      const a = averageFood(cur.food, k);
      if (a && !a.atLeast && a.mean < targetOf[k]! * 0.9) facts.push(`${nameOf(k)} is ${fmtAmount(targetOf[k]! - a.mean)} g a day short of your ${fmtAmount(targetOf[k]!)} g.`);
    }
    if (short.length > 0) facts.push(`Furthest below the reference: ${short.slice(0, 3).map((k) => `${intakeName(k)} (${Math.round(part(k) * 100)}%)`).join(', ')}. Open them below for foods that help.`);
    if (split && Math.abs(split.weekend - split.weekday) >= 250) facts.push(`You eat about ${fmtAmount(Math.abs(split.weekend - split.weekday))} kcal ${split.weekend > split.weekday ? 'more' : 'less'} a day at weekends.`);
  }
  if (goals.stepsPerDay && enough(steps)) {
    const counted = data.health.filter((d) => cur.keys.includes(d.date) && d.steps !== undefined && d.date !== v.cutDay);
    facts.push(`Step goal reached on ${counted.filter((d) => d.steps! >= goals.stepsPerDay!).length} of ${plural(counted.length, 'day')}.`);
  }

  type Row = { id: string; name: string; now: string; change: string | undefined };
  const row = (id: MetricId): Row[] => { const a = avg(id); return a ? [{ id, name: nameOf(id), now: `${least(a)}${sayOf(id)(a.mean)}`, change: change(id) }] : []; };
  const rows: { name: string; open: boolean; rows: Row[] }[] = [
    { name: 'Scores and food, a day', open: true, rows: [...row('dayScore'), ...FOOD_METRICS.flatMap(row)] },
    { name: 'Sleep and heart, a night', open: false, rows: (['energyScore', 'sleepMinutes', 'deepMinutes', 'remMinutes', 'lightMinutes', 'awakeMinutes', 'bedAt', 'sleepHr', 'restingHr', 'hrvMs'] as const).flatMap(row) },
    {
      name: 'Movement and training', open: false, rows: [
        ...(['steps', 'distanceM', 'activeKcal', 'energyBurnedKcal'] as const).flatMap(row).map((x) => ({ ...x, name: `${x.name} a day` })),
        ...(data.workouts.length > 0 ? [
          { id: 'workouts', name: 'Workouts', now: String(m.workouts), change: summed(m.workouts, before.moved.workouts, String) },
          { id: 'trained', name: 'Time in workouts', now: hoursText(m.minutes), change: summed(Math.round(m.minutes), Math.round(before.moved.minutes), hoursText) },
          { id: 'lifted', name: 'Lifted in total', now: `${fmtAmount(m.volumeKg)} kg`, change: summed(m.volumeKg, before.moved.volumeKg, (n) => `${fmtAmount(n)} kg`) },
        ] : []),
      ],
    },
  ];

  const nothing = cur.entries.length === 0 && m.workouts + m.outings === 0 && !cur.keys.some((k) => healthDay.has(k)) && !kg;
  const training = data.workouts.length > 0 && <Training workouts={data.workouts} weeks={workoutWeeks(data.workouts, at)} now={at} goal={goals.workoutsPerWeek} />;
  if (nothing) return frame(<><p className="text-base">{`Nothing recorded in the ${days} days before today yet. This fills in as you log food and your Samsung Health and Hevy figures come in; today counts from tomorrow.`}</p>{training}</>);

  const tile = (id: string, label: string, main: string, sub: (string | undefined)[], onClick: () => void, pressed?: boolean) => (
    <button key={id} type="button" data-testid={`sum-${id}`} {...(pressed !== undefined ? { 'aria-pressed': pressed } : {})} onClick={onClick} className={`rounded-2xl p-3 text-left ${pressed ? 'bg-white ring-2 ring-inset ring-sky-700 dark:bg-slate-900 dark:ring-sky-400' : 'bg-white dark:bg-slate-900'}`}>
      <span className={`block ${muted}`}>{label}</span>
      <span className="block text-xl leading-tight figure">{main}</span>
      {sub.filter(Boolean).map((s) => <span key={s} className={`block ${muted}`}>{s}</span>)}
    </button>
  );
  const choose = (id: MetricId) => ({ onClick: () => setMetric(id), pressed: shownMetric === id });
  const metricTile = (id: MetricId, label: string, a: Average | undefined, main: (n: number) => string, extra?: string) =>
    tile(id, label, a ? `${least(a)}${main(a.mean)}` : '–', [extra, change(id)], choose(id).onClick, choose(id).pressed);

  return frame(
    <>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        {metricTile('energyKcal', 'Calories a day', kcal, fmtAmount, `of ${fmtAmount(targets.energyKcal)} kcal`)}
        {metricTile('proteinG', 'Protein a day', protein, (n) => `${fmtAmount(n)} g`, `of ${fmtAmount(targets.proteinG)} g`)}
        {metricTile('steps', 'Steps a day', steps, fmtAmount, goals.stepsPerDay ? `of ${fmtAmount(goals.stepsPerDay)}` : undefined)}
        {metricTile('sleepMinutes', 'Sleep a night', sleep, hoursText)}
        {tile('weight', 'Weight', kg ? signed(kg) : '–', [kg ? `now ${kg.to.toFixed(1)} kg, over ${plural(kg.days, 'day')}` : 'needs two weigh-ins', kg ? (kgBefore ? `${signed(kgBefore)} the ${days} days before` : NOTHING) : undefined], () => onWeight?.())}
        {tile('moved', 'Workouts', String(m.workouts), [
          m.outings > 0 ? `and ${plural(m.outings, 'walk or other activity', 'walks and other activities')}` : undefined,
          data.workouts.length > 0 ? summed(m.workouts, before.moved.workouts, String) : undefined,
        ], () => document.getElementById('move-h')?.scrollIntoView({ behavior: 'smooth' }))}
      </div>
      <p className={muted}>{`The ${days} days before today. Food is averaged over the ${plural(cur.food.length, 'day')} that ${cur.food.length === 1 ? 'was' : 'were'} logged well enough, at least half of the energy you need.`}</p>

      {facts.length > 0 && (
        <section aria-labelledby="facts-h" className={card} data-testid="facts">
          <h2 id="facts-h" className="text-base font-semibold">What stands out</h2>
          <ul className="list-disc space-y-1 pl-5 text-sm">{facts.map((f) => <li key={f}>{f}</li>)}</ul>
        </section>
      )}

      <section aria-labelledby="versus-h" className={card} data-testid="versus">
        <h2 id="versus-h" className="text-base font-semibold">{`Against the ${days} days before`}</h2>
        {rows.map((g) => g.rows.length > 0 && (
          <details key={g.name} open={g.open} className="border-t border-slate-200 first:border-0 dark:border-slate-800">
            <summary className="min-h-11 cursor-pointer py-3 text-sm font-medium">{g.name}</summary>
            <ul className="divide-y divide-slate-200 pb-1 text-sm dark:divide-slate-800">
              {g.rows.map((x) => (
                <li key={x.name} data-testid={`versus-${x.id}`} className="py-2">
                  <span className="flex items-baseline justify-between gap-3"><span>{x.name}</span><span className="shrink-0 font-semibold tabular-nums">{x.now}</span></span>
                  <span className={`block ${muted}`}>{x.change}</span>
                </li>
              ))}
            </ul>
          </details>
        ))}
      </section>

      <section aria-labelledby="chart-h" className={card} data-testid="chart">
        <div className="flex items-center justify-between gap-2">
          <h2 id="chart-h" className="text-base font-semibold">{days > 31 ? 'Week by week' : 'Day by day'}</h2>
          <label htmlFor="metric" className="sr-only">Figure to show</label>
          <select id="metric" value={shownMetric} onChange={(e) => setMetric(e.target.value as MetricId)} className="min-h-11 rounded-xl border border-slate-500 bg-white dark:bg-slate-950 px-2 text-sm">
            {options.map((o) => <option key={o} value={o}>{nameOf(o)}</option>)}
          </select>
        </div>
        {chartAvg ? (
          <>
            <p className="text-sm">{`${cap(`${least(chartAvg)}${sayOf(shownMetric)(chartAvg.mean)}`)} on average, over ${plural(chartAvg.days, 'day')}.`}</p>
            <DayBars key={`${shownMetric}-${days}`} bars={series} say={sayOf(shownMetric)} label={`${nameOf(shownMetric)}, ${days} days, ${days > 31 ? 'one bar a week' : 'one bar a day'}`} {...(mark !== undefined ? { mark, markWord: direction === 'ceiling' ? 'the limit of' : 'your target of' } : {})} />
          </>
        ) : <p className="text-sm">{isFood(shownMetric) ? 'No day was logged well enough to show here yet.' : 'No whole day recorded for this in these days.'}</p>}
        {sources.length > 0 && (
          <div>
            <h3 className="text-sm font-medium">{`Where your ${isFood(shownMetric) ? NUTRIENT_LABEL[shownMetric].name : ''} comes from`}</h3>
            <ul data-testid="sources" className="divide-y divide-slate-200 dark:divide-slate-800 text-sm">
              {sources.map((s) => (
                <li key={s.name} className="flex items-baseline justify-between gap-3 py-1.5">
                  <span className="min-w-0 break-words">{s.name}{s.times > 1 && <span className="text-slate-600 dark:text-slate-400">{` × ${s.times}`}</span>}</span>
                  <span className="shrink-0 tabular-nums">{`${sayOf(shownMetric)(s.amount)}, ${Math.round(s.share * 100)}%`}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </section>

      {nutrients.length > 0 && (
        <section aria-labelledby="nutr-h" className={card} data-testid="nutrients">
          <div className="flex items-baseline justify-between gap-2">
            <h2 id="nutr-h" className="text-base font-semibold">Vitamins and minerals</h2>
            <span className={muted}>{`${nutrients.filter((k) => part(k) >= 1).length} of ${nutrients.length} reached`}</span>
          </div>
          <p className={muted}>{`An average day, furthest behind first. Food over ${plural(usual.days, 'well-logged day')}${Object.keys(taken).length > 0 ? `, supplements over ${plural(v.tracked, 'day')}` : ''}. Touch one for foods that bring it.`}</p>
          <IntakeLegend />
          <div className="divide-y divide-slate-200 dark:divide-slate-800">
            {(allNutrients ? byNeed : byNeed.slice(0, 6)).map((k) => (
              <IntakeRow key={k} nutrient={k} food={eaten(k)} atLeast={usual.atLeast.has(k as FoodIntakeKey)} supplement={taken[k] ?? 0} guide={guide} allergens={data.profile?.flaggedAllergens ?? []} averaged />
            ))}
          </div>
          {byNeed.length > 6 && <button type="button" aria-expanded={allNutrients} onClick={() => setAllNutrients((x) => !x)} className="min-h-11 w-full text-sm underline">{allNutrients ? 'Show fewer' : `Show all ${byNeed.length}`}</button>}
        </section>
      )}

      {h.loggedDays > 0 && (
        <section aria-labelledby="hab-h" className={card} data-testid="habits">
          <h2 id="hab-h" className="text-base font-semibold">What you ate</h2>
          <dl className="divide-y divide-slate-200 dark:divide-slate-800 text-sm">
            <Fact label="Vegetables">{`${h.vegetableDays} of ${plural(h.loggedDays, 'day')}${h.vegetableUnknown > 0 ? `, not known for ${h.vegetableUnknown}` : ''}`}</Fact>
            <Fact label="Fruit">{`${h.fruitDays} of ${plural(h.loggedDays, 'day')}`}</Fact>
            <Fact label="Pulses">{plural(h.legumeDays, 'day')}</Fact>
            <Fact label="Oily fish">{plural(h.oilyFishDays, 'day')}</Fact>
            <Fact label="Processed meat">{plural(h.processedMeatMeals, 'time')}</Fact>
            <Fact label="Ultra-processed food">{`${h.ultraProcessedMeals} of ${plural(h.meals, 'entry', 'entries')}`}</Fact>
            <Fact label="Sweet drinks">{plural(h.sweetDrinks, 'time')}</Fact>
            <Fact label="Alcohol">{plural(h.alcohol, 'time')}</Fact>
          </dl>
        </section>
      )}

      {meals.length > 0 && (
        <section aria-labelledby="meal-h" className={card}>
          <h2 id="meal-h" className="text-base font-semibold">Meal by meal</h2>
          <ul data-testid="meal-week" className="space-y-2 text-sm">
            {meals.map((r) => (
              <li key={r.group}>
                <span className="flex items-baseline justify-between gap-2">
                  <span>{MEAL[r.group]}<span className="text-slate-600 dark:text-slate-400">{`, ${plural(r.days, 'day')}`}</span></span>
                  <span className="text-right tabular-nums">{r.kcal === undefined ? 'no full figure yet' : `${fmtAmount(r.kcal)} kcal`}{r.proteinG !== undefined && `, ${fmtAmount(r.proteinG)} g protein`}</span>
                </span>
                {r.kcal !== undefined && mealKcal > 0 && <span aria-hidden="true" className="mt-1 block h-2.5 rounded-full" style={{ background: MEAL_COLOR[r.group], width: `${Math.max(1, (r.kcal / mealKcal) * 100)}%` }} />}
              </li>
            ))}
          </ul>
          <p className={muted}>{`Averaged over the days each was logged with a full figure.${split ? ` Weekdays ${fmtAmount(split.weekday)} kcal a day, weekends ${fmtAmount(split.weekend)} kcal.` : ''}`}</p>
        </section>
      )}

      <section aria-labelledby="move-h" className={card} data-testid="movement">
        <h2 id="move-h" className="text-base font-semibold">Training and movement</h2>
        {m.workouts + m.outings === 0
          ? <p className="text-sm">No workouts or walks came in for these days. Hevy and Samsung Health are set up in Settings.</p>
          : (
            <dl className="divide-y divide-slate-200 dark:divide-slate-800 text-sm">
              {m.workouts > 0 && <Fact label="Workouts">{`${m.workouts}${m.minutes > 0 ? `, ${hoursText(m.minutes)}` : ''}`}</Fact>}
              {m.volumeKg > 0 && <Fact label="Lifted in total">{`${fmtAmount(m.volumeKg)} kg`}</Fact>}
              {m.outings > 0 && <Fact label="Walks and other activities">{`${m.outings}${m.outingMinutes > 0 ? `, ${hoursText(m.outingMinutes)}` : ''}${m.distanceM > 0 ? `, ${fmtAmount(m.distanceM / 1000)} km` : ''}`}</Fact>}
              {m.kcal !== undefined && <Fact label="Burned in them">{`${m.partKnown ? 'at least ' : ''}${m.estimated ? 'about ' : ''}${fmtAmount(m.kcal)} kcal`}</Fact>}
            </dl>
          )}
      </section>

      {training}
    </>,
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return <div className="flex items-baseline justify-between gap-3 py-1.5"><dt>{label}</dt><dd className="text-right tabular-nums">{children}</dd></div>;
}
