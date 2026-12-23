import { allHealthDays, allWorkouts, entriesBetween, getProfile, lsKey } from '@/data/db';
import { loadReportedEnergy } from '@/data/reportedEnergy';
import { localDayKey, localDayRange } from '@/domain/dayBoundary';
import { EXPERIMENT_DAYS } from '@/domain/experiments';
import { byDay, wellLogged } from '@/domain/overview';
import { latestWeight } from '@/domain/progress';
import { addDays, badges, bestStreak, CHALLENGE_POINTS, challengeDays, levelOf, mondayOf, pickChallenge, pointsOf, weekStreak, type Badge, type Challenge, type RewardDay, type WeekStreak } from '@/domain/rewards';
import { LASTING, PART_IDS, scoreDay } from '@/domain/score';
import { computeTargets } from '@/domain/targets';
import { dayTotals } from '@/domain/totals';
import { getExperiments } from '@/state/experiments';
import { getGoals } from '@/state/goals';
import type { PartId } from '@/domain/score';
import type { DiaryEntry } from '@/types/diary';
import type { Targets } from '@/types/profile';

/**
 * The person's rewards, worked out from the diary each time and remembered where that matters.
 *
 * A finished day keeps the score it had: targets move with weight and with what the watch reports, and points or a badge
 * must not disappear because of it. It is worked out again only when what was logged on that day changes.
 */
const KEY = lsKey('rewards');

/** `[what was logged, logged to the end, score or -1, parts met as bits, parts known as bits]` */
type Row = [stamp: string, full: 0 | 1, score: number, met: number, known: number];
type Held = { days: Record<string, Row>; badges: Record<string, string>; seen: string[]; seenLevel: number; challenge?: Challenge; won: string[] };

function held(raw: string | null = localStorage.getItem(KEY)): Held {
  const none: Held = { days: {}, badges: {}, seen: [], seenLevel: 1, won: [] };
  try {
    const o = JSON.parse(raw ?? '{}') as Partial<Held> | null;
    if (typeof o !== 'object' || o === null) return none;
    const days: Record<string, Row> = {};
    for (const [k, r] of Object.entries(o.days ?? {})) {
      if (Array.isArray(r) && typeof r[0] === 'string' && [r[1], r[2], r[3], r[4]].every((n) => typeof n === 'number' && Number.isFinite(n))) days[k] = r;
    }
    const c = o.challenge;
    const good = c && typeof c.week === 'string' && PART_IDS.includes(c.part) && Number.isInteger(c.need);
    return {
      days,
      badges: typeof o.badges === 'object' && o.badges !== null ? Object.fromEntries(Object.entries(o.badges).filter(([, on]) => typeof on === 'string' && Number.isFinite(Date.parse(on)))) : {},
      seen: Array.isArray(o.seen) ? o.seen : [],
      seenLevel: typeof o.seenLevel === 'number' ? o.seenLevel : 1,
      won: Array.isArray(o.won) ? o.won : [],
      ...(good ? { challenge: c } : {}),
    };
  } catch {
    return none;
  }
}
/** A store that refuses the write costs a reward its memory, never the screen. */
function keep(h: Held): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(h));
  } catch {
    /* worked out again next time */
  }
}

/** Changes whenever an entry of the day is added, corrected or removed: each of those gives other ids. */
function stampOf(entries: readonly DiaryEntry[]): string {
  let h = 5381;
  for (const c of entries.map((e) => e.id).sort().join('|')) h = ((h * 33) ^ c.charCodeAt(0)) >>> 0;
  return `${entries.length}.${h.toString(36)}`;
}

export type Rewards = {
  days: RewardDay[];
  points: number;
  level: { level: number; into: number; size: number };
  streak: WeekStreak;
  challenge?: Challenge & { done: number; won: boolean };
  badges: (Badge & { earned?: string })[];
  /** Earned since the person last looked. */
  fresh: { badges: Badge[]; level?: number };
};

export async function loadRewards(now: Date): Promise<Rewards> {
  const today = localDayKey(now);
  const [profile, entries, health, workouts, reported] = await Promise.all([
    getProfile(), entriesBetween('1970-01-01T00:00:00Z', localDayRange(today).toISO), allHealthDays(), allWorkouts(), loadReportedEnergy(now),
  ]);
  const targets: Targets = computeTargets(profile, now, reported?.kcal);
  const h = held();
  const rows: Record<string, Row> = {};
  const days = [...byDay(entries)].sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([key, list]): RewardDay => {
    const stamp = stampOf(list);
    let row = h.days[key];
    if (row?.[0] !== stamp || key >= today) {
      const total = dayTotals(list, key);
      const s = scoreDay(total, list, targets);
      const bits = (has: (id: PartId) => boolean): number => PART_IDS.reduce((n, id, i) => n + (has(id) ? 1 << i : 0), 0);
      row = [stamp, wellLogged(total, targets.maintenanceKcal) ? 1 : 0, s?.score ?? -1, bits((id) => s?.met.includes(id) === true), bits((id) => s?.parts.find((p) => p.id === id)?.share !== undefined)];
    }
    if (key < today) rows[key] = row;
    const [, full, score, met, known] = row;
    const over = key < today;
    // Nothing is given for today that the evening could still take back.
    return {
      key, logged: true, full: full === 1, over, met: PART_IDS.filter((id, i) => met & (1 << i) && (over || LASTING.includes(id))), known: PART_IDS.filter((_, i) => known & (1 << i)), oilyFish: list.some((e) => e.classification?.oilyFish === true),
      ...(score >= 0 ? (over ? { score } : { soFar: score }) : {}),
    };
  });

  const week = mondayOf(today);
  const won = new Set(h.won);
  const settle = (c: Challenge | undefined): void => { if (c && challengeDays(c, days) >= c.need) won.add(c.week); };
  settle(h.challenge);
  const challenge = h.challenge?.week === week ? h.challenge : pickChallenge(days, week, h.challenge?.part);
  settle(challenge);

  const streak = weekStreak(days, today);
  const goal = getGoals().weight;
  const kg = latestWeight(profile)?.kg;
  const list = badges({
    days, health, workouts, streakWeeks: bestStreak(days), challengesWon: won.size,
    experimentsDone: getExperiments().filter((e) => !e.stoppedOn && today > addDays(e.start, EXPERIMENT_DAYS)).length,
    weightReached: goal !== undefined && kg !== undefined && goal.startKg !== goal.targetKg && (goal.targetKg < goal.startKg ? kg <= goal.targetKg : kg >= goal.targetKg),
  });
  const earned = { ...h.badges };
  for (const b of list) if (b.at[0] >= b.at[1]) earned[b.id] ??= today;

  const points = days.reduce((n, d) => n + pointsOf(d), 0) + won.size * CHALLENGE_POINTS;
  const level = levelOf(points);
  keep({ ...h, days: rows, badges: earned, won: [...won], ...(challenge ? { challenge } : {}) });
  return {
    days, points, level, streak,
    ...(challenge ? { challenge: { ...challenge, done: challengeDays(challenge, days), won: won.has(challenge.week) } } : {}),
    badges: list.map((b) => ({ ...b, ...(earned[b.id] ? { earned: earned[b.id]! } : {}) })),
    fresh: { badges: list.filter((b) => earned[b.id] && !h.seen.includes(b.id)), ...(level.level > h.seenLevel ? { level: level.level } : {}) },
  };
}

/**
 * Two phones' rewards as one, for a backup merged into a diary that has some of its own: badges at their earliest date,
 * every challenge won, and the days this phone has not scored. One that cannot be read counts as empty.
 */
export function mergeRewards(mine: string, theirs: string): string {
  const [a, b] = [held(mine), held(theirs)];
  const badges = { ...b.badges };
  for (const [id, on] of Object.entries(a.badges)) badges[id] = badges[id] && badges[id] < on ? badges[id] : on;
  return JSON.stringify({ ...b, ...a, badges, days: { ...b.days, ...a.days }, won: [...new Set([...b.won, ...a.won])], seen: [...new Set([...b.seen, ...a.seen])], seenLevel: Math.max(a.seenLevel, b.seenLevel) });
}

/** The person has seen what is new, so it is not announced again. */
export function markSeen(r: Rewards): void {
  const h = held();
  keep({ ...h, seen: [...new Set([...h.seen, ...r.badges.filter((b) => b.earned).map((b) => b.id)])], seenLevel: Math.max(h.seenLevel, r.level.level) });
}

/** The score each finished day was given. */
export const scoresOf = (r: Rewards): Map<string, number> => new Map(r.days.flatMap((d) => (d.score === undefined ? [] : [[d.key, d.score] as const])));
