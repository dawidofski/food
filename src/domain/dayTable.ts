import { localDayKey } from '@/domain/dayBoundary';
import { byDay, wellLogged } from '@/domain/overview';
import { energyScore } from '@/domain/healthScore';
import { addDays } from '@/domain/rewards';
import { volumeOf } from '@/domain/progress';
import { sessionsOf, minutesOf } from '@/domain/workoutEnergy';
import { completeDayValue, dayTotals, mealTotals } from '@/domain/totals';
import type { DiaryEntry, MealSlot } from '@/types/diary';
import type { Activity, HealthDay, Workout } from '@/types/health';
import type { NutrientKey } from '@/types/nutrients';
import type { SupplementDose } from '@/types/supplement';

/**
 * Everything known about each finished day, side by side, for comparing one thing with another. An absent value is
 * unknown and its day is then left out of that comparison, never counted as nothing.
 */
export type DayValues = Partial<Record<string, number>>;
export type DayRow = { key: string; /** Days since 1970, so a gap in the diary is seen as a gap. */ day: number; weekend: 0 | 1; v: DayValues };

export type DayTableInput = {
  /** Finished days, oldest first. Today is not one, but its entries before dawn belong to the last of these evenings. */
  keys: readonly string[];
  entries: readonly DiaryEntry[];
  health: readonly HealthDay[];
  workouts: readonly Workout[];
  activities: readonly Activity[];
  /** The day training was last read in. Up to the day before it, a day without any is a rest day. */
  trainingRead?: string;
  doses: readonly SupplementDose[];
  maintenanceKcal: number;
  /** The day the phone was last read, whose steps may not be the whole day's. */
  cutDay?: string;
  scoreOf?: (key: string) => number | undefined;
};

export const dayNumber = (key: string): number => Math.round(Date.parse(`${key}T00:00:00Z`) / 86_400_000);

/** Food logged after two in the afternoon, by the clock. */
export const LATE_CAFFEINE_HOUR = 14;
/** A bite counts as a meal for "last meal" from this many kcal: a coffee does not. */
const MEAL_KCAL = 50;
/** Before this hour it is still the evening before. */
const DAWN = 4;

const FOOD: readonly NutrientKey[] = ['energyKcal', 'proteinG', 'carbG', 'fatG', 'satFatG', 'sugarsG', 'addedSugarsG', 'fibreG', 'sodiumMg', 'caffeineMg'];
const HEALTH = ['sleepMinutes', 'deepMinutes', 'remMinutes', 'awakeMinutes', 'sleepScore', 'restingHr', 'hrvMs'] as const;

/** Nights before this one that say when the person usually goes to bed, and how many of them it takes. */
const BED_NIGHTS = 14;
const BED_MIN = 5;
/** How far a bedtime was from the usual one, in minutes, either way. Undefined until there is a usual one. */
function bedShift(key: string, health: ReadonlyMap<string, HealthDay>): number | undefined {
  const bed = health.get(key)?.bedAt;
  if (bed === undefined) return undefined;
  const before: number[] = [];
  for (let n = 1; n <= BED_NIGHTS; n++) {
    const b = health.get(addDays(key, -n))?.bedAt;
    if (b !== undefined) before.push(b);
  }
  return before.length < BED_MIN ? undefined : Math.abs(bed - before.reduce((a, b) => a + b, 0) / before.length);
}

/** Health Connect's number for a walk, which is not training. */
const WALK = 79;
const SHORTEST_TRAINING_MIN = 15;

/** Each workout's lifted weight as a percentage of what that same workout came to on average over these days. Three of a kind at least. */
function liftedVsUsual(workouts: readonly Workout[], from: string): Map<string, number> {
  const by = new Map<string, { day: string; kg: number }[]>();
  for (const w of workouts) {
    const kg = volumeOf(w);
    if (kg <= 0 || localDayKey(w.startAt) < from) continue;
    const id = w.title.trim().toLowerCase();
    by.set(id, [...(by.get(id) ?? []), { day: localDayKey(w.startAt), kg }]);
  }
  const all = new Map<string, number[]>();
  for (const list of by.values()) {
    if (list.length < 3) continue;
    const usual = list.reduce((n, x) => n + x.kg, 0) / list.length;
    for (const x of list) all.set(x.day, [...(all.get(x.day) ?? []), (x.kg / usual) * 100]);
  }
  return new Map([...all].map(([day, v]) => [day, v.reduce((a, b) => a + b, 0) / v.length]));
}

const hourOf = (e: DiaryEntry): number => new Date(e.at).getHours() + new Date(e.at).getMinutes() / 60;

function foodOf(entries: DiaryEntry[], nextDay: DiaryEntry[], key: string, maintenanceKcal: number): DayValues {
  const total = dayTotals(entries, key);
  // A day logged by half looks like a day of eating little, which would invent links of its own.
  if (!wellLogged(total, maintenanceKcal)) return {};
  const v: DayValues = {};
  for (const k of FOOD) {
    const x = completeDayValue(total, k);
    if (x !== undefined) v[k] = x;
  }
  v.alcohol = entries.some((e) => e.classification?.alcohol) ? 1 : 0;
  // Only the food data says how processed a food is. For someone's own or a scanned food it may simply not be known.
  if (entries.every((e) => e.items.every((r) => r.source === 'dataset' && !r.scanned))) v.ultra = entries.filter((e) => e.classification?.novaGroup === 4).length;
  if (total.vegCoverage === 'known') v.produce = total.vegCupEq + entries.reduce((n, e) => n + (e.fped?.fruitCupEq ?? 0), 0);

  const meals = mealTotals(entries, key);
  if (meals.earlier.entryCount === 0) {
    const of = (m: MealSlot, k: NutrientKey): number | undefined => (meals[m].entryCount === 0 ? 0 : completeDayValue(meals[m], k));
    const set = (name: string, x: number | undefined) => { if (x !== undefined) v[name] = x; };
    set('snackKcal', of('snack', 'energyKcal'));
    set('breakfastProtein', of('breakfast', 'proteinG'));
    if (meals.dinner.entryCount > 0) set('dinnerKcal', of('dinner', 'energyKcal'));
    const breakfast = of('breakfast', 'energyKcal');
    if (breakfast !== undefined && v.energyKcal !== undefined) v.afterBreakfastKcal = v.energyKcal - breakfast;
  }
  if (entries.every((e) => !e.timeUnknown)) {
    const evening = [
      ...entries.filter((e) => hourOf(e) >= DAWN).map((e) => ({ hour: hourOf(e), n: e.nutrients })),
      ...nextDay.filter((e) => !e.timeUnknown && hourOf(e) < DAWN).map((e) => ({ hour: hourOf(e) + 24, n: e.nutrients })),
    ];
    // Food whose energy nobody knows may have been a meal, so the latest of those decides whether this can be said.
    const last = evening.filter((e) => e.n.energyKcal === undefined || e.n.energyKcal >= MEAL_KCAL).sort((a, b) => b.hour - a.hour)[0];
    if (last?.n.energyKcal !== undefined) v.lastMeal = last.hour;
    const late = evening.filter((e) => e.hour >= LATE_CAFFEINE_HOUR);
    if (late.every((e) => e.n.caffeineMg !== undefined) && v.caffeineMg !== undefined) v.lateCaffeine = late.reduce((n, e) => n + e.n.caffeineMg!, 0);
  }
  return v;
}

export const supplementVar = (id: string): string => `supplement:${id}`;

export function dayTable(i: DayTableInput): DayRow[] {
  const days = byDay(i.entries);
  const health = new Map(i.health.map((d) => [d.date, d]));
  const sports = sessionsOf(i.workouts, i.activities, undefined).others.filter((a) => a.type !== WALK && (minutesOf(a) ?? 0) >= SHORTEST_TRAINING_MIN);
  const trained = new Set([...i.workouts, ...sports].map((w) => localDayKey(w.startAt)));
  const firstWorkout = [...trained].sort()[0];
  const lifted = liftedVsUsual(i.workouts, i.keys[0] ?? '');
  const taken = new Map<string, Set<string>>();
  for (const d of i.doses) taken.set(d.supplementId, (taken.get(d.supplementId) ?? new Set<string>()).add(d.date));
  const spans = [...taken].map(([id, on]) => { const s = [...on].sort(); return { id, on, first: s[0]!, last: s[s.length - 1]! }; });

  return i.keys.map((key): DayRow => {
    const v = foodOf(days.get(key) ?? [], days.get(addDays(key, 1)) ?? [], key, i.maintenanceKcal);
    const h = health.get(key);
    for (const k of HEALTH) if (h?.[k] !== undefined) v[k] = h[k];
    if (h?.steps !== undefined && key !== i.cutDay) v.steps = h.steps;
    // Before the first one the app was told of, and after it last looked, a day without training is not known to be a rest day.
    if (trained.has(key)) v.trained = 1;
    else if (firstWorkout !== undefined && key > firstWorkout && i.trainingRead !== undefined && key < i.trainingRead) v.trained = 0;
    const l = lifted.get(key);
    if (l !== undefined) v.lifted = l;
    // Between the first and the last time it was ticked. Outside that, not ticked may only mean not told.
    for (const s of spans) if (key >= s.first && key <= s.last) v[supplementVar(s.id)] = s.on.has(key) ? 1 : 0;
    // Hours on the clock, going on past midnight, so half past twelve comes after half past eleven.
    if (h?.bedAt !== undefined) v.bedtime = 12 + h.bedAt / 60;
    const shift = bedShift(key, health);
    if (shift !== undefined) v.bedShift = shift;
    const energy = energyScore(key, health);
    if (energy !== undefined) v.energyScore = energy.score;
    const score = v.energyKcal === undefined ? undefined : i.scoreOf?.(key);
    if (score !== undefined) v.score = score;
    const at = new Date(`${key}T12:00:00`).getDay();
    return { key, day: dayNumber(key), weekend: at === 0 || at === 6 ? 1 : 0, v };
  });
}

export type WeekRow = { day: number; v: DayValues };

/**
 * The stretches between weigh-ins about a week apart, for what only shows over a week: weight. The change is a week's
 * worth, and each average needs four days, so a stretch that was hardly recorded says nothing.
 */
export function weekTable(rows: readonly DayRow[], weights: readonly { date: string; kg: number }[]): WeekRow[] {
  const on = weights.map((w) => ({ day: dayNumber(w.date), kg: w.kg })).sort((a, b) => a.day - b.day);
  const out: WeekRow[] = [];
  for (let i = 0; i < on.length;) {
    const from = on[i]!;
    const next = on.findIndex((w) => w.day - from.day >= 6);
    if (next < 0) break;
    const to = on[next]!;
    // Skipping only the first of these keeps a long gap from swallowing the weigh-ins before it.
    if (to.day - from.day > 10) { i++; continue; }
    i = next;
    const week = rows.filter((r) => r.day >= from.day && r.day < to.day);
    const v: DayValues = { weightChange: ((to.kg - from.kg) / (to.day - from.day)) * 7 };
    for (const k of ['energyKcal', 'proteinG', 'steps', 'sleepMinutes', 'trained']) {
      const have = week.map((d) => d.v[k]).filter((x): x is number => x !== undefined);
      if (have.length >= 4) v[k] = have.reduce((a, b) => a + b, 0) / have.length;
    }
    if (v.trained !== undefined) v.trained *= 7;
    out.push({ day: out.length, v });
  }
  return out;
}
