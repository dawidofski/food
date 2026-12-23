import type { PartId } from '@/domain/score';
import type { HealthDay, Workout } from '@/types/health';

/**
 * What the days add up to: points, levels, weeks in a row, badges and one challenge a week.
 *
 * Points come for logging a day to the end whatever was eaten, so a bad day is worth writing down, and more come with
 * the day's score. Weeks are what is counted in a row, not days: one bad day never undoes anything.
 */
export type RewardDay = {
  key: string;
  /** Something was logged. */
  logged: boolean;
  /** Logged to the end, going by its energy. */
  full: boolean;
  /** Absent until the day is over: an evening can still undo it. */
  score?: number;
  /** What today comes to so far. */
  soFar?: number;
  /** Today is not. */
  over: boolean;
  met: PartId[];
  /** What the food data could say something about, met or not. */
  known: PartId[];
  oilyFish: boolean;
};

export const GOOD_SCORE = 70;
export const GOOD_DAYS = 5;
const FULL_POINTS = 30;
const PART_POINTS = 10;
export const CHALLENGE_POINTS = 100;

export const pointsOf = (d: Pick<RewardDay, 'logged' | 'full' | 'score'>): number => (d.full ? FULL_POINTS + (d.score ?? 0) : d.logged ? PART_POINTS : 0);

/** The points level `n` starts at: 0, 200, 500, 900, 1400… so each takes a day or so longer than the last. */
export const levelStart = (n: number): number => 50 * (n - 1) * (n + 2);
export function levelOf(points: number): { level: number; into: number; size: number } {
  let level = 1;
  while (points >= levelStart(level + 1)) level++;
  return { level, into: points - levelStart(level), size: levelStart(level + 1) - levelStart(level) };
}

export const isGood = (d: Pick<RewardDay, 'full' | 'score'>): boolean => d.full && (d.score ?? 0) >= GOOD_SCORE;

/** Monday of the week a day key is in. */
export function mondayOf(key: string): string {
  const t = Date.parse(`${key}T12:00:00Z`);
  const back = (new Date(t).getUTCDay() + 6) % 7;
  return new Date(t - back * 86_400_000).toISOString().slice(0, 10);
}
export const addDays = (key: string, n: number): string => new Date(Date.parse(`${key}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

export type WeekStreak = { weeks: number; /** Good days in the week still going. */ now: number; kept: boolean };

/** Whole weeks in a row with five good days. The week still going adds itself once it has them and never breaks the row. */
export function weekStreak(days: readonly RewardDay[], today: string): WeekStreak {
  const good = new Map<string, number>();
  for (const d of days) if (isGood(d)) good.set(mondayOf(d.key), (good.get(mondayOf(d.key)) ?? 0) + 1);
  const thisWeek = mondayOf(today);
  const now = good.get(thisWeek) ?? 0;
  const kept = now >= GOOD_DAYS;
  let weeks = kept ? 1 : 0;
  for (let w = addDays(thisWeek, -7); (good.get(w) ?? 0) >= GOOD_DAYS; w = addDays(w, -7)) weeks++;
  return { weeks, now, kept };
}

/** The longest row of good weeks there has been. */
export function bestStreak(days: readonly RewardDay[]): number {
  const good = new Map<string, number>();
  for (const d of days) if (isGood(d)) good.set(mondayOf(d.key), (good.get(mondayOf(d.key)) ?? 0) + 1);
  const weeks = [...good].filter(([, n]) => n >= GOOD_DAYS).map(([w]) => w).sort();
  let best = 0;
  let run = 0;
  weeks.forEach((w, i) => { run = i > 0 && addDays(weeks[i - 1]!, 7) === w ? run + 1 : 1; best = Math.max(best, run); });
  return best;
}

export type Challenge = { week: string; part: PartId; need: number };

/** The part most often missed in the two weeks before, a day or two better than it went. Undefined with under four days to go by. */
export function pickChallenge(days: readonly RewardDay[], week: string, last?: PartId): Challenge | undefined {
  const before = days.filter((d) => d.full && d.key < week && d.key >= addDays(week, -14));
  if (before.length < 4) return undefined;
  // Never met because nobody knows is not the same as missed, and a challenge on it could not be won.
  const seen = (p: PartId): RewardDay[] => before.filter((d) => d.known.includes(p));
  const perWeek = (p: PartId): number => (seen(p).filter((d) => d.met.includes(p)).length / seen(p).length) * 7;
  const order = (['fibreG', 'produce', 'proteinG', 'sodiumMg', 'satFatG', 'addedSugarsG'] as const)
    // The same one twice running is a nag.
    .filter((part) => part !== last && seen(part).length >= 4)
    .map((part) => ({ part, usual: perWeek(part) }))
    .sort((a, b) => a.usual - b.usual);
  const worst = order[0];
  if (!worst) return undefined;
  return { week, part: worst.part, need: Math.min(6, Math.max(2, Math.floor(worst.usual) + 2)) };
}
export const challengeDays = (c: Challenge, days: readonly RewardDay[]): number => days.filter((d) => d.full && mondayOf(d.key) === c.week && d.met.includes(c.part)).length;

export type BadgeInput = {
  days: readonly RewardDay[];
  health: readonly HealthDay[];
  workouts: readonly Workout[];
  /** The longest row of good weeks so far, kept up or not. */
  streakWeeks: number;
  challengesWon: number;
  experimentsDone: number;
  weightReached: boolean;
};
export type Badge = { id: string; name: string; how: string; /** How far along: [2, 5]. Done when they meet. */ at: [number, number] };

/** The longest run of days next to each other for which `ok` holds. */
function longest(days: readonly { key: string }[], ok: (i: number) => boolean): number {
  let best = 0;
  let run = 0;
  days.forEach((d, i) => {
    run = ok(i) ? (i > 0 && run > 0 && addDays(days[i - 1]!.key, 1) === d.key ? run + 1 : 1) : 0;
    best = Math.max(best, run);
  });
  return best;
}

/** Times an exercise was done heavier than in every workout before it, once it had been done three times. */
function records(workouts: readonly Workout[]): number {
  const best = new Map<string, { kg: number; times: number }>();
  let n = 0;
  for (const w of [...workouts].sort((a, b) => (a.startAt < b.startAt ? -1 : 1))) {
    for (const x of w.exercises) {
      if (/\b(assisted|asistid[oa]s?|con asistencia)\b/i.test(x.title)) continue;
      const kg = Math.max(0, ...x.sets.filter((s) => s.type !== 'warmup' && (s.reps ?? 0) > 0).map((s) => s.weightKg ?? 0));
      if (kg <= 0) continue;
      const b = best.get(x.title) ?? { kg: 0, times: 0 };
      if (b.times >= 3 && kg > b.kg) n++;
      best.set(x.title, { kg: Math.max(b.kg, kg), times: b.times + 1 });
    }
  }
  return n;
}

export function badges(i: BadgeInput): Badge[] {
  const days = [...i.days].sort((a, b) => (a.key < b.key ? -1 : 1));
  const health = [...i.health].map((d) => ({ ...d, key: d.date })).sort((a, b) => (a.key < b.key ? -1 : 1));
  const met = (p: PartId) => (n: number): boolean => days[n]!.full && days[n]!.met.includes(p);
  const count = (ok: (d: RewardDay) => boolean): number => days.filter(ok).length;
  const whole = (d: RewardDay): boolean => d.full && d.over;
  const fish = new Map<string, number>();
  for (const d of days) if (d.oilyFish) fish.set(mondayOf(d.key), (fish.get(mondayOf(d.key)) ?? 0) + 1);
  const all: Badge[] = [
    { id: 'first', name: 'First full day', how: 'Log one whole day', at: [count(whole), 1] },
    { id: 'week', name: 'A week on paper', how: 'Log 7 whole days in a row', at: [longest(days, (n) => whole(days[n]!)), 7] },
    { id: 'month', name: 'Thirty days', how: 'Log 30 whole days', at: [count(whole), 30] },
    { id: 'hundred', name: 'A hundred days', how: 'Log 100 whole days', at: [count(whole), 100] },
    { id: 'score90', name: 'Ninety', how: 'Score 90 on a day', at: [Math.max(0, ...days.filter((d) => d.full).map((d) => d.score ?? 0)), 90] },
    { id: 'protein5', name: 'Protein five', how: 'Reach your protein 5 days in a row', at: [longest(days, met('proteinG')), 5] },
    { id: 'fibre', name: 'Fibre day', how: 'Reach your fibre target on a day', at: [count((d) => d.full && d.met.includes('fibreG')), 1] },
    { id: 'produce3', name: 'Market basket', how: 'Eat about 400 g of fruit and vegetables 3 days in a row', at: [longest(days, met('produce')), 3] },
    { id: 'salt5', name: 'Easy on the salt', how: 'Eat about enough and stay under the sodium limit, 5 days in a row', at: [longest(days, met('sodiumMg')), 5] },
    { id: 'fish2', name: 'Two fish', how: 'Eat oily fish on 2 days in one week', at: [Math.max(0, ...fish.values()), 2] },
    { id: 'goodweek', name: 'Good week', how: `Have ${GOOD_DAYS} good days in one week`, at: [Math.min(1, i.streakWeeks), 1] },
    { id: 'goodmonth', name: 'Four in a row', how: 'Have 4 good weeks in a row', at: [i.streakWeeks, 4] },
    { id: 'challenge', name: 'Challenger', how: 'Win a weekly challenge', at: [i.challengesWon, 1] },
    { id: 'challenge5', name: 'Five challenges', how: 'Win 5 weekly challenges', at: [i.challengesWon, 5] },
    { id: 'steps', name: 'Ten thousand', how: 'Walk 10,000 steps in a day', at: [Math.max(0, ...health.map((d) => d.steps ?? 0)), 10_000] },
    { id: 'sleep5', name: 'Well rested', how: 'Sleep 7 hours or more 5 nights in a row', at: [longest(health, (n) => (health[n]!.sleepMinutes ?? 0) >= 420), 5] },
    { id: 'record', name: 'New record', how: 'Lift more than ever before in an exercise', at: [records(i.workouts), 1] },
    { id: 'experiment', name: 'Scientist', how: 'Finish an experiment', at: [i.experimentsDone, 1] },
    { id: 'weight', name: 'Target weight', how: 'Reach your target weight', at: [i.weightReached ? 1 : 0, 1] },
  ];
  return all.map((b) => ({ ...b, at: [Math.min(b.at[0], b.at[1]), b.at[1]] }));
}
