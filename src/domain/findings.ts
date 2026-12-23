import type { DayRow, WeekRow } from '@/domain/dayTable';
import { correctForMany, helpsPredict, link, mean } from '@/domain/stats';

/**
 * Which things in the person's own days go together, and whether each link is likely to be real.
 *
 * Every pair whose order in time makes sense is tried: a night with the day after it, a day's food with the night after
 * it. Pairs that go together by arithmetic, such as a day's fat and that day's energy, are not. To be shown as holding
 * up, a link must pass three checks: it is stronger than luck would give after counting how many were tried, it points
 * the same way in the first and the second half of the days, and knowing it makes better guesses about days it was not
 * learned from. None of that proves a cause, and no screen may say it does.
 */
type Group = 'night' | 'food' | 'move' | 'supplement' | 'weekend';

export type Thing = {
  id: string;
  group: Group;
  /** On its own: "sleep", "fat". */
  name: string;
  /** Said after "On days" or "After days", or a whole phrase for a night. */
  high: string;
  low: string;
  /** Said from its low side, "short nights", because that is how the person would ask it. */
  fromLow?: true;
  yesNo?: true;
  /** Said after "you": "eat more fat". Absent when it is never an outcome. */
  more?: string;
  less?: string;
  unit: Unit;
};
export type Unit = 'kcal' | 'g' | 'mg' | 'minutes' | 'clock' | 'count' | 'steps' | 'bpm' | 'ms' | 'points' | 'percent' | 'share' | 'cups' | 'kg';

const food = (id: string, unit: Unit, name: string, eat = true): Thing => ({ id, group: 'food', name, unit, high: `with more ${name}`, low: `with less ${name}`, ...(eat ? { more: `eat more ${name}`, less: `eat less ${name}` } : {}) });

export const THINGS: readonly Thing[] = [
  { id: 'sleepMinutes', group: 'night', name: 'sleep', unit: 'minutes', high: 'long nights', low: 'short nights', fromLow: true, more: 'sleep longer', less: 'sleep less' },
  { id: 'deepMinutes', group: 'night', name: 'deep sleep', unit: 'minutes', high: 'nights with more deep sleep', low: 'nights with little deep sleep', fromLow: true, more: 'get more deep sleep', less: 'get less deep sleep' },
  { id: 'remMinutes', group: 'night', name: 'REM sleep', unit: 'minutes', high: 'nights with more REM sleep', low: 'nights with little REM sleep', fromLow: true, more: 'get more REM sleep', less: 'get less REM sleep' },
  { id: 'awakeMinutes', group: 'night', name: 'time awake at night', unit: 'minutes', high: 'nights with a lot of time awake', low: 'nights with little time awake', more: 'lie awake longer', less: 'lie awake less' },
  { id: 'bedtime', group: 'night', name: 'your bedtime', unit: 'clock', high: 'late nights', low: 'early nights', more: 'go to bed later', less: 'go to bed earlier' },
  { id: 'bedShift', group: 'night', name: 'how far your bedtime moves', unit: 'minutes', high: 'nights far from your usual bedtime', low: 'nights close to your usual bedtime' },
  { id: 'energyScore', group: 'night', name: 'your energy score', unit: 'points', high: '', low: '', more: 'get a higher energy score', less: 'get a lower energy score' },
  { id: 'sleepScore', group: 'night', name: 'sleep score', unit: 'points', high: 'nights with a good sleep score', low: 'nights with a poor sleep score', fromLow: true, more: 'get a better sleep score', less: 'get a lower sleep score' },
  { id: 'restingHr', group: 'night', name: 'resting heart rate', unit: 'bpm', high: 'nights with a higher resting heart rate', low: 'nights with a lower resting heart rate', more: 'have a higher resting heart rate', less: 'have a lower resting heart rate' },
  { id: 'hrvMs', group: 'night', name: 'heart rate variability', unit: 'ms', high: 'nights with high heart rate variability', low: 'nights with low heart rate variability', fromLow: true, more: 'have higher heart rate variability', less: 'have lower heart rate variability' },
  { ...food('energyKcal', 'kcal', 'calories'), low: 'with fewer calories', less: 'eat fewer calories' },
  food('proteinG', 'g', 'protein'),
  food('carbG', 'g', 'carbohydrate'),
  food('fatG', 'g', 'fat'),
  food('satFatG', 'g', 'saturated fat'),
  food('sugarsG', 'g', 'sugar'),
  food('addedSugarsG', 'g', 'added sugar'),
  food('fibreG', 'g', 'fibre'),
  food('sodiumMg', 'mg', 'sodium'),
  food('caffeineMg', 'mg', 'caffeine', false),
  { id: 'lateCaffeine', group: 'food', name: 'caffeine after 14:00', unit: 'mg', high: 'with more caffeine after 14:00', low: 'with less caffeine after 14:00' },
  { id: 'lastMeal', group: 'food', name: 'the time of your last meal', unit: 'clock', high: 'with a late last meal', low: 'with an early last meal' },
  { id: 'dinnerKcal', group: 'food', name: 'the size of your dinner', unit: 'kcal', high: 'with a big dinner', low: 'with a light dinner' },
  { id: 'breakfastProtein', group: 'food', name: 'protein at breakfast', unit: 'g', high: 'with more protein at breakfast', low: 'with little protein at breakfast' },
  { id: 'alcohol', group: 'food', name: 'alcohol', unit: 'share', yesNo: true, high: 'with alcohol', low: 'without alcohol' },
  { id: 'ultra', group: 'food', name: 'ultra-processed food', unit: 'count', high: 'with more ultra-processed food', low: 'with less ultra-processed food', more: 'log more ultra-processed food', less: 'log less ultra-processed food' },
  { id: 'produce', group: 'food', name: 'fruit and vegetables', unit: 'cups', high: 'with more fruit and vegetables', low: 'with less fruit and vegetables', more: 'eat more fruit and vegetables', less: 'eat less fruit and vegetables' },
  { id: 'snackKcal', group: 'food', name: 'snacks', unit: 'kcal', high: 'with more snacks', low: 'with fewer snacks', more: 'snack more', less: 'snack less' },
  { id: 'afterBreakfastKcal', group: 'food', name: 'what you eat after breakfast', unit: 'kcal', high: '', low: '', more: 'eat more after breakfast', less: 'eat less after breakfast' },
  { id: 'score', group: 'food', name: 'your food score', unit: 'points', high: 'with a higher food score', low: 'with a lower food score', more: 'get a higher food score', less: 'get a lower food score' },
  { id: 'trained', group: 'move', name: 'training', unit: 'share', yesNo: true, high: 'you train', low: 'you do not train' },
  { id: 'steps', group: 'move', name: 'steps', unit: 'steps', high: 'you walk more', low: 'you walk less', more: 'walk more', less: 'walk less' },
  { id: 'lifted', group: 'move', name: 'how much you lift', unit: 'percent', high: 'you lift more', low: 'you lift less', more: 'lift more', less: 'lift less' },
  { id: 'weekend', group: 'weekend', name: 'the weekend', unit: 'share', yesNo: true, high: 'at the weekend', low: 'on weekdays' },
];

/** Asked first and judged on their own, so the hundreds of others tried beside them cannot drown them out. */
const CORE: readonly [x: string, y: string, lag: 0 | 1][] = [
  ['sleepMinutes', 'energyKcal', 0], ['sleepMinutes', 'fatG', 0], ['sleepMinutes', 'addedSugarsG', 0], ['sleepMinutes', 'snackKcal', 0],
  ['bedShift', 'sleepMinutes', 0], ['bedShift', 'awakeMinutes', 0], ['bedShift', 'energyKcal', 0], ['bedtime', 'energyKcal', 0], ['sleepMinutes', 'steps', 0], ['sleepMinutes', 'lifted', 0],
  ['lastMeal', 'sleepMinutes', 1], ['dinnerKcal', 'sleepMinutes', 1], ['lastMeal', 'awakeMinutes', 1], ['lastMeal', 'deepMinutes', 1], ['dinnerKcal', 'awakeMinutes', 1], ['lateCaffeine', 'sleepMinutes', 1], ['caffeineMg', 'deepMinutes', 1],
  ['alcohol', 'sleepMinutes', 1], ['alcohol', 'hrvMs', 1], ['alcohol', 'restingHr', 1], ['breakfastProtein', 'afterBreakfastKcal', 0], ['breakfastProtein', 'snackKcal', 0],
  ['trained', 'proteinG', 0], ['trained', 'energyKcal', 0], ['trained', 'sleepMinutes', 1], ['steps', 'sleepMinutes', 1],
  ['alcohol', 'energyScore', 1], ['addedSugarsG', 'energyScore', 1], ['weekend', 'energyKcal', 0], ['weekend', 'score', 0],
];
const WEEKLY: readonly string[] = ['energyKcal', 'steps', 'trained', 'sleepMinutes'];

export const MIN_DAYS = 21;
export const MIN_WEEKS = 8;
/** A link nobody asked about needs more days before it is called real. */
const MIN_DAYS_REST = 30;
const MIN_EACH = 6;
/** The share of links that may be luck by this check alone, stricter for the hundreds nobody asked about. The other two checks come on top. */
const LUCK = { core: 0.1, rest: 0.05 };

export type Side = { from: number; to: number; mean: number; days: number };
export type Finding = {
  id: string;
  x: Thing;
  y: Thing;
  /** 0 when both belong to the same day, 1 when `y` is the day or night after, 'week' for whole weeks. */
  lag: 0 | 1 | 'week';
  verdict: 'holds' | 'maybe' | 'none';
  core: boolean;
  r: number;
  days: number;
  /** The third of the days with the least of `x`, and the third with the most. For a yes or no, without and with. */
  low: Side;
  high: Side;
  halves: boolean;
  /** Share of the guessing error taken away on days not learned from. */
  predicts: number;
  /** Another link that explains this one as well: once it is counted in, little is left. */
  mayBe?: Thing;
};
export type Waiting = { x: Thing; y: Thing; lag: 0 | 1 | 'week'; have: number; need: number; /** The days are there, but too few of them are on one side, such as days with alcohol. */ lopsided?: true };
export type Findings = { found: Finding[]; tried: number; waiting: Waiting[] };

/** Whether `x` can come before `y`, and how many days before. */
export function lagsOf(x: Thing, y: Thing): (0 | 1)[] {
  if (x.id === y.id || y.more === undefined || x.id === 'afterBreakfastKcal') return [];
  // The energy score is made of the night's own figures. Those are tried themselves, and say more than "a low score" does.
  if (x.id === 'energyScore') return [];
  if (y.id === 'afterBreakfastKcal') return x.id === 'breakfastProtein' ? [0] : [];
  if (x.id === 'breakfastProtein' && y.id === 'snackKcal') return [0];
  switch (x.group) {
    // These two are filed by the calendar day they were measured in, so they are not known to come before its food.
    case 'night':
      // How far a bedtime is from the usual one can go with a worse night. Every other pair within a night is one measurement twice.
      if (y.group === 'night') return x.id === 'bedShift' && ['sleepMinutes', 'deepMinutes', 'remMinutes', 'awakeMinutes'].includes(y.id) ? [0] : [];
      return x.id === 'restingHr' || x.id === 'hrvMs' ? [] : [0];
    case 'food':
      if (y.group !== 'food') return [1];
      return FOOD_TO_FOOD.x.includes(x.id) && FOOD_TO_FOOD.y.includes(y.id) ? [1] : [];
    // The day before is part of the energy score, so moving goes with it by arithmetic.
    case 'move': return y.id === 'energyScore' || y.group === 'move' ? [] : y.group === 'food' ? [0, 1] : [1];
    case 'supplement': return y.group === 'night' ? [1] : [];
    case 'weekend': return y.group === 'night' ? [1] : [0];
  }
}
const FOOD_TO_FOOD = {
  x: ['energyKcal', 'proteinG', 'fibreG', 'addedSugarsG', 'alcohol', 'ultra', 'lastMeal', 'dinnerKcal'],
  y: ['energyKcal', 'snackKcal', 'addedSugarsG', 'score'],
};

type Pairs = { x: number[]; y: number[]; day: number[]; controls: number[][] };

function sides(p: Pairs, yesNo: boolean): { low: Side; high: Side } | undefined {
  const order = p.x.map((v, i) => [v, p.y[i]!] as const).sort((a, b) => a[0] - b[0]);
  const third = Math.floor(order.length / 3);
  const lowTop = yesNo ? 0 : order[third - 1]![0];
  const highFoot = yesNo ? 1 : order[order.length - third]![0];
  if (lowTop >= highFoot) return undefined;
  const low = order.filter(([v]) => v <= lowTop);
  const high = order.filter(([v]) => v >= highFoot);
  if (low.length < MIN_EACH || high.length < MIN_EACH) return undefined;
  const side = (s: typeof order): Side => ({ from: s[0]![0], to: s[s.length - 1]![0], mean: mean(s.map(([, y]) => y)), days: s.length });
  return { low: side(low), high: side(high) };
}

const pick = (p: Pairs, want: (i: number) => boolean): Pairs => {
  const at = p.x.map((_, i) => i).filter(want);
  const of = (v: number[]) => at.map((i) => v[i]!);
  return { x: of(p.x), y: of(p.y), day: of(p.day), controls: p.controls.map(of) };
};

type Tried = { x: Thing; y: Thing; lag: 0 | 1 | 'week'; core: boolean; pairs: Pairs; low: Side; high: Side; r: number; p: number };

const agree = (r: number, low: Side, high: Side): boolean => Math.sign(high.mean - low.mean) === Math.sign(r) && r !== 0;

export function findLinks(rows: readonly DayRow[], weeks: readonly WeekRow[] = [], supplements: readonly { id: string; name: string }[] = []): Findings {
  const things: Thing[] = [...THINGS, ...supplements.map((s): Thing => ({ id: s.id, group: 'supplement', name: s.name, unit: 'share', yesNo: true, high: `you take ${s.name}`, low: `you do not take ${s.name}` }))];
  const byId = new Map(things.map((t) => [t.id, t]));
  const isCore = (x: string, y: string, lag: number): boolean => CORE.some((c) => c[0] === x && c[1] === y && c[2] === lag);
  const at = new Map(rows.map((r) => [r.day, r]));
  const valueOf = (r: DayRow, id: string): number | undefined => (id === 'weekend' ? r.weekend : r.v[id]);
  const start = rows[0]?.day ?? 0;

  const pairsFor = (x: Thing, y: Thing, lag: 0 | 1): Pairs => {
    const out: Pairs = { x: [], y: [], day: [], controls: [] };
    const drift: number[] = [];
    const weekend: number[] = [];
    const eaten: number[] = [];
    // What was eaten the day after also follows from how much was eaten the day itself, so that is taken out too.
    const withEaten = x.group === 'food' && y.group === 'food' && lag === 1 && x.id !== 'energyKcal';
    for (const r of rows) {
      const then = lag === 0 ? r : at.get(r.day + 1);
      const a = valueOf(r, x.id);
      const b = then && valueOf(then, y.id);
      if (then === undefined || a === undefined || b === undefined || (withEaten && r.v.energyKcal === undefined)) continue;
      out.x.push(a);
      out.y.push(b);
      out.day.push(r.day);
      drift.push(r.day - start);
      weekend.push(then.weekend);
      if (withEaten) eaten.push(r.v.energyKcal!);
    }
    out.controls = [drift, ...(x.id === 'weekend' ? [] : [weekend]), ...(withEaten ? [eaten] : [])];
    return out;
  };

  const tried: Tried[] = [];
  const waiting: Waiting[] = [];
  const consider = (x: Thing, y: Thing, lag: 0 | 1 | 'week', pairs: Pairs, core: boolean, need: number): void => {
    const split = pairs.x.length >= need ? sides(pairs, x.yesNo === true && lag !== 'week') : undefined;
    if (!split) {
      if (core) waiting.push({ x, y, lag, have: pairs.x.length, need, ...(pairs.x.length >= need ? { lopsided: true as const } : {}) });
      return;
    }
    tried.push({ x, y, lag, core, pairs, ...split, ...link(pairs.x, pairs.y, pairs.day, pairs.controls) });
  };
  for (const x of things) for (const y of things) for (const lag of lagsOf(x, y)) consider(x, y, lag, pairsFor(x, y, lag), isCore(x.id, y.id, lag), MIN_DAYS);

  const weight: Thing = { id: 'weightChange', group: 'move', name: 'your weight', unit: 'kg', high: '', low: '', more: 'gain more or lose less', less: 'lose more or gain less' };
  for (const id of WEEKLY) {
    const have = weeks.filter((w) => w.v[id] !== undefined && w.v.weightChange !== undefined);
    const p: Pairs = { x: have.map((w) => w.v[id]!), y: have.map((w) => w.v.weightChange!), day: have.map((w) => w.day), controls: [have.map((w) => w.day)] };
    const t = byId.get(id)!;
    // Over weeks a third is only two or three of them, so the split is into halves of the order instead.
    if (p.x.length < MIN_WEEKS) { waiting.push({ x: t, y: weight, lag: 'week', have: p.x.length, need: MIN_WEEKS }); continue; }
    const order = p.x.map((v, i) => [v, p.y[i]!] as const).sort((a, b) => a[0] - b[0]);
    const half = Math.floor(order.length / 2);
    const side = (s: typeof order): Side => ({ from: s[0]![0], to: s[s.length - 1]![0], mean: mean(s.map(([, y]) => y)), days: s.length });
    tried.push({ x: t, y: weight, lag: 'week', core: true, pairs: p, low: side(order.slice(0, half)), high: side(order.slice(-half)), ...link(p.x, p.y, p.day, p.controls) });
  }

  // Two families, each paying for its own number of questions.
  const luck = new Map<Tried, number>();
  for (const core of [true, false]) {
    const family = tried.filter((t) => t.core === core);
    correctForMany(family.map((t) => t.p)).forEach((q, i) => luck.set(family[i]!, q));
  }

  const found = tried.map((t): Finding & { pairs: Pairs } => {
    const n = t.pairs.x.length;
    const half = (want: (i: number) => boolean): number => { const h = pick(t.pairs, want); return link(h.x, h.y, h.day, h.controls).r; };
    const strong = t.p < 0.05;
    const halves = strong && Math.sign(half((i) => i < n / 2)) === Math.sign(t.r) && Math.sign(half((i) => i >= n / 2)) === Math.sign(t.r);
    const predicts = strong ? helpsPredict(t.pairs.x, t.pairs.y, t.pairs.controls) : 0;
    const same = agree(t.r, t.low, t.high);
    const verdict = !strong || !same ? 'none' : luck.get(t)! <= (t.core ? LUCK.core : LUCK.rest) && halves && predicts > 0 && (t.core || n >= MIN_DAYS_REST) ? 'holds' : 'maybe';
    return { id: `${t.x.id}>${t.y.id}>${t.lag}`, x: t.x, y: t.y, lag: t.lag, verdict, core: t.core, r: t.r, days: n, low: t.low, high: t.high, halves, predicts, pairs: t.pairs };
  });

  // Short nights and alcohol the evening before come together. When one leaves nothing for the other, that is said.
  const holding = found.filter((f) => f.verdict === 'holds' && f.lag !== 'week').sort((a, b) => Math.abs(b.r) - Math.abs(a.r));
  for (const [i, f] of holding.entries()) {
    // Only by a stronger one that stands on its own, so two that always come together cannot explain each other away.
    for (const o of holding.slice(0, i)) {
      if (o.mayBe || o.y.id !== f.y.id || o.x.id === f.x.id) continue;
      // Lined up on the day of the outcome, so a night and the evening before it meet.
      const shift = (g: Finding): number => (g.lag === 1 ? 1 : 0);
      const other = new Map(o.pairs.day.map((d, i) => [d + shift(o), o.pairs.x[i]!]));
      const both = pick(f.pairs, (i) => other.has(f.pairs.day[i]! + shift(f)));
      if (both.x.length < MIN_DAYS) continue;
      const left = link(both.x, both.y, both.day, [...both.controls, both.day.map((d) => other.get(d + shift(f))!)]);
      if (left.p > 0.05 && Math.abs(left.r) < Math.abs(f.r) / 2) { f.mayBe = o.x; break; }
    }
  }
  const out = found.map(({ pairs: _pairs, ...f }): Finding => f);
  return { found: out.sort((a, b) => Math.abs(b.r) - Math.abs(a.r)), tried: tried.length, waiting };
}
