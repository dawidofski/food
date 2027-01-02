import { daysPerDose } from '@/domain/doseDays';
import { deleteDB, openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { Batch, CustomFood, DiaryEntry } from '@/types/diary';
import type { OffProduct } from '@/types/food';
import { HEALTH_FIGURES, HEALTH_MAX, type Activity, type HealthDay, type Workout } from '@/types/health';
import type { Supplement, SupplementDose } from '@/types/supplement';
import type { SavedMeal } from '@/domain/savedMeals';
import type { Profile } from '@/types/profile';
import type { AppFile } from '@/state/appFiles';

/**
 * Local persistence. Entries, custom foods and batches live in IndexedDB; the profile (and any
 * settings) live in localStorage under the `fd.` prefix. The profile is entered at first run and
 * never committed to the repository.
 *
 * "No silent add, no silent removal": entries are never hard-deleted and the API cannot rewrite
 * history. `addEntry` is insert-only, `deleteEntry` tombstones an active row, `reviseEntry`
 * supersedes the original. No diary entry is ever hard-deleted; the things the person made themselves can be
 * (`deleteCustomFood`, `deleteBatch`, `deleteSavedMeal`), and `eraseEverything` clears the lot. Entry nutrients are
 * snapshotted at commit time and nothing here recomputes them.
 */

interface FoodDiaryDB extends DBSchema {
  entries: { key: string; value: DiaryEntry; indexes: { at: string } };
  customFoods: { key: string; value: CustomFood };
  batches: { key: string; value: Batch };
  /** Products scanned from a barcode and read from Open Food Facts, keyed by barcode. A cache, not history. */
  offProducts: { key: string; value: OffProduct };
  /** What the owner types in or imports from Samsung Health, one row per local day. Not food, so not in `entries`. */
  healthDays: { key: string; value: HealthDay };
  /** Workouts read from Hevy. */
  workouts: { key: string; value: Workout };
  /** Walks, runs and other exercise read from Health Connect. */
  activities: { key: string; value: Activity };
  /** What the owner takes, with the amounts on its label. */
  supplements: { key: string; value: Supplement };
  /** What was taken of each on each day, with the amounts as they were then. */
  supplementDoses: { key: string; value: SupplementDose };
  /** Meals the owner named so they can log them again. Refs only: the foods are looked up fresh each time. */
  savedMeals: { key: string; value: SavedMeal };
  /**
   * Handles for files on the device the owner picked, such as the one the automatic backup overwrites.
   *
   * A handle is a live reference to a real file outside the browser, not a copy of it and not a path: it cannot
   * be read from a backup file, and it means nothing on another device. That is why it is here and not in the
   * export. The permission to use it is held by the browser, separately, and can lapse.
   */
  fileHandles: { key: string; value: StoredFileHandle };
}

/**
 * A file the owner chose, kept so the app can write to that same file again.
 *
 * `lastWrittenAt` lives HERE, on the row, rather than in a setting of its own: a date kept apart from the file
 * it describes outlives it, and can end up printed beside the name of a different file that was never written.
 */
export type StoredFileHandle = {
  id: string;
  /** In the Android app a plain note of which file it is; the app itself holds the leave to write to it. */
  handle: FileSystemFileHandle | AppFile;
  name: string;
  chosenAt: string;
  /** ISO datetime a write to this file FINISHED. Absent until one has. */
  lastWrittenAt?: string;
  /** A write in place was begun and has not finished, so what is in the file may be cut off. Only in the Android app. */
  unfinished?: true;
};

const DB_NAME = 'food-diary';
/**
 * 2 adds `offProducts`; 3 adds `healthDays`; 4 adds `savedMeals`; 5 adds `fileHandles`; 6 adds `workouts`; 7 adds `activities`, `supplements` and `supplementDoses`. Raise this for EVERY store added: `upgrade` runs only when the stored version is below it,
 * and `create` below is written to add whatever is missing, so an old database gains the new store and a fresh one
 * gets everything. The repair path in `open()` relies on `create` being safe to call on a database that already
 * holds some of the stores.
 */
export const DB_VERSION = 7;
/** Every localStorage key this app writes MUST go through `lsKey`, so `eraseEverything` can find it. */
export const LS_PREFIX = 'fd.';
export const lsKey = (name: string): string => `${LS_PREFIX}${name}`;
const PROFILE_KEY = lsKey('profile');

let dbPromise: Promise<IDBPDatabase<FoodDiaryDB>> | null = null;

const STORES = ['entries', 'customFoods', 'batches', 'offProducts', 'healthDays', 'savedMeals', 'fileHandles', 'workouts', 'activities', 'supplements', 'supplementDoses'] as const;

/** Adds whatever is missing, so it serves a fresh database, a version upgrade and the repair in `open()` alike. */
function create(d: IDBPDatabase<FoodDiaryDB>): void {
  if (!d.objectStoreNames.contains('entries')) {
    const entries = d.createObjectStore('entries', { keyPath: 'id' });
    // INVARIANT: `at` is always a canonical UTC ISO string (toISOString), so lexicographic
    // index order is chronological order. Every write path goes through normaliseAt.
    entries.createIndex('at', 'at');
  }
  if (!d.objectStoreNames.contains('customFoods')) d.createObjectStore('customFoods', { keyPath: 'id' });
  if (!d.objectStoreNames.contains('batches')) d.createObjectStore('batches', { keyPath: 'id' });
  if (!d.objectStoreNames.contains('offProducts')) d.createObjectStore('offProducts', { keyPath: 'barcode' });
  if (!d.objectStoreNames.contains('healthDays')) d.createObjectStore('healthDays', { keyPath: 'date' });
  if (!d.objectStoreNames.contains('savedMeals')) d.createObjectStore('savedMeals', { keyPath: 'id' });
  if (!d.objectStoreNames.contains('fileHandles')) d.createObjectStore('fileHandles', { keyPath: 'id' });
  for (const s of ['workouts', 'activities', 'supplements', 'supplementDoses'] as const) {
    if (!d.objectStoreNames.contains(s)) d.createObjectStore(s, { keyPath: 'id' });
  }
}

function missingStores(d: IDBPDatabase<FoodDiaryDB>): string[] {
  return STORES.filter((s) => !d.objectStoreNames.contains(s));
}

/**
 * The ONLY state the repair below may act on: a database holding no object stores whatsoever.
 *
 * `missingStores` is not the same test and must not be used for this. It reports a database that is missing ANY
 * store, and since `create` became additive across versions, a database can legitimately hold entries while
 * lacking a newer store. Deleting on `missingStores` would therefore throw away a real diary, which is the exact
 * opposite of what this code is for. An empty database is the safe case because there is nowhere for a row to be.
 */
function holdsNothing(d: IDBPDatabase<FoodDiaryDB>): boolean {
  return d.objectStoreNames.length === 0;
}

/**
 * Opens the diary, repairing the one way this database can be left unusable.
 *
 * `upgrade` only runs when the stored version is below `DB_VERSION`. So a database that already claims version 1
 * but holds no object stores — left behind by an interrupted upgrade, by eviction part-way through a write, or by
 * any other code on this origin calling `indexedDB.open('food-diary')` without a version — opens "successfully"
 * and then fails on every read, permanently, with no way back from inside the app. The owner would see "The diary
 * could not be read" forever and the only cure would be DevTools.
 *
 * Repair is safe precisely because a database with no object stores cannot be holding anything: there is nowhere
 * for a row to be. We delete ONLY in that case — see `holdsNothing`, and note that "missing some store" is a
 * different and much more common condition that must never reach the delete.
 *
 * If some stores are present and others are not, something has happened that this code does not understand, and
 * the one thing it must not do is guess. It throws instead, and the diary reports that it could not be read,
 * which is recoverable; a wrong delete is not.
 */
let blocked = false;
const blockedListeners = new Set<() => void>();
function setBlocked(now: boolean): void {
  if (blocked === now) return;
  blocked = now;
  blockedListeners.forEach((fn) => fn());
}
/** True while the diary cannot open because an older copy of the app has it open in another tab or window. */
export const isDbBlocked = (): boolean => blocked;
export function onDbBlocked(fn: () => void): () => void {
  blockedListeners.add(fn);
  return () => { blockedListeners.delete(fn); };
}

const openNow = () =>
  openDB<FoodDiaryDB>(DB_NAME, DB_VERSION, {
    upgrade: (d) => create(d),
    blocked: () => setBlocked(true),
    // A newer copy of the app is waiting to upgrade. Letting go here is what lets it open.
    blocking: (_have, _wanted, event) => {
      (event.target as IDBDatabase).close();
      dbPromise = null;
    },
  }).finally(() => setBlocked(false));

async function open(): Promise<IDBPDatabase<FoodDiaryDB>> {
  const first = await openNow();
  const missing = missingStores(first);
  if (missing.length === 0) return first;

  if (!holdsNothing(first)) {
    const held = [...first.objectStoreNames].join(', ');
    first.close();
    throw new Error(`The diary is missing ${missing.join(', ')} but still holds ${held}, so it was left alone.`);
  }

  first.close();
  await deleteDB(DB_NAME);
  return openNow();
}

function db(): Promise<IDBPDatabase<FoodDiaryDB>> {
  if (!dbPromise) {
    const opening = open();
    // A failed open must not be cached for the life of the page.
    opening.catch(() => {
      if (dbPromise === opening) dbPromise = null;
    });
    dbPromise = opening;
  }
  return dbPromise;
}

/** Closes the cached connection (and forgets it). For tests that must delete or re-plant the database. */
export async function closeDiaryDb(): Promise<void> {
  const p = dbPromise;
  dbPromise = null;
  if (p) (await p.catch(() => null))?.close();
}

function newId(): string {
  return globalThis.crypto.randomUUID();
}

// ---- validation helpers ----

/**
 * Canonicalises any Date-parseable string to UTC ISO. WARNING: a string with no offset or Z
 * (e.g. '2026-11-15T13:00:00') parses as LOCAL time and so shifts silently. Callers building day
 * boundaries must pass `toISOString()` output or 'Z'-suffixed strings.
 */
function normaliseAt(at: string): string {
  const t = new Date(at).getTime();
  if (!Number.isFinite(t)) throw new RangeError(`Invalid datetime: ${at}`);
  return new Date(t).toISOString();
}

function assertFiniteValues(label: string, set: Record<string, number | undefined>): void {
  for (const [k, v] of Object.entries(set)) {
    // An absent key means unknown and is fine; a present key must be a real number.
    if (v !== undefined && !Number.isFinite(v)) throw new RangeError(`${label}.${k} is not finite`);
  }
}

function assertEntryFinite(e: Omit<DiaryEntry, 'id'>): void {
  assertFiniteValues('nutrients', e.nutrients);
  if (e.fped) assertFiniteValues('fped', e.fped);
  assertRefsFinite(e.items);
}

function assertFiniteNumber(label: string, v: number): void {
  if (!Number.isFinite(v)) throw new RangeError(`${label} is not finite`);
}

function assertRefsFinite(refs: { foodId: string; grams: number; fped?: object }[]): void {
  for (const r of refs) {
    assertFiniteNumber(`ref ${r.foodId} grams`, r.grams);
    if (r.fped) assertFiniteValues(`ref ${r.foodId} fped`, r.fped as Record<string, number | undefined>);
  }
}

/** Aborts without letting an InvalidStateError (already auto-aborted) mask the real cause. */
function safeAbort(tx: { abort(): void }): void {
  try {
    tx.abort();
  } catch {
    /* the transaction had already finished or aborted */
  }
}

// ---- entries ----

/**
 * Insert-only. An existing id fails with a ConstraintError, so a tombstone cannot be resurrected
 * and a superseded row cannot be clobbered. An entry must arrive `active` with no `supersededBy`
 * or `revisionOf`: those belong to `reviseEntry` and `deleteEntry` alone. `at` is normalised to UTC ISO.
 */
export async function addEntry(e: DiaryEntry): Promise<void> {
  if (e.state !== 'active') throw new Error(`addEntry: state must be 'active', got '${e.state}'`);
  if (e.supersededBy !== undefined || e.revisionOf !== undefined) {
    throw new Error('addEntry: supersededBy and revisionOf are set only by reviseEntry');
  }
  assertEntryFinite(e);
  const row: DiaryEntry = { ...e, at: normaliseAt(e.at) };
  await (await db()).add('entries', row);
}

export async function getEntry(id: string): Promise<DiaryEntry | undefined> {
  return (await db()).get('entries', id);
}

/**
 * Entries eaten in [fromISO, toISO] (inclusive), ordered by time; `[]` when from > to. Only
 * `state: 'active'` entries, and never a `cancelled` one: a cancelled entry is kept for the
 * learning history but was never eaten, so it must not reach a nutritional total.
 */
export async function entriesBetween(fromISO: string, toISO: string): Promise<DiaryEntry[]> {
  const from = normaliseAt(fromISO);
  const to = normaliseAt(toISO);
  if (from > to) return [];
  const rows = await (await db()).getAllFromIndex('entries', 'at', IDBKeyRange.bound(from, to));
  return rows.filter(e => e.state === 'active' && e.userAction !== 'cancelled');
}

/** Every row, tombstones and superseded revisions included. For export and the learning history. */
export async function allEntriesIncludingTombstones(): Promise<DiaryEntry[]> {
  return (await db()).getAll('entries');
}

/**
 * How many live rows the diary holds: `state: 'active'` only, so a tombstone or a superseded revision is not
 * counted twice over. Used to decide whether there is enough here to be worth reminding anyone to copy it.
 * A cancelled entry counts: it was never eaten, but it is still a stored row that a backup would carry.
 */
export async function countActiveEntries(): Promise<number> {
  const rows = await (await db()).getAll('entries');
  return rows.filter(e => e.state === 'active').length;
}

/**
 * Writes `next` as a new entry with `revisionOf` pointing at the original, and marks the original
 * `superseded` with `supersededBy` pointing forward, in one transaction. Only an active entry can
 * be revised (revising a superseded one would fork the chain; a deleted one would resurrect it).
 */
export async function reviseEntry(originalId: string, next: Omit<DiaryEntry, 'id'>): Promise<DiaryEntry> {
  assertEntryFinite(next);
  const at = normaliseAt(next.at);
  const tx = (await db()).transaction('entries', 'readwrite');
  // Attach early so any throw below cannot leave an unhandled rejection on tx.done.
  const done = tx.done.catch(() => undefined);
  const original = await tx.store.get(originalId);
  if (!original || original.state !== 'active') {
    safeAbort(tx);
    await done;
    throw new Error(
      original
        ? `Cannot revise entry ${originalId}: state is ${original.state}`
        : `Cannot revise unknown entry ${originalId}`,
    );
  }
  const revised: DiaryEntry = { ...next, at, id: newId(), state: 'active', revisionOf: originalId };
  delete revised.supersededBy;
  try {
    await tx.store.put(revised);
    await tx.store.put({ ...original, state: 'superseded', supersededBy: revised.id });
  } catch (err) {
    safeAbort(tx);
    await done;
    throw err;
  }
  await tx.done;
  return revised;
}

/**
 * Tombstones an `active` row: it survives with `state: 'deleted'`, and the result is `true`. Any
 * other row (missing, already deleted, or superseded) is a no-op that returns `false`; in particular a superseded row keeps its
 * "replaced by a revision" fact and `supersededBy` link rather than being relabelled deleted.
 */
export async function deleteEntry(id: string): Promise<boolean> {
  const tx = (await db()).transaction('entries', 'readwrite');
  const row = await tx.store.get(id);
  const live = row !== undefined && row.state === 'active';
  if (live) await tx.store.put({ ...row, state: 'deleted' });
  await tx.done;
  return live;
}

/**
 * Tombstones an entry that was just added, following it to its live row if it has been changed since: the change is
 * stored as a new row, and it is that row that counts. `already` means it had been deleted; `missing` means nothing
 * could be taken back.
 */
export async function takeBackEntry(id: string): Promise<'removed' | 'already' | 'missing'> {
  const tx = (await db()).transaction('entries', 'readwrite');
  let row = await tx.store.get(id);
  for (let i = 0; i < 1000 && row?.state === 'superseded' && row.supersededBy !== undefined; i++) row = await tx.store.get(row.supersededBy);
  const live = row?.state === 'active';
  if (row && live) await tx.store.put({ ...row, state: 'deleted' });
  await tx.done;
  return live ? 'removed' : row?.state === 'deleted' ? 'already' : 'missing';
}

// ---- custom foods ----

export async function putCustomFood(f: CustomFood): Promise<void> {
  assertFiniteValues('nutrientsPer100g', f.nutrientsPer100g);
  assertFiniteNumber('referencePortion.grams', f.referencePortion.grams);
  await (await db()).put('customFoods', f);
}

export async function getCustomFood(id: string): Promise<CustomFood | undefined> {
  return (await db()).get('customFoods', id);
}

/**
 * Hard delete, on purpose: custom foods are reference data, not history. Every DiaryEntry snapshots its own
 * nutrients, coverage and rawText at commit, so past entries keep their numbers and nothing is rewritten.
 */
export async function deleteCustomFood(id: string): Promise<void> {
  await (await db()).delete('customFoods', id);
}

export async function allCustomFoods(): Promise<CustomFood[]> {
  return (await db()).getAll('customFoods');
}

// ---- batches ----

export async function putBatch(b: Batch): Promise<void> {
  assertFiniteValues('nutrientsPerPortion', b.nutrientsPerPortion);
  if (!Number.isFinite(b.portionsRemaining) || !Number.isFinite(b.portionCount)) {
    throw new RangeError('batch portion counts must be finite');
  }
  if (b.totalCookedGrams !== undefined) assertFiniteNumber('totalCookedGrams', b.totalCookedGrams);
  for (const ing of b.ingredients) assertRefsFinite(ing.refs);
  await (await db()).put('batches', b);
}

export async function getBatch(id: string): Promise<Batch | undefined> {
  return (await db()).get('batches', id);
}

/** Hard delete, like custom foods: logged portions are DiaryEntry snapshots and keep their numbers. */
export async function deleteBatch(id: string): Promise<void> {
  await (await db()).delete('batches', id);
}

export async function allBatches(): Promise<Batch[]> {
  return (await db()).getAll('batches');
}

/** Takes one portion off a batch, flooring at zero. A missing id is a no-op and creates no row. */
/** Takes one portion off. Resolves true only when there was one to take, so an undo puts back exactly what was taken. */
export async function decrementBatchPortion(id: string): Promise<boolean> {
  const tx = (await db()).transaction('batches', 'readwrite');
  const row = await tx.store.get(id);
  const left = row && Number.isFinite(row.portionsRemaining) ? row.portionsRemaining : 0;
  if (row) await tx.store.put({ ...row, portionsRemaining: Math.max(0, left - 1) });
  await tx.done;
  return left >= 1;
}

/** Puts portions back when the entry that took them is undone. */
export async function returnBatchPortions(id: string, n: number): Promise<void> {
  if (!Number.isInteger(n) || n <= 0) return;
  const tx = (await db()).transaction('batches', 'readwrite');
  const row = await tx.store.get(id);
  if (row) await tx.store.put({ ...row, portionsRemaining: Math.min(row.portionCount, (row.portionsRemaining || 0) + n) });
  await tx.done;
}

// ---- scanned products from Open Food Facts ----

/**
 * A CACHE, not history. It exists so a product scanned twice is fetched once (Open Food Facts asks for restraint and
 * a browser cannot send the User-Agent its API etiquette asks for, so the politeness this app can offer is one
 * request per scan and no re-fetching). Every diary entry snapshots its own nutrients at commit, so clearing this
 * store rewrites nothing: a past entry keeps its numbers and only loses the product's name in the detail view.
 */
export async function putOffProduct(p: OffProduct): Promise<void> {
  assertFiniteValues('per100g', p.per100g);
  if (p.estimated !== undefined) assertFiniteValues('estimated', p.estimated);
  if (p.servingGrams !== undefined) assertFiniteNumber('servingGrams', p.servingGrams);
  await (await db()).put('offProducts', p);
}

export async function getOffProduct(barcode: string): Promise<OffProduct | undefined> {
  return (await db()).get('offProducts', barcode);
}

export async function allOffProducts(): Promise<OffProduct[]> {
  return (await db()).getAll('offProducts');
}

export async function deleteOffProduct(barcode: string): Promise<void> {
  await (await db()).delete('offProducts', barcode);
}

// ---- daily health figures (typed in from Samsung Health) ----

/**
 * One row per local day, keyed by `date`, beside the diary and not inside it: a day can have sleep recorded and no
 * food logged at all. Absent means unknown, so a figure that was not given is never stored as 0.
 */
/** Throws on anything that is not a real figure in range, and on any key it does not know. */
function validatedHealthDay(d: HealthDay): HealthDay {
  if (typeof d.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(d.date)) {
    throw new RangeError(`healthDay.date is not a day key: ${String(d.date)}`);
  }
  // A misspelt key must not fall through to an all-absent record, which would delete the day.
  for (const k of Object.keys(d)) {
    if (k !== 'date' && k !== 'typed' && !(HEALTH_FIGURES as readonly string[]).includes(k)) {
      throw new RangeError(`healthDay has an unknown key: ${k}`);
    }
  }
  const row: HealthDay = { date: d.date };
  for (const k of HEALTH_FIGURES) {
    const v = d[k];
    if (v === undefined) continue;
    if (typeof v !== 'number' || !Number.isFinite(v)) throw new RangeError(`healthDay.${k} is not finite`);
    if (v < 0) throw new RangeError(`healthDay.${k} is below 0`);
    if (v > HEALTH_MAX[k]) throw new RangeError(`healthDay.${k} is above ${HEALTH_MAX[k]}`);
    row[k] = v;
  }
  if (d.typed !== undefined && !(Array.isArray(d.typed) && d.typed.every((k) => HEALTH_FIGURES.includes(k)))) throw new RangeError('healthDay.typed names something that is not a figure');
  const typed = (d.typed ?? []).filter((k) => row[k] !== undefined);
  return typed.length > 0 ? { ...row, typed } : row;
}

/** Validates and writes. A record with every figure absent deletes the row rather than storing an empty one. */
export async function putHealthDay(d: HealthDay): Promise<void> {
  const row = validatedHealthDay(d);
  const d3 = await db();
  if (HEALTH_FIGURES.every((k) => row[k] === undefined)) {
    await d3.delete('healthDays', row.date);
    return;
  }
  await d3.put('healthDays', row);
}

export async function getHealthDay(dayKey: string): Promise<HealthDay | undefined> {
  return (await db()).get('healthDays', dayKey);
}

/** Every stored day, oldest first. For the backup. */
export async function allHealthDays(): Promise<HealthDay[]> {
  return (await db()).getAll('healthDays');
}

/** Inclusive, oldest first. Day keys are zero-padded, so key order is date order. */
export async function healthDaysBetween(fromDayKey: string, toDayKey: string): Promise<HealthDay[]> {
  if (fromDayKey > toDayKey) return [];
  return (await db()).getAll('healthDays', IDBKeyRange.bound(fromDayKey, toDayKey));
}

/**
 * Writes the given figures into their days in ONE transaction, leaving every other figure of those days as it is. For
 * an import: a file with only steps must not clear a sleep score. A figure typed by hand in a version that asked for them
 * gives way too, since there is no form left to take it back in.
 */
export async function mergeHealthDays(days: HealthDay[]): Promise<void> {
  const rows = days.map(validatedHealthDay);
  const tx = (await db()).transaction('healthDays', 'readwrite');
  for (const row of rows) {
    const held = await tx.store.get(row.date);
    const next: HealthDay = { ...held, ...row };
    const typed = (held?.typed ?? []).filter((k) => row[k] === undefined);
    if (typed.length > 0) next.typed = typed;
    else delete next.typed;
    if (HEALTH_FIGURES.some((k) => next[k] !== undefined)) await tx.store.put(next);
  }
  await tx.done;
}

// ---- workouts ----

export async function allWorkouts(): Promise<Workout[]> {
  return (await db()).getAll('workouts');
}

/** Stores and removes in one transaction, so a sync that fails part-way leaves what was there. */
export async function saveWorkouts(put: Workout[], removeIds: string[] = []): Promise<void> {
  const tx = (await db()).transaction('workouts', 'readwrite');
  const done = tx.done.catch(() => undefined);
  try {
    for (const id of removeIds) await tx.store.delete(id);
    for (const w of put) await tx.store.put({ ...w, startAt: normaliseAt(w.startAt) });
  } catch (err) {
    safeAbort(tx);
    await done;
    throw err;
  }
  await tx.done;
}

// ---- activities ----

/** The activities that started in [fromISO, toISO], oldest first. */
export async function activitiesBetween(fromISO: string, toISO: string): Promise<Activity[]> {
  const rows = await (await db()).getAll('activities');
  return rows.filter((a) => a.startAt >= fromISO && a.startAt <= toISO).sort((a, b) => (a.startAt < b.startAt ? -1 : 1));
}

export async function allActivities(): Promise<Activity[]> {
  return (await db()).getAll('activities');
}

export async function putActivities(rows: Activity[]): Promise<void> {
  const tx = (await db()).transaction('activities', 'readwrite');
  for (const a of rows) await tx.store.put({ ...a, startAt: normaliseAt(a.startAt), endAt: normaliseAt(a.endAt) });
  await tx.done;
}

// ---- supplements ----

export async function putSupplement(s: Supplement): Promise<void> {
  if (s.name.trim() === '') throw new RangeError('supplement has no name');
  assertFiniteNumber('supplement usual', s.usual);
  assertFiniteValues('supplement amounts', s.amounts);
  await (await db()).put('supplements', s);
}

export async function allSupplements(): Promise<Supplement[]> {
  return (await db()).getAll('supplements');
}

/** Removes the supplement. What was already taken keeps its own copy of the amounts and stays. */
export async function deleteSupplement(id: string): Promise<void> {
  await (await db()).delete('supplements', id);
}

export const doseId = (date: string, supplementId: string): string => `${date}|${supplementId}`;

/** A dose as it is kept: the supplement's amounts as they are at this moment. */
export const doseOf = (date: string, s: Supplement, units: number): SupplementDose => ({
  id: doseId(date, s.id), date, supplementId: s.id, name: s.name, unit: s.unit, units, amounts: { ...s.amounts }, ...(daysPerDose(s) > 1 ? { everyDays: daysPerDose(s) } : {}),
});

/** Sets how many units of a supplement were taken on a day; none removes the row. A row already there keeps the amounts it was taken with. */
export async function setDose(date: string, s: Supplement, units: number): Promise<void> {
  assertFiniteNumber('dose units', units);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new RangeError(`dose date is not a day key: ${date}`);
  const d = await db();
  const id = doseId(date, s.id);
  if (units <= 0) return void (await d.delete('supplementDoses', id));
  const had = await d.get('supplementDoses', id);
  await d.put('supplementDoses', had ? { ...had, units } : { ...doseOf(date, s, units), loggedAt: new Date().toISOString() });
}

/** Everything taken from one day to another, both included. */
export async function dosesBetween(fromDayKey: string, toDayKey: string): Promise<SupplementDose[]> {
  if (fromDayKey > toDayKey) return [];
  return (await db()).getAll('supplementDoses', IDBKeyRange.bound(`${fromDayKey}|`, `${toDayKey}|\uffff`));
}

export async function allDoses(): Promise<SupplementDose[]> {
  return (await db()).getAll('supplementDoses');
}

// ---- profile (localStorage) ----

export async function getProfile(): Promise<Profile | null> {
  try {
    const raw = localStorage.getItem(PROFILE_KEY);
    if (raw === null) return null;
    const parsed: unknown = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as Profile) : null;
  } catch {
    return null;
  }
}

export async function putProfile(p: Profile): Promise<void> {
  // JSON.stringify would turn NaN/Infinity into null silently, so validate before writing.
  if (p.heightCm !== undefined) assertFiniteNumber('heightCm', p.heightCm);
  if (p.bodyFatPct !== undefined) assertFiniteNumber('bodyFatPct', p.bodyFatPct);
  if (p.goal?.rateKgPerWeek !== undefined) assertFiniteNumber('goal rateKgPerWeek', p.goal.rateKgPerWeek);
  for (const w of p.weightLog) assertFiniteNumber(`weightLog ${w.date} kg`, w.kg);
  if (p.overrides) assertFiniteValues('overrides', p.overrides as Record<string, number | undefined>);
  localStorage.setItem(PROFILE_KEY, JSON.stringify(p));
}

/**
 * The only hard delete. localStorage (profile, including date of birth) is attempted first and
 * IndexedDB is then cleared unconditionally, so blocked storage never stops the diary being wiped.
 * If the localStorage sweep failed, its error is rethrown AFTER the IndexedDB clear: the caller can
 * then say "your diary was cleared, but your profile could not be removed".
 */
/** In-memory caches built from stored data register here so an erase cannot leave data searchable. */
const eraseListeners = new Set<() => void>();
export function onEraseEverything(fn: () => void): void {
  eraseListeners.add(fn);
}

export async function eraseEverything(): Promise<void> {
  try {
    await eraseStores();
  } finally {
    // Even if storage threw, nothing erased may stay reachable from memory.
    eraseListeners.forEach((fn) => fn());
  }
}

async function eraseStores(): Promise<void> {
  let sweepError: unknown;
  let swept = true;
  try {
    // Enumerated by prefix, never from a list of known names: every key this app writes goes through `lsKey`, so
    // a setting added later (the theme, the export stamp, the backup reminder's dismissal, the persistence flag)
    // is swept the day it is written and no list can drift out of date. A new key that skips `lsKey` would
    // survive an erase, which is why `lsKey` is the only documented way to name one.
    const keys: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k?.startsWith(LS_PREFIX)) keys.push(k);
    }
    keys.forEach(k => localStorage.removeItem(k));
  } catch (err) {
    swept = false;
    sweepError = err;
  }

  const d = await db();
  // Enumerated from STORES for the same reason the localStorage sweep goes by prefix: a hand-written list
  // drifts the day a store is added, and an erase that quietly leaves one behind is the worst way to find out.
  // This was not hypothetical — `savedMeals` was missed from the old literal list.
  const tx = d.transaction(STORES, 'readwrite');
  await Promise.all([...STORES.map((name) => tx.objectStore(name).clear()), tx.done]);
  if (!swept) throw sweepError;
}

// ---- import (one transaction) ----

export type ImportRows = { entries: DiaryEntry[]; customFoods: CustomFood[]; batches: Batch[]; healthDays: HealthDay[]; savedMeals: SavedMeal[]; workouts: Workout[]; activities: Activity[]; supplements: Supplement[]; supplementDoses: SupplementDose[] };

/**
 * Writes already-validated rows to every store a backup carries, in ONE transaction, so an import lands whole or
 * not at all. `replace` clears each store first; `merge` adds only ids that are not present and
 * leaves every existing row exactly as it is (a local tombstone is never resurrected by a file).
 * This is the one path that may write a non-active entry, because a backup must restore history
 * as it was. `at` is normalised so the index invariant holds.
 */
/**
 * Which store each kind of imported row lands in, typed by `keyof ImportRows` so the two cannot drift: the day
 * a new kind of row joins a backup, this stops compiling until it is listed, rather than letting `replace`
 * quietly leave that store's old rows in place while Settings says it replaced everything. `offProducts` is
 * deliberately absent — it is a cache of what has been scanned, not the person's own data.
 */
const IMPORT_TARGETS: { [K in keyof ImportRows]: (typeof STORES)[number] } = {
  entries: 'entries',
  customFoods: 'customFoods',
  batches: 'batches',
  healthDays: 'healthDays',
  savedMeals: 'savedMeals',
  workouts: 'workouts',
  activities: 'activities',
  supplements: 'supplements',
  supplementDoses: 'supplementDoses',
};

/** `mine` with the figures only the file has, and those typed by hand there and not here. `mine` itself when there are none. */
function withWhatIsMissing(mine: HealthDay, file: HealthDay): HealthDay {
  const take = HEALTH_FIGURES.filter((k) => file[k] !== undefined && file[k] !== mine[k] && (mine[k] === undefined || (!!file.typed?.includes(k) && !mine.typed?.includes(k))));
  if (take.length === 0) return mine;
  const typed = [...(mine.typed ?? []), ...take.filter((k) => file.typed?.includes(k))];
  return { ...mine, ...Object.fromEntries(take.map((k) => [k, file[k]])), ...(typed.length > 0 ? { typed } : {}) };
}

export async function writeImportedRows(rows: ImportRows, mode: 'merge' | 'replace'): Promise<{ added: number; skipped: number }> {
  const targets = Object.values(IMPORT_TARGETS);
  const tx = (await db()).transaction(targets, 'readwrite');
  const done = tx.done.catch(() => undefined);
  let added = 0;
  let skipped = 0;
  try {
    if (mode === 'replace') {
      await Promise.all(targets.map((name) => tx.objectStore(name).clear()));
    }
    const put = async <T>(store: { getKey(k: string): Promise<unknown>; put(v: T): Promise<unknown> }, row: T, key: string) => {
      if (mode === 'merge' && (await store.getKey(key)) !== undefined) {
        skipped++;
        return;
      }
      await store.put(row);
      added++;
    };
    for (const e of rows.entries) await put(tx.objectStore('entries'), { ...e, at: normaliseAt(e.at) }, e.id);
    for (const f of rows.customFoods) await put(tx.objectStore('customFoods'), f, f.id);
    for (const b of rows.batches) await put(tx.objectStore('batches'), b, b.id);
    // Keyed by day, and joined figure by figure: a phone that reads Health Connect has a row for every recent day.
    for (const h of rows.healthDays) {
      const store = tx.objectStore('healthDays');
      const mine = mode === 'merge' ? await store.get(h.date) : undefined;
      const both = mine && withWhatIsMissing(mine, h);
      if (mine && both === mine) { skipped++; continue; }
      await store.put(both ?? h);
      added++;
    }
    for (const m of rows.savedMeals) await put(tx.objectStore('savedMeals'), m, m.id);
    for (const w of rows.workouts) await put(tx.objectStore('workouts'), w, w.id);
    for (const a of rows.activities) await put(tx.objectStore('activities'), a, a.id);
    for (const s of rows.supplements) await put(tx.objectStore('supplements'), s, s.id);
    for (const s of rows.supplementDoses) await put(tx.objectStore('supplementDoses'), s, s.id);
  } catch (err) {
    safeAbort(tx);
    await done;
    throw err;
  }
  await tx.done;
  return { added, skipped };
}

/**
 * A meal the person named so they can log it again. Validated on the way in like every other record: a stored
 * row with no refs could never be replayed, and writing one would be a saved meal that does nothing.
 */
export function validatedSavedMeal(m: SavedMeal): SavedMeal {
  if (typeof m.id !== 'string' || m.id === '') throw new RangeError('savedMeal.id is missing');
  if (typeof m.name !== 'string' || m.name.trim() === '') throw new RangeError('savedMeal.name is empty');
  // No refs means nothing to replay, and a saved meal that logs nothing is worse than no saved meal.
  if (!Array.isArray(m.refs) || m.refs.length === 0) throw new RangeError('savedMeal has no foods');
  for (const r of m.refs) assertFiniteNumber(`savedMeal ${m.name} grams`, r.grams);
  if (typeof m.savedAt !== 'string' || !Number.isFinite(new Date(m.savedAt).getTime())) {
    throw new RangeError('savedMeal.savedAt is not a time');
  }
  return m;
}

export async function putSavedMeal(m: SavedMeal): Promise<void> {
  const d = await db();
  await d.put('savedMeals', validatedSavedMeal(m));
}

export async function allSavedMeals(): Promise<SavedMeal[]> {
  const d = await db();
  return d.getAll('savedMeals');
}

export async function deleteSavedMeal(id: string): Promise<void> {
  const d = await db();
  await d.delete('savedMeals', id);
}

// ---- file handles ----

/**
 * Keeps a handle to a file the owner picked, so the app can write to that same file next time.
 *
 * The handle is stored, never the file's contents and never a path - a `FileSystemFileHandle` survives being put
 * in IndexedDB, which is the only reason "overwrite the same file tomorrow" is possible at all. Whether the app
 * may still WRITE through it is a separate question the browser answers, and the answer can change between one
 * opening of the app and the next, so every use checks.
 */
export async function putFileHandle(row: StoredFileHandle): Promise<void> {
  const d = await db();
  await d.put('fileHandles', row);
}

export async function getFileHandle(id: string): Promise<StoredFileHandle | undefined> {
  const d = await db();
  return d.get('fileHandles', id);
}

export async function deleteFileHandle(id: string): Promise<void> {
  const d = await db();
  await d.delete('fileHandles', id);
}
