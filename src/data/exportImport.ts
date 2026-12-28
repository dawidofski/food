import {
  LS_PREFIX, allActivities, allBatches, allCustomFoods, allDoses, allEntriesIncludingTombstones, allHealthDays, allSavedMeals, allSupplements, allWorkouts, doseId, getProfile, lsKey, writeImportedRows,
  type ImportRows,
} from '@/data/db';
import { API_KEY_LS } from '@/state/aiSettings';
import { readCheckIns } from '@/state/checkIns';
import { COMPLETE_DAYS_LS, joinCompleteDays } from '@/state/completeDays';
import { readExperiments } from '@/state/experiments';
import { mergeRewards } from '@/state/rewards';
import { LAST_EXPORT_KEY, NUDGE_DISMISSED_KEY } from '@/state/backupReminder';
import { HEALTH_LATER_LS } from '@/state/healthApp';
import { HEALTH_LINK_LS } from '@/state/healthLink';
import { HEVY_KEY_LS, HEVY_STATE_LS, forgetHevySync } from '@/state/hevyKey';
import { MEAL_SLOTS, type Batch, type CustomFood, type DiaryEntry } from '@/types/diary';
import { HEALTH_FIGURES, HEALTH_MAX, type Activity, type HealthDay, type HealthFigure, type Workout } from '@/types/health';
import type { Supplement, SupplementDose } from '@/types/supplement';
import { MAX_ITEM_GRAMS } from '@/domain/resolveItems';
import type { SavedMeal } from '@/domain/savedMeals';
import type { Profile } from '@/types/profile';

/**
 * Export and import: the person's only backup, since the browser can clear its own storage.
 *
 * The file is one JSON document holding every entry (tombstones and superseded revisions included, so
 * history survives), every custom food and batch, every day's health figures, workouts and activities, supplements and what was taken of them, the profile and the settings. The DeepSeek and Hevy keys are
 * deliberately NOT exported: a backup file gets emailed and synced, and a secret does not belong in it.
 *
 * Import is validate-then-write. The whole file is parsed and every record checked BEFORE anything is
 * written, so a malformed file changes nothing; the rows then go in one IndexedDB transaction and the
 * localStorage part is applied with a snapshot to roll back to, so a failure in either store leaves
 * both as they were.
 *
 * One checked field is deliberately permissive rather than strict: an entry's `correctedKeys` may name a figure this
 * build does not have, because a backup written by a newer version would otherwise be refused whole. Such a key cannot
 * produce a wrong figure, only an unnamed one, and the screens skip it. The reasoning is at that check, in `entry`.
 */

export const EXPORT_FORMAT = 'food-diary-export';
export const EXPORT_VERSION = 1;

type ExportFile = {
  format: typeof EXPORT_FORMAT;
  version: number;
  exportedAt: string;
  entries: DiaryEntry[];
  customFoods: CustomFood[];
  batches: Batch[];
  /** Absent in a backup written before daily health data existed, which reads as none. The version is NOT bumped for it. */
  healthDays: HealthDay[];
  /** Absent in a backup written before saved meals existed, which reads as none. The version is NOT bumped for it. */
  savedMeals: SavedMeal[];
  /** Absent in a backup written before workouts existed, which reads as none. The version is NOT bumped for it. */
  workouts: Workout[];
  /** These three are absent in a backup written before version 7 of the store, which reads as none. */
  activities: Activity[];
  supplements: Supplement[];
  supplementDoses: SupplementDose[];
  profile: Profile | null;
  /** localStorage `fd.*` keys other than the profile, the DeepSeek and Hevy keys, and what is true of one phone only. */
  settings: Record<string, string>;
};

const PROFILE_LS = lsKey('profile');
/** Never exported, never imported. */
const EXCLUDED_LS = new Set([PROFILE_LS, API_KEY_LS, HEVY_KEY_LS]);
/** Facts about this phone, such as which helper it is connected to and when a copy was last made from it. Not exported; passed over if a file has them. */
const DEVICE_LS = new Set([...HEALTH_LINK_LS, ...HEVY_STATE_LS, HEALTH_LATER_LS, LAST_EXPORT_KEY, NUDGE_DISMISSED_KEY]);

function readSettings(): Record<string, string> {
  const out: Record<string, string> = {};
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (k?.startsWith(LS_PREFIX) && !EXCLUDED_LS.has(k) && !DEVICE_LS.has(k)) {
      const v = localStorage.getItem(k);
      if (v !== null) out[k] = v;
    }
  }
  return out;
}

export async function exportAll(): Promise<Blob> {
  const file: ExportFile = {
    format: EXPORT_FORMAT,
    version: EXPORT_VERSION,
    exportedAt: new Date().toISOString(),
    entries: await allEntriesIncludingTombstones(),
    customFoods: await allCustomFoods(),
    batches: await allBatches(),
    healthDays: await allHealthDays(),
    savedMeals: await allSavedMeals(),
    workouts: await allWorkouts(),
    activities: await allActivities(),
    supplements: await allSupplements(),
    supplementDoses: await allDoses(),
    profile: await getProfile(),
    settings: readSettings(),
  };
  return new Blob([JSON.stringify(file, null, 2)], { type: 'application/json' });
}

// ---- validation (throws on the first problem; writes nothing) ----

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const fail = (where: string, why: string): never => {
  throw new Error(`The file is not a valid backup: ${where} ${why}.`);
};
const str = (v: unknown, where: string): string => (typeof v === 'string' ? v : fail(where, 'must be text'));
const idOf = (v: unknown, where: string): string => (typeof v === 'string' && v !== '' ? v : fail(where, 'needs an id'));
const num = (v: unknown, where: string): number => (typeof v === 'number' && Number.isFinite(v) ? v : fail(where, 'must be a finite number'));
const bool = (v: unknown, where: string): boolean => (typeof v === 'boolean' ? v : fail(where, 'must be true or false'));
const arr = (v: unknown, where: string): unknown[] => (Array.isArray(v) ? v : fail(where, 'must be a list'));
const obj = (v: unknown, where: string): Obj => (isObj(v) ? v : fail(where, 'must be an object'));
const oneOf = (v: unknown, allowed: readonly string[], where: string): string =>
  typeof v === 'string' && allowed.includes(v) ? v : fail(where, `must be one of ${allowed.join(', ')}`);
const strings = (v: unknown, where: string): void => {
  for (const s of arr(v, where)) str(s, where);
};
const isoDay = (v: unknown, where: string): string => {
  const s = str(v, where);
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  const d = m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : null;
  if (!m || !d || d.getFullYear() !== Number(m[1]) || d.getMonth() !== Number(m[2]) - 1 || d.getDate() !== Number(m[3])) {
    fail(where, 'must be a real date (YYYY-MM-DD)');
  }
  return s;
};
/** An absent key is unknown and fine; a present one must be a real number. */
const numberMap = (v: unknown, where: string): void => {
  for (const [k, x] of Object.entries(obj(v, where))) num(x, `${where}.${k}`);
};

const COVERAGE = ['known', 'partial', 'unknown'];
const FLAG_BOOLS = ['processedMeat', 'redMeat', 'sweetDrink', 'alcohol', 'refinedGrain', 'vegetable', 'fruit', 'legume', 'oilyFish'];

function classification(v: unknown, where: string): void {
  const o = obj(v, where);
  for (const k of FLAG_BOOLS) bool(o[k], `${where}.${k}`);
  oneOf(String(o.novaGroup), ['1', '2', '3', '4'], `${where}.novaGroup`);
}
function coverage(v: unknown, where: string): void {
  for (const [k, x] of Object.entries(obj(v, where))) oneOf(x, COVERAGE, `${where}.${k}`);
}
function fped(v: unknown, where: string): void {
  const o = obj(v, where);
  for (const k of ['vegCupEq', 'fruitCupEq', 'wholeGrainOzEq']) num(o[k], `${where}.${k}`);
}
function refs(v: unknown, where: string): void {
  arr(v, where).forEach((r, i) => {
    const w = `${where}[${i}]`;
    const o = obj(r, w);
    // 'off' is a product scanned from a barcode. A backup written by a later version must still import here.
    oneOf(o.source, ['dataset', 'custom', 'batch', 'off', 'ai'], `${w}.source`);
    str(o.foodId, `${w}.foodId`);
    num(o.grams, `${w}.grams`);
    classification(o.classification, `${w}.classification`);
    if (o.fped !== undefined) fped(o.fped, `${w}.fped`);
  });
}
function time(v: unknown, where: string): void {
  if (!Number.isFinite(new Date(str(v, where)).getTime())) fail(where, 'must be a date and time');
}

function entry(v: unknown, i: number): DiaryEntry {
  const w = `entry ${i + 1}`;
  const o = obj(v, w);
  idOf(o.id, w);
  time(o.at, `${w} time`);
  str(o.rawText, `${w} text`);
  oneOf(o.resolution, ['local', 'ai', 'manual', 'batch'], `${w} resolution`);
  refs(o.items, `${w} items`);
  numberMap(o.nutrients, `${w} nutrients`);
  coverage(o.coverage, `${w} coverage`);
  classification(o.classification, `${w} classification`);
  if (o.fped !== undefined) fped(o.fped, `${w} fped`);
  arr(o.warningsShown, `${w} warnings`);
  oneOf(o.userAction, ['added', 'addedAfterAlternatives', 'cancelled'], `${w} action`);
  oneOf(o.state, ['active', 'deleted', 'superseded'], `${w} state`);
  // Absent means the person never chose a slot, and stays absent. A present value must be a slot this build has, and
  // unlike correctedKeys below an unknown one REJECTS the file: an unknown figure key costs a name, but an unknown slot
  // would put the entry in no group the diary draws. The day view tolerates an unrecognised slot (it lists it under
  // "Earlier"), and that is not a contradiction: a file is a record this build owns, so a wrong slot in one is worth
  // refusing, while a value can still reach the store without passing here (a hand-edited database, a row from a later
  // build), and an entry in no rendered group is invisible, which reads as lost food.
  if (o.meal !== undefined) oneOf(o.meal, [...MEAL_SLOTS], `${w} meal`);
  if (o.timeUnknown !== undefined && o.timeUnknown !== true) fail(`${w} timeUnknown`, 'must be true or left out');
  for (const k of ['loggedAt', 'eatenAt']) if (o[k] !== undefined) time(o[k], `${w} ${k}`);
  for (const k of ['waterMl', 'alcoholG']) if (o[k] !== undefined && num(o[k], `${w} ${k}`) < 0) fail(`${w} ${k}`, 'must not be negative');
  // A tag this build does not know is kept, for the reason given at correctedKeys below.
  for (const k of ['tags', 'tagsGuessed']) if (o[k] !== undefined) strings(o[k], `${w} ${k}`);
  // Absent means no correction. A present value must be a list of strings; anything else is a damaged file.
  // An UNKNOWN string key is accepted: a backup from a newer version may name a figure this build lacks. Such a key
  // cannot produce a wrong figure, only an unnamed one, and the badge and the entry screen both skip it. Refusing the
  // person's only backup over that would be out of proportion (nutrients, coverage and refs take unknown keys too).
  if (o.correctedKeys !== undefined) {
    for (const k of arr(o.correctedKeys, `${w} correctedKeys`)) str(k, `${w} correctedKeys`);
  }
  for (const k of ['supersededBy', 'revisionOf']) if (o[k] !== undefined) str(o[k], `${w} ${k}`);
  return v as DiaryEntry;
}

function savedMeal(v: unknown, i: number): SavedMeal {
  const w = `saved meal ${i + 1}`;
  const o = obj(v, w);
  idOf(o.id, w);
  // Stricter than an entry's refs, and deliberately so. An entry is history: it is reported as it was written,
  // whatever it holds. A saved meal is an instruction to log something again, so a weight the app would not
  // accept from the person must not reach the store through a file either.
  if (typeof o.name !== 'string' || o.name.trim() === '') fail(`${w} name`, 'must say what the meal is called');
  refs(o.refs, `${w} foods`);
  const rs = Array.isArray(o.refs) ? o.refs : [];
  if (rs.length === 0) fail(w, 'has no foods, so it could never be logged');
  rs.forEach((r, j) => {
    const g = (r as { grams?: unknown }).grams;
    if (typeof g !== 'number' || !(g > 0) || g > MAX_ITEM_GRAMS) {
      fail(`${w} foods[${j}].grams`, `must be a weight between 0 and ${MAX_ITEM_GRAMS} g`);
    }
  });
  time(o.savedAt, `${w} time`);
  return v as SavedMeal;
}

function customFood(v: unknown, i: number): CustomFood {
  const w = `custom food ${i + 1}`;
  const o = obj(v, w);
  idOf(o.id, w);
  str(o.name, `${w} name`);
  numberMap(o.nutrientsPer100g, `${w} nutrients`);
  classification(o.classification, `${w} classification`);
  strings(o.allergens, `${w} allergens`);
  const p = obj(o.referencePortion, `${w} portion`);
  str(p.label, `${w} portion label`);
  num(p.grams, `${w} portion grams`);
  strings(o.synonyms, `${w} synonyms`);
  if (o.estimated !== undefined && o.estimated !== true) fail(`${w} estimated`, 'must be true or left out');
  return v as CustomFood;
}

function batch(v: unknown, i: number): Batch {
  const w = `batch ${i + 1}`;
  const o = obj(v, w);
  idOf(o.id, w);
  str(o.name, `${w} name`);
  arr(o.ingredients, `${w} ingredients`).forEach((ing, j) => {
    const io = obj(ing, `${w} ingredient ${j + 1}`);
    str(io.text, `${w} ingredient ${j + 1} text`);
    refs(io.refs, `${w} ingredient ${j + 1} refs`);
    if (io.product !== undefined) {
      const po = obj(io.product, `${w} ingredient ${j + 1} product`);
      // Looked up again by this number when the batch is edited, so it has to be one.
      if (!/^\d{8,14}$/.test(str(po.barcode, `${w} ingredient ${j + 1} barcode`))) fail(`${w} ingredient ${j + 1} barcode`, 'must be 8 to 14 digits');
      str(po.name, `${w} ingredient ${j + 1} product name`);
      if (num(po.grams, `${w} ingredient ${j + 1} grams`) <= 0) fail(`${w} ingredient ${j + 1} grams`, 'must be more than 0');
    }
  });
  num(o.portionCount, `${w} portion count`);
  num(o.portionsRemaining, `${w} portions remaining`);
  if (o.totalCookedGrams !== undefined) num(o.totalCookedGrams, `${w} cooked grams`);
  numberMap(o.nutrientsPerPortion, `${w} nutrients`);
  coverage(o.coverage, `${w} coverage`);
  classification(o.classification, `${w} classification`);
  if (o.allergens !== undefined) strings(o.allergens, `${w} allergens`);
  if (o.fped !== undefined) fped(o.fped, `${w} fped`);
  time(o.cookedAt, `${w} cooked time`);
  return v as Batch;
}

/** Returns null for a day that holds no figure at all: it carries no information, so it is passed over, not rejected. */
function healthDay(v: unknown, i: number): HealthDay | null {
  const o = obj(v, `health day ${i + 1}`);
  const w = typeof o.date === 'string' ? `health day ${i + 1} (${o.date})` : `health day ${i + 1}`;
  const date = isoDay(o.date, `${w} date`);
  // A misspelt figure (`step` for `steps`) must not read as a day with no figures: that is "clear this day", and
  // the figure would be quietly gone. Unlike a top-level field, an unknown key here is a mistake in a record this
  // build owns, so it rejects the file.
  for (const k of Object.keys(o)) {
    if (k !== 'date' && k !== 'typed' && !(HEALTH_FIGURES as readonly string[]).includes(k)) fail(w, `has "${k}", which is not a health figure (expected ${HEALTH_FIGURES.join(', ')})`);
  }
  const row: HealthDay = { date };
  for (const k of HEALTH_FIGURES) {
    const x = o[k];
    if (x === undefined) continue;
    // null is not "unknown" in this file: a figure that is not known is left out, never written as null or 0.
    if (x === null) fail(`${w} ${k}`, 'is empty (null); leave the field out if the figure is not known');
    const n = num(x, `${w} ${k}`);
    if (n < 0) fail(`${w} ${k}`, 'must not be negative');
    if (n > HEALTH_MAX[k]) fail(`${w} ${k}`, `must be between 0 and ${HEALTH_MAX[k]}`);
    row[k] = n;
  }
  if (o.typed !== undefined) {
    if (!Array.isArray(o.typed) || !o.typed.every((k) => (HEALTH_FIGURES as readonly unknown[]).includes(k))) fail(`${w} typed`, 'names something that is not a health figure');
    const typed = (o.typed as HealthFigure[]).filter((k) => row[k] !== undefined);
    if (typed.length > 0) row.typed = typed;
  }
  // Dropping a FIGURE loses information and is refused above (null, a typo, a bad value all throw). Dropping a record
  // that holds none loses nothing, and putHealthDay already treats it the same way (it deletes rather than store it).
  return HEALTH_FIGURES.every((k) => row[k] === undefined) ? null : row;
}

const SET_TYPES = ['normal', 'warmup', 'dropset', 'failure'];
const SET_NUMBERS = ['weightKg', 'reps', 'distanceM', 'durationS'] as const;

function workout(v: unknown, i: number): Workout {
  const w = `workout ${i + 1}`;
  const o = obj(v, w);
  idOf(o.id, w);
  str(o.title, `${w} title`);
  time(o.startAt, `${w} start`);
  if (o.endAt !== undefined) time(o.endAt, `${w} end`);
  arr(o.exercises, `${w} exercises`).forEach((x, j) => {
    const e = obj(x, `${w} exercise ${j + 1}`);
    str(e.title, `${w} exercise ${j + 1} title`);
    arr(e.sets, `${w} exercise ${j + 1} sets`).forEach((y) => {
      const s = obj(y, `${w} set`);
      oneOf(s.type, SET_TYPES, `${w} set type`);
      for (const k of SET_NUMBERS) if (s[k] !== undefined) num(s[k], `${w} set ${k}`);
    });
  });
  return v as Workout;
}

function activity(v: unknown, i: number): Activity {
  const w = `activity ${i + 1}`;
  const o = obj(v, w);
  idOf(o.id, w);
  num(o.type, `${w} type`);
  time(o.startAt, `${w} start`);
  time(o.endAt, `${w} end`);
  if (o.title !== undefined) str(o.title, `${w} title`);
  for (const k of ['kcal', 'distanceM', 'steps', 'avgHr', 'maxHr', 'hardMinutes']) if (o[k] !== undefined) num(o[k], `${w} ${k}`);
  return v as Activity;
}

function supplement(v: unknown, i: number): Supplement {
  const w = `supplement ${i + 1}`;
  const o = obj(v, w);
  idOf(o.id, w);
  if (str(o.name, `${w} name`).trim() === '') fail(`${w} name`, 'is empty');
  str(o.unit, `${w} unit`);
  numberMap(o.amounts, `${w} amounts`);
  num(o.usual, `${w} usual amount`);
  if (o.everyDays !== undefined && num(o.everyDays, `${w} days between`) < 1) fail(`${w} days between`, 'must be 1 or more');
  if (o.weekdays !== undefined) {
    const days = arr(o.weekdays, `${w} days of the week`);
    if (days.length === 0 || !days.every((d) => Number.isInteger(d) && (d as number) >= 1 && (d as number) <= 7) || new Set(days).size !== days.length) fail(`${w} days of the week`, 'must be days from 1 to 7, each once');
    if (o.everyDays !== undefined) fail(`${w} days of the week`, 'cannot go with days between');
  }
  bool(o.active, `${w} active`);
  time(o.addedAt, `${w} time`);
  for (const k of ['brand', 'barcode']) if (o[k] !== undefined) str(o[k], `${w} ${k}`);
  return v as Supplement;
}

function dose(v: unknown, i: number): SupplementDose {
  const w = `supplement taken ${i + 1}`;
  const o = obj(v, w);
  const date = isoDay(o.date, `${w} date`);
  const of = idOf(o.supplementId, w);
  // The id is how a day's doses are found, so one that disagrees with its own day would be lost from view.
  if (o.id !== doseId(date, of)) fail(w, 'has an id that does not match its day');
  str(o.name, `${w} name`);
  str(o.unit, `${w} unit`);
  if (num(o.units, `${w} units`) <= 0) fail(`${w} units`, 'must be more than 0');
  numberMap(o.amounts, `${w} amounts`);
  if (o.everyDays !== undefined && num(o.everyDays, `${w} days between`) < 1) fail(`${w} days between`, 'must be 1 or more');
  if (o.loggedAt !== undefined) time(o.loggedAt, `${w} loggedAt`);
  return v as SupplementDose;
}

const GOAL_KINDS = ['lose', 'hold', 'gain'];

function profile(v: unknown): Profile {
  const o = obj(v, 'profile');
  // Body data is optional (a profile may hold only flags); when present it must be valid.
  if (o.heightCm !== undefined) num(o.heightCm, 'profile height');
  if (o.dob !== undefined) isoDay(o.dob, 'profile date of birth');
  if (o.sex !== undefined) oneOf(o.sex, ['male', 'female', 'unspecified'], 'profile sex');
  if (o.activityLevel !== undefined) oneOf(o.activityLevel, ['sedentary', 'light', 'moderate', 'active', 'veryActive'], 'profile activity level');
  if (o.build !== undefined) oneOf(o.build, ['average', 'muscular'], 'profile build');
  // Shape only, on purpose: a stored 0 or 150 is not clamped or dropped here. The code that uses body fat rejects an
  // implausible value where it is used, so the person can see it and correct it.
  if (o.bodyFatPct !== undefined) num(o.bodyFatPct, 'profile body fat');
  if (o.waistCm !== undefined) num(o.waistCm, 'profile waist');
  // An omitted goal stays absent: it is unknown, never a default of hold.
  if (o.goal !== undefined) {
    const g = obj(o.goal, 'profile goal');
    oneOf(g.kind, GOAL_KINDS, 'profile goal kind');
    if (g.rateKgPerWeek !== undefined) num(g.rateKgPerWeek, 'profile goal rate');
  }
  arr(o.weightLog, 'profile weight log').forEach((w, i) => {
    const wo = obj(w, `weight ${i + 1}`);
    isoDay(wo.date, `weight ${i + 1} date`);
    num(wo.kg, `weight ${i + 1}`);
  });
  strings(o.flaggedAllergens, 'profile allergens');
  strings(o.conditions, 'profile conditions');
  if (o.overrides !== undefined) {
    for (const [k, x] of Object.entries(obj(o.overrides, 'profile overrides'))) {
      // Overrides are plain numbers (Profile['overrides']); a nested map or a flag would make every later profile save throw.
      num(x, `profile override ${k}`);
    }
  }
  return v as Profile;
}

function unique(rows: { id: string }[], what: string): void {
  const seen = new Set<string>();
  for (const r of rows) {
    if (seen.has(r.id)) fail(what, `has the id "${r.id}" more than once`);
    seen.add(r.id);
  }
}
function uniqueDays(rows: HealthDay[]): void {
  const seen = new Set<string>();
  for (const r of rows) {
    if (seen.has(r.date)) fail('health days', `has the day "${r.date}" more than once`);
    seen.add(r.date);
  }
}

type Parsed = { rows: ImportRows; profile: Profile | null; settings: Record<string, string> };

/** Parses and checks the WHOLE file. Throws on the first problem. Touches no store. */
export function parseExport(text: string): Parsed {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error('The file is not a valid backup: it is not readable JSON.');
  }
  const o = obj(raw, 'the file');
  if (o.format !== EXPORT_FORMAT) fail('the file', 'is not a Food Diary export');
  const version = num(o.version, 'version');
  if (version !== EXPORT_VERSION) fail('the file', `is format version ${version}, which this app does not read`);
  const entries = arr(o.entries, 'entries').map(entry);
  const customFoods = arr(o.customFoods, 'custom foods').map(customFood);
  const batches = arr(o.batches, 'batches').map(batch);
  unique(entries, 'entries');
  unique(customFoods, 'custom foods');
  unique(batches, 'batches');
  // An older backup has no healthDays key: that reads as none. A present key must be a list.
  const healthDays = o.healthDays === undefined ? [] : arr(o.healthDays, 'health days').map(healthDay).filter((h): h is HealthDay => h !== null);
  uniqueDays(healthDays);
  // Absent in an older backup, which reads as none. A saved meal is a name and a list of refs; its figures
  // were never stored, so there is nothing here that could restore a wrong number.
  const savedMeals = o.savedMeals === undefined ? [] : arr(o.savedMeals, 'saved meals').map(savedMeal);
  const workouts = o.workouts === undefined ? [] : arr(o.workouts, 'workouts').map(workout);
  unique(workouts, 'workouts');
  const list = <T extends { id: string }>(k: string, what: string, read: (v: unknown, i: number) => T): T[] => {
    const rows = o[k] === undefined ? [] : arr(o[k], what).map(read);
    unique(rows, what);
    return rows;
  };
  const activities = list('activities', 'activities', activity);
  const supplements = list('supplements', 'supplements', supplement);
  const supplementDoses = list('supplementDoses', 'supplements taken', dose);
  const prof = o.profile === null || o.profile === undefined ? null : profile(o.profile);
  const settings: Record<string, string> = {};
  for (const [k, v] of Object.entries(obj(o.settings ?? {}, 'settings'))) {
    if (!k.startsWith(LS_PREFIX)) fail(`setting "${k}"`, `is outside this app's settings`);
    if (EXCLUDED_LS.has(k)) fail(`setting "${k}"`, 'is not something a backup may carry');
    if (DEVICE_LS.has(k)) continue;
    settings[k] = str(v, `setting "${k}"`);
  }
  return { rows: { entries, customFoods, batches, healthDays, savedMeals, workouts, activities, supplements, supplementDoses }, profile: prof, settings };
}

// ---- import ----

function lsSnapshot(): Map<string, string> {
  const m = new Map<string, string>();
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (k?.startsWith(LS_PREFIX)) m.set(k, localStorage.getItem(k) ?? '');
  }
  return m;
}
function lsRestore(snap: Map<string, string>): void {
  for (const k of [...lsSnapshot().keys()]) if (!snap.has(k)) localStorage.removeItem(k);
  for (const [k, v] of snap) localStorage.setItem(k, v);
}

/** What this phone's profile says stays. Weigh-ins on other days, allergens and conditions are added, and what was never filled in here is filled in. */
function joinProfiles(mine: Profile, theirs: Profile): Profile {
  const all = <T>(a: T[], b: T[]): T[] => [...new Set([...a, ...b])];
  const weighed = new Set(mine.weightLog.map((w) => w.date));
  return {
    ...theirs,
    ...mine,
    weightLog: [...mine.weightLog, ...theirs.weightLog.filter((w) => !weighed.has(w.date))].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0)),
    flaggedAllergens: all(mine.flaggedAllergens, theirs.flaggedAllergens),
    conditions: all(mine.conditions, theirs.conditions),
  };
}

/** Settings that are really records, where a merge adds the file's to this phone's. Where both have one, this phone's stays. */
const MERGED: Record<string, (mine: string, theirs: string) => string> = {
  [lsKey('checkIns')]: (mine, theirs) => {
    const [a, b] = [readCheckIns(mine), readCheckIns(theirs)];
    return JSON.stringify(Object.fromEntries([...new Set([...Object.keys(b), ...Object.keys(a)])].map((k) => [k, { ...b[k], ...a[k] }])));
  },
  [lsKey('experiments')]: (mine, theirs) => {
    const a = readExperiments(mine);
    return JSON.stringify([...a, ...readExperiments(theirs).filter((e) => !a.some((x) => x.id === e.id))].sort((x, y) => (x.start < y.start ? -1 : 1)));
  },
  [lsKey('rewards')]: mergeRewards,
  [COMPLETE_DAYS_LS]: joinCompleteDays,
};

/**
 * Validates the whole file, then writes. `merge` adds what is missing and keeps every local row, what the local profile
 * says and local settings; health days, the profile, check-ins, experiments and rewards are joined with the file's; `replace` makes the store match the file. Counts cover entries,
 * custom foods, batches, health days, saved meals, workouts, activities, supplements and doses together. Throws, having changed nothing, if the file is not valid or a
 * store refuses the write.
 */
export async function importAll(file: File, mode: 'merge' | 'replace'): Promise<{ added: number; skipped: number }> {
  const parsed = parseExport(await file.text());
  const before = lsSnapshot();
  try {
    // localStorage first, with a snapshot to return to: it is the part that can fail without a transaction.
    if (mode === 'replace') {
      // Writes first, removals last: a refused write then fails before anything has been taken away.
      if (parsed.profile) localStorage.setItem(PROFILE_LS, JSON.stringify(parsed.profile));
      for (const [k, v] of Object.entries(parsed.settings)) localStorage.setItem(k, v);
      for (const k of before.keys()) {
        if (DEVICE_LS.has(k) || (EXCLUDED_LS.has(k) && k !== PROFILE_LS)) continue;
        if (k === PROFILE_LS ? parsed.profile === null : !(k in parsed.settings)) localStorage.removeItem(k);
      }
    } else {
      if (parsed.profile) {
        const mine = await getProfile();
        localStorage.setItem(PROFILE_LS, JSON.stringify(mine ? joinProfiles(mine, parsed.profile) : parsed.profile));
      }
      for (const [k, v] of Object.entries(parsed.settings)) {
        const mine = before.get(k);
        if (mine === undefined) localStorage.setItem(k, v);
        else if (MERGED[k]) localStorage.setItem(k, MERGED[k](mine, v));
      }
    }
    forgetHevySync();
    return await writeImportedRows(parsed.rows, mode);
  } catch (err) {
    try {
      lsRestore(before);
    } catch {
      /* the original error is the one to report */
    }
    throw err;
  }
}
