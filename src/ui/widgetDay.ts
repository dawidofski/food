import { entriesBetween, getProfile } from '@/data/db';
import { loadReportedEnergy } from '@/data/reportedEnergy';
import { localDayKey, localDayRange } from '@/domain/dayBoundary';
import { isKnownValue } from '@/domain/nutrients';
import { scoreDay } from '@/domain/score';
import { computeTargets } from '@/domain/targets';
import { dayTotals, mealTotals, MEAL_GROUPS, type DayTotals, type MealGroup } from '@/domain/totals';
import { loadDayHealth } from '@/state/dayHealth';
import { askApp, isApp } from '@/state/native';
import { shareHistory } from '@/state/shareHistory';
import { sharedStats } from '@/state/shareStats';
import type { DiaryEntry } from '@/types/diary';
import type { Targets } from '@/types/profile';
import { fmtAmount } from './components/NutrientBar';
import { reading } from './reading';

/** What the widgets on the home screen print. Every figure is already in words, so they can only repeat the diary. */
type Face = {
  /** "924" and "kcal left", as the dial in the diary says them. */
  main: string;
  word: string;
  /** "1,276 of 2,200" */
  of: string;
  /** Each meal's share of the dial, 0 to 1, in the order they are laid on. */
  parts: { meal: MealGroup; share: number }[];
  /** Where the goal is on a dial that has gone past it, 0 to 1. */
  goalAt?: number;
  protein: string;
  proteinOf: string;
  proteinShare: number;
  carbs: string;
  fat: string;
  score?: number;
};
export type WidgetDay = {
  v: 1;
  /** The day `now` is about. On any later one the widgets show `fresh`: nothing eaten yet. */
  date: string;
  now: Face;
  fresh: Face;
};

/** A sum with gaps in it is a floor, and is written as one. */
const grams = (t: DayTotals, k: 'proteinG' | 'carbG' | 'fatG'): string => {
  if (t.entryCount === 0) return '0';
  const v = t.nutrients[k];
  return !isKnownValue(v) || t.coverage[k] === 'unknown' ? '?' : `${fmtAmount(v)}${t.coverage[k] === 'known' ? '' : '+'}`;
};

function face(entries: DiaryEntry[], day: string, t: Targets, whole?: (food: number | undefined) => { score: number } | undefined): Face {
  const total = dayTotals(entries, day);
  const by = mealTotals(entries, day);
  const energy = reading('energyKcal', total, t.energyKcal);
  const kcal = MEAL_GROUPS.map((meal) => ({ meal, kcal: isKnownValue(by[meal].nutrients.energyKcal) ? by[meal].nutrients.energyKcal! : 0 }));
  const eaten = kcal.reduce((n, p) => n + p.kcal, 0);
  const full = Math.max(t.energyKcal, eaten) || 1;
  // The day's score as the diary gives it, once there is food in it.
  const food = scoreDay(total, entries.filter((e) => dayTotals([e], day).entryCount > 0), t)?.score;
  const score = food === undefined ? undefined : whole ? whole(food)?.score : food;
  return {
    main: energy.main,
    word: energy.word,
    of: energy.of.replace(/ kcal$/, ''),
    parts: kcal.filter((p) => p.kcal > 0).map((p) => ({ meal: p.meal, share: p.kcal / full })),
    ...(eaten > t.energyKcal ? { goalAt: t.energyKcal / full } : {}),
    protein: grams(total, 'proteinG'),
    proteinOf: fmtAmount(t.proteinG),
    proteinShare: reading('proteinG', total, t.proteinG).pct / 100,
    carbs: grams(total, 'carbG'),
    fat: grams(total, 'fatG'),
    ...(score !== undefined ? { score } : {}),
  };
}

export async function widgetDay(now: Date): Promise<WidgetDay> {
  const date = localDayKey(now);
  const { fromISO, toISO } = localDayRange(date);
  const [entries, profile, reported, health] = await Promise.all([entriesBetween(fromISO, toISO), getProfile(), loadReportedEnergy(now), loadDayHealth(date)]);
  const targets = computeTargets(profile, now, reported?.kcal);
  return { v: 1, date, now: face(entries, date, targets, health.total), fresh: face([], date, targets) };
}

let latest = 0;

/**
 * Hands today to the widgets, and then the last weeks and the whole history to the other apps the person lets read them.
 * Does nothing in a browser, and none of it ever disturbs the app.
 */
export async function refreshWidgets(now: Date = new Date()): Promise<void> {
  if (!isApp()) return;
  const mine = ++latest;
  try {
    const day = await widgetDay(now);
    // Two changes close together: only what was worked out from the later one is sent.
    if (mine === latest) await askApp('widget.set', day);
  } catch {
    /* they keep what they last showed */
  }
  if (mine !== latest) return;
  try {
    const stats = await sharedStats(now);
    if (mine === latest) await askApp('stats.set', stats);
  } catch {
    /* the other apps keep what they could read before */
  }
  if (mine !== latest) return;
  try {
    await shareHistory(now, () => mine === latest);
  } catch {
    /* what did not get across goes with the next change */
  }
}
