import { dayNumber as dayOf, type DayRow } from '@/domain/dayTable';
import { lagsOf, THINGS, type Thing } from '@/domain/findings';
import { link, mean } from '@/domain/stats';

/**
 * One change kept for two weeks, against the four weeks before it. Stronger than a link that was only noticed, because
 * the person decided when it happened, but still a before and after: something else may have changed in the same weeks.
 *
 * Whether a day kept to it is read from what was logged or measured, so an experiment asks for no extra typing.
 */
export type Rule = { id: string; x: string; name: string; /** The outcome offered first. */ first: string; kept: (v: number) => boolean };

export const RULES: readonly Rule[] = [
  { id: 'noLateCaffeine', x: 'lateCaffeine', name: 'No caffeine after 14:00 (decaf is fine)', first: 'sleepMinutes', kept: (v) => v < 10 },
  { id: 'earlyLastMeal', x: 'lastMeal', name: 'Last meal before 22:00', first: 'sleepMinutes', kept: (v) => v < 22 },
  { id: 'proteinBreakfast', x: 'breakfastProtein', name: 'At least 25 g of protein at breakfast', first: 'snackKcal', kept: (v) => v >= 25 },
  { id: 'noAlcohol', x: 'alcohol', name: 'No alcohol', first: 'sleepMinutes', kept: (v) => v === 0 },
  { id: 'sleep7', x: 'sleepMinutes', name: 'At least 7 hours of sleep', first: 'energyKcal', kept: (v) => v >= 420 },
  { id: 'steps8000', x: 'steps', name: 'At least 8,000 steps', first: 'sleepMinutes', kept: (v) => v >= 8000 },
  { id: 'fibre30', x: 'fibreG', name: 'At least 30 g of fibre', first: 'snackKcal', kept: (v) => v >= 30 },
];
const WATCH = ['sleepMinutes', 'deepMinutes', 'awakeMinutes', 'hrvMs', 'restingHr', 'energyScore', 'energyKcal', 'snackKcal', 'score'];

export const EXPERIMENT_DAYS = 14;
export const BEFORE_DAYS = 28;
/** Fewer days than this on either side and it is not judged. */
export const MIN_SIDE = 8;

export type Experiment = { id: string; rule: string; watch: string; /** First day, a local day key. */ start: string; stoppedOn?: string };

const thing = (id: string): Thing => THINGS.find((t) => t.id === id)!;
/** What a change can be judged by: only things that come after it. */
export const watchable = (r: Rule): Thing[] => WATCH.map(thing).filter((y) => lagsOf(thing(r.x), y).length > 0);

/** How many days after the change its outcome is read: tonight's sleep and tomorrow's snacks are both the day after. */
export const lagOf = (r: Rule, watch: string): 0 | 1 => lagsOf(thing(r.x), thing(watch))[0] ?? 0;

export type Progress = {
  /** Finished days of it so far, and how many of those are known to have kept to it. */
  gone: number;
  kept: number;
  unknown: number;
  over: boolean;
};

export function progressOf(e: Experiment, rows: readonly DayRow[], today: string): Progress {
  const rule = RULES.find((r) => r.id === e.rule)!;
  const from = dayOf(e.start);
  const during = rows.filter((r) => r.day >= from && r.day < from + EXPERIMENT_DAYS && r.key < today);
  const v = during.map((r) => r.v[rule.x]);
  return {
    gone: Math.max(0, Math.min(EXPERIMENT_DAYS, dayOf(today) - from)),
    kept: v.filter((x) => x !== undefined && rule.kept(x)).length,
    unknown: Math.max(0, Math.min(EXPERIMENT_DAYS, dayOf(today) - from)) - v.filter((x) => x !== undefined).length,
    // A day more than the two weeks: the last night is only known the morning after.
    over: dayOf(today) - from > EXPERIMENT_DAYS,
  };
}

/** What the last four weeks already hold: days the change was kept without trying, and days the outcome is known. */
export function beforeOf(rule: Rule, watch: string, rows: readonly DayRow[], today: string): { kept: number; known: number; watched: number } {
  const last = rows.filter((r) => r.key < today && r.day >= dayOf(today) - BEFORE_DAYS);
  const known = last.map((r) => r.v[rule.x]).filter((v): v is number => v !== undefined);
  return { kept: known.filter(rule.kept).length, known: known.length, watched: last.filter((r) => r.v[watch] !== undefined).length };
}

export type Result =
  | { kind: 'too-few'; during: number; before: number }
  | { kind: 'judged'; before: number; during: number; beforeDays: number; duringDays: number; /** The difference is more than luck would usually give. */ clear: boolean; /** It was already moving in the weeks before, so the difference says little. */ drifting: boolean };

const pickBefore = (x: readonly number[], v: readonly number[]): number[] => v.filter((_, i) => x[i] === 0);

export function resultOf(e: Experiment, rows: readonly DayRow[]): Result {
  const rule = RULES.find((r) => r.id === e.rule)!;
  const lag = lagOf(rule, e.watch);
  const at = new Map(rows.map((r) => [r.day, r]));
  const from = dayOf(e.start);
  const x: number[] = [];
  const y: number[] = [];
  const day: number[] = [];
  const weekend: number[] = [];
  for (const r of rows) {
    if (r.day < from - BEFORE_DAYS || r.day >= from + EXPERIMENT_DAYS) continue;
    const then = at.get(r.day + lag);
    const v = then?.v[e.watch];
    const did = r.v[rule.x];
    // Before, every day counts as it was. During, only the days that kept to it: the others are no test of it.
    if (then === undefined || v === undefined || (r.day >= from && (did === undefined || !rule.kept(did)))) continue;
    x.push(r.day >= from ? 1 : 0);
    y.push(v);
    day.push(r.day);
    weekend.push(then.weekend);
  }
  const during = y.filter((_, i) => x[i] === 1);
  const before = y.filter((_, i) => x[i] === 0);
  if (during.length < MIN_SIDE || before.length < MIN_SIDE) return { kind: 'too-few', during: during.length, before: before.length };
  const { r, p } = link(x, y, day, [weekend]);
  const was = pickBefore(x, y);
  const wasDay = pickBefore(x, day);
  const same = Math.sign(mean(during) - mean(before)) === Math.sign(r);
  return { kind: 'judged', before: mean(before), during: mean(during), beforeDays: before.length, duringDays: during.length, clear: same && p < 0.05, drifting: link(wasDay, was, wasDay, [pickBefore(x, weekend)]).p < 0.1 };
}
