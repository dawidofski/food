import { useHoldUpdates } from '@/state/updates';
import { useCallback, useEffect, useRef, useState } from 'react';
import { addEntry, allSavedMeals, countActiveEntries, decrementBatchPortion, deleteEntry, deleteSavedMeal, entriesBetween, getProfile, putSavedMeal, reviseEntry } from '@/data/db';
import { returnBatchPortions, takeBackEntry } from '@/data/db';
import { batchHasCustomIngredient, batchHasScannedIngredient, batchWeightKnown, portionsFor, refreshBatches, withBatches } from '@/domain/batches';
import { datasetLookup } from '@/data/datasetLookup';
import { NO_FLAGS, refreshCustomFoods, withCustomFoods } from '@/domain/customFoods';
import { datasetState, loadFoods } from '@/data/foodRepository';
import { offProductMeta, refreshOffFoods, withOpenFoodFacts } from '@/data/offCache';
import { last7DayKeys, localDayKey, localDayRange } from '@/domain/dayBoundary';
import type { FoodLookup } from '@/domain/foodLookup';
import { mealHint, parseEntry, type ParsedItem } from '@/domain/parseEntry';
import { applyCorrection, type Correction } from '@/domain/corrections';
import { resolveItems, resolveKnownFood, splitWith } from '@/domain/resolveItems';
import { applyAi, applyDish, type AiApplied, type AiDeps, type AiReading } from '@/ai/aiFallback';
import { entryText, mealEntryText, portionsText, replaySavedMeal, unweighedPortions, type SavedMeal } from '@/domain/savedMeals';
import { breakDownDish, interpretEntry, readIngredientList, type AiFailure } from '@/ai/deepseek';
import { getApiKey, isAiEnabled } from '@/state/aiSettings';
import { loadReportedEnergy } from '@/data/reportedEnergy';
import type { healthDaysBetween } from '@/data/healthDays';
import { backdatedTime, mealFromClock } from '@/domain/meals';
import { computeTargets } from '@/domain/targets';
import { dayTotals, weekContext } from '@/domain/totals';
import { unusualServing, type UnusualServing } from '@/domain/unusualServing';
import { catalogue } from '@/rules/catalogue';
import { foodsAskedAbout, rememberedAnswers, rememberNo } from '@/state/safetyMemory';
import { evaluate } from '@/rules/engine';
import type { Context, FoodIdentity, Rule, RuleFailure, SafetyQuestion, WarningCard } from '@/rules/types';
import type { DiaryEntry, FoodRef, FoodSource, Resolution, MealSlot } from '@/types/diary';
import type { DatasetFood } from '@/types/food';
import type { NutrientKey } from '@/types/nutrients';
import type { Profile } from '@/types/profile';

export type FlowStage = 'idle' | 'resolving' | 'needsHelp' | 'aiReview' | 'questions' | 'gate' | 'committed';

/** What one parsed item resolved to: the user's only check against a near-miss match. */
export type ResolvedLine = {
  name: string;
  /** Where the numbers came from; 'custom' is shown as self-reported, 'off' as read from Open Food Facts. */
  source: FoodSource;
  count?: number;
  portionLabel?: string;
  /** Grams of one unit of the portion label (e.g. one frankfurter), when it can be worked out. */
  perPortionGrams?: number;
  grams: number;
  /** True for a batch portion nobody weighed: the nominal grams are internal only and must never be shown. */
  weightUnknown?: boolean;
  /** A batch with a custom-food ingredient inherits the self-reported marking. */
  selfReported?: boolean;
  /** A batch with a scanned product in it: part of its figures came from Open Food Facts. */
  scanned?: boolean;
  /** For a scanned product: ISO datetime of the last edit anyone made to it in Open Food Facts. */
  offLastModified?: string;
  /** For a scanned product: ISO datetime this app fetched it, so a cached figure never reads as a fresh one. */
  offFetchedAt?: string;
  unusual?: UnusualServing;
};

export type FlowDeps = {
  lookup: FoodLookup;
  rules: Rule[];
  now: () => Date;
  loadData: () => Promise<void>;
  isDataReady: () => boolean;
  store: {
    addEntry: typeof addEntry;
    entriesBetween: typeof entriesBetween;
    getProfile: () => Promise<Profile | null>;
    /** Optional so a caller that never corrects an entry need not supply them; the diary falls back to the real store. */
    reviseEntry?: typeof reviseEntry;
    deleteEntry?: typeof deleteEntry;
    /** How many live entries exist, for the diary's backup reminder. Optional for the same reason. */
    countActiveEntries?: typeof countActiveEntries;
    /** Optional: absent means the real store. Only its figures are used, and only through `reportedExpenditureOver`. */
    healthDaysBetween?: typeof healthDaysBetween;
    /** The named meals. Through the seam like everything else, so a test can hand the screen its own. */
    allSavedMeals?: typeof allSavedMeals;
    putSavedMeal?: typeof putSavedMeal;
    deleteSavedMeal?: typeof deleteSavedMeal;
  };
  /** The optional AI fallback for a phrase the local parser could not resolve. Absent means off. */
  ai?: AiDeps;
};

export const defaultDeps: FlowDeps = {
  // Order matters on an exact-name tie: the person's own food first, then a product they scanned, then the dataset.
  lookup: withBatches(withCustomFoods(withOpenFoodFacts(datasetLookup))),
  rules: catalogue,
  now: () => new Date(),
  loadData: async () => {
    await loadFoods();
    // The person's own foods are optional: if they cannot be read, the dataset still works.
    await refreshCustomFoods().catch(() => undefined);
    await refreshBatches().catch(() => undefined);
    await refreshOffFoods().catch(() => undefined);
  },
  isDataReady: () => datasetState() === 'ready',
  store: { addEntry, entriesBetween, getProfile, reviseEntry, deleteEntry, countActiveEntries, allSavedMeals, putSavedMeal, deleteSavedMeal },
  ai: {
    isEnabled: isAiEnabled,
    getKey: getApiKey,
    isOnline: () => typeof navigator === 'undefined' || navigator.onLine !== false,
    interpret: interpretEntry,
    breakDownDish,
    readIngredientList,
  },
};

/** Where a new entry goes. A day other than today is one the person chose; without a meal the clock suggests one. */
export type Place = { dayKey: string; meal?: MealSlot };

/** What was stored, enough to say where it went and to take it back. */
export type Logged = { entryId: string; dayKey: string; meal?: MealSlot; portionsTaken: { batchId: string; n: number }[] };

export type Outcome = {
  action: 'added' | 'cancelled';
  lines: ResolvedLine[];
  failures: RuleFailure[];
  /** Absent for a revision and for a cancelled entry: there is nothing to undo. */
  logged?: Logged;
};

/** Takes back an entry that was just added: it stays in the history as deleted, and any batch portion returns. Rejects when it could not. */
export async function undoLogged(logged: Logged): Promise<void> {
  if ((await takeBackEntry(logged.entryId)) === 'missing') throw new Error('That entry could not be found.');
  for (const p of logged.portionsTaken) await returnBatchPortions(p.batchId, p.n);
}

type Session = {
  text: string;
  resolution: Resolution;
  lines: ResolvedLine[];
  foods: FoodIdentity[];
  base: Omit<Context, 'answers'>;
  answers: Record<string, boolean>;
  viewedAlternatives: boolean;
  /** Failures from reading history, carried into every evaluation's note. */
  carried: RuleFailure[];
  /** True when the model helped read the entry, so it is stored as 'ai' and the person saw it flagged. */
  viaAi: boolean;
  /** Set when this entry corrects an existing one: it is stored as a revision, keeping the original time. */
  revises?: Revises;
  /**
   * Set only by a correction: what the revision keeps from the entry as it was, because the food is not being
   * re-read. The entry's own resolution kind, its own entry-level fped and its corrected-figures list.
   */
  kept?: { resolution: DiaryEntry['resolution']; fped: DiaryEntry['fped']; correctedKeys: NutrientKey[] };
  /** The meal the person chose or said. Absent means the clock suggests one. */
  meal?: MealSlot;
  /** Set only when this goes on an earlier day: the stand-in time it is stored at. */
  backdatedTo?: Date;
};

/** The entry being corrected. `at` is when the food was eaten, which a correction does not change. */
export type Revises = {
  id: string;
  at: string;
  /**
   * The slot the entry already had, carried so a revision keeps it. Absent means the entry never had one, and a
   * revision must leave it absent: `mealFromClock` is a suggestion for a NEW entry, and filling it in here would
   * guess a slot onto history the person did not write (`DiaryEntry.meal`, spec A2.2, A4).
   */
  meal?: DiaryEntry['meal'];
  /** Carried for the same reason: a revision must not turn a stand-in time into one that reads as real. */
  timeUnknown?: DiaryEntry['timeUnknown'];
};

/** Everything a revision must carry over from the entry it replaces. */
export const revisionOf = (e: DiaryEntry): Revises => ({
  id: e.id, at: e.at, meal: e.meal, ...(e.timeUnknown ? { timeUnknown: true as const } : {}),
});

export type EntryFlow = {
  stage: FlowStage;
  cards: WarningCard[];
  questions: SafetyQuestion[];
  failures: RuleFailure[];
  lines: ResolvedLine[];
  unresolved: ParsedItem[];
  /** While stage is 'aiReview': how the model read each unresolved phrase. Nothing runs until the person accepts it. */
  aiReadings: AiReading[];
  /** True when the model was asked for this entry and the service refused (a rejected call), as opposed to answering with nothing. */
  aiRefused: boolean;
  /** True when the reading on screen is a dish breakdown, so the screen can say whose amounts these are. */
  dishPending: boolean;
  /** True when the food database could not be loaded, so nothing could be matched. */
  dataMissing: boolean;
  viewingAlternatives: boolean;
  outcome: Outcome | null;
  error: string | null;
  /** The text the person last submitted, so a correction can start from it. */
  lastText: string;
  /** True when this entry was checked against the generic adult targets because no profile is set up. */
  genericTargets: boolean;
  /** The day the cards are about, when that is not today. Their wording says "today", so the screen has to say which day is meant. */
  judgedDay: string | null;
  /** Bumps whenever an entry (including a cancelled one) is stored, so lists can refresh. */
  storedCount: number;
  /** With `revises`, the entry is stored as a revision of that entry, and only once the gate has been passed. */
  submit: (text: string, opts?: { revises?: Revises }) => Promise<void>;
  /**
   * Corrects an entry's own figures by hand. The entry's foods are NOT re-read: its items, classification and fped
   * are carried unchanged and only the figures change. The result goes through the same warning gate as any entry,
   * and is stored as a revision (original time kept) only once the gate is passed. Cancelling writes nothing.
   */
  correctEntry: (entry: DiaryEntry, c: Correction) => Promise<void>;
  /** Change only which meal an entry belonged to, as a revision, without re-reading the food or re-running the gate. */
  setEntryMeal: (entry: DiaryEntry, meal: MealSlot) => Promise<DiaryEntry | undefined>;
  /**
   * A food that is already known, at a gram amount the person set: the path a scanned barcode takes. The text is
   * only what gets stored as `rawText` and shown in the diary; the food is NOT searched for again, so no
   * near-miss can substitute a different product for the one in the person's hand. From here on it is an
   * ordinary entry: the same rules, the same warning gate, the same confirmation. Nothing is added silently.
   */
  submitKnownFood: (food: DatasetFood, grams: number, text: string, source?: FoodSource) => Promise<void>;
  /**
   * Foods picked from a list, each at a weight the person can see, plus anything still typed. Each food is taken by
   * its id, never searched for again. Resolves with the foods that are gone; when that is non-empty nothing was logged.
   */
  submitPicked: (picks: Pick<FoodRef, 'source' | 'foodId' | 'grams' | 'portionLabel'>[], typed: string) => Promise<FoodRef[]>;
  /** Logs a past entry's own foods and weights again, never re-reading its words unless a food has since gone. */
  relog: (entry: DiaryEntry) => Promise<void>;
  /** Replaces an entry with the same foods at new weights, as a revision, through the usual gate. */
  changeAmounts: (entry: DiaryEntry, grams: number[]) => Promise<FoodRef[]>;
  /** Logs a saved meal, working its figures out afresh. Resolves with the foods that could not be found. */
  submitSavedMeal: (meal: SavedMeal) => Promise<FoodRef[]>;
  answer: (answerKey: string, yes: boolean) => void;
  addAnyway: () => Promise<void>;
  showAlternatives: () => void;
  backToGate: () => void;
  cancel: () => Promise<void>;
  /** Drops the pending entry without storing anything and returns to the text field. */
  edit: () => void;
  /** Accept the model's reading and go on to the checks, which run on the dataset's numbers as usual. */
  acceptAi: () => Promise<void>;
  /** Re-read the text as a composite dish. Resolves false when the fallback is off or nothing came back. */
  tryDish: () => Promise<boolean>;
  /** Discard the model's reading and fall back to manual entry. */
  rejectAi: () => void;
  /** Continue with the foods that did resolve, leaving the unresolved ones out (the person chose this). */
  continueWithout: () => Promise<void>;
  dismissOutcome: () => void;
};

const unitGrams = (label: string | undefined, grams: number, count: number | undefined): number | undefined => {
  if (label === undefined || count === undefined || !(count > 0)) return undefined;
  const m = /^\s*(?:(\d+(?:\.\d+)?)(?:\/(\d+))?\s*)?/.exec(label);
  let n = m?.[1] !== undefined ? Number(m[1]) : 1;
  if (m?.[2] !== undefined) n /= Number(m[2]);
  if (!(n > 0)) return undefined;
  const v = (grams / count) * n;
  return Number.isFinite(v) ? v : undefined;
};

/** refs are the resolved items in order, so walk the parsed items skipping the ones that went to needsHelp. */
function describeLines(items: ParsedItem[], res: Resolution, lookup: FoodLookup): ResolvedLine[] {
  const skipped = new Set(res.needsHelp);
  const resolved = items.filter((i) => !skipped.has(i));
  return res.refs.map((ref, idx) => {
    const item = resolved[idx];
    const food = lookup.get(ref.source, ref.foodId);
    const count = item?.quantity.count;
    const unweighed = ref.source === 'batch' && !batchWeightKnown(ref.foodId);
    const off = ref.source === 'off' ? offProductMeta(ref.foodId) : undefined;
    // An unweighed batch portion has a nominal gram figure that means nothing, so it is never judged or displayed.
    const everyday = item !== undefined && lookup.search(item.foodQuery, 1)[0]?.serving?.label === ref.portionLabel;
    const unusual = item && !unweighed ? unusualServing(item, ref.grams, food, everyday && ref.portionLabel !== undefined) : null;
    const perPortionGrams = unitGrams(ref.portionLabel, ref.grams, count);
    return {
      name: food?.name ?? ref.foodId,
      source: ref.source,
      grams: ref.grams,
      ...(unweighed ? { weightUnknown: true } : {}),
      ...(ref.source === 'batch' && batchHasCustomIngredient(ref.foodId) ? { selfReported: true } : {}),
      ...(ref.source === 'batch' && batchHasScannedIngredient(ref.foodId) ? { scanned: true } : {}),
      ...(off ? { offFetchedAt: off.fetchedAt } : {}),
      ...(off?.lastModified !== undefined ? { offLastModified: off.lastModified } : {}),
      ...(count !== undefined && item?.quantity.grams === undefined ? { count } : {}),
      ...(ref.portionLabel !== undefined ? { portionLabel: ref.portionLabel } : {}),
      ...(perPortionGrams !== undefined ? { perPortionGrams } : {}),
      ...(unusual ? { unusual } : {}),
    };
  });
}

function identities(refs: FoodRef[], lookup: FoodLookup): FoodIdentity[] {
  const out: FoodIdentity[] = [];
  for (const r of refs) {
    const f = lookup.get(r.source, r.foodId);
    if (f) out.push({ name: f.name, allergens: [...f.allergens], source: r.source, ...(r.source === 'batch' && batchHasScannedIngredient(r.foodId) ? { scanned: true } : {}) });
  }
  return out;
}

/** Entry-level fped exists only when EVERY item has it: a partial total would read as "known" when part is unknown. */
function sumFped(refs: FoodRef[]): DiaryEntry['fped'] {
  if (refs.length === 0 || refs.some((r) => !r.fped)) return undefined;
  const total = { vegCupEq: 0, fruitCupEq: 0, wholeGrainOzEq: 0 };
  for (const r of refs) {
    total.vegCupEq += r.fped!.vegCupEq;
    total.fruitCupEq += r.fped!.fruitCupEq;
    total.wholeGrainOzEq += r.fped!.wholeGrainOzEq;
  }
  return total;
}

const needsAttention = (s: Session, failures: RuleFailure[], cards: WarningCard[]): boolean =>
  cards.length > 0 || failures.some((f) => f.category === 'safety') || s.lines.some((l) => l.unusual);

/** The meal named in words typed for this entry, for the paths that carry on from them. */
const said = (text: string): { meal?: MealSlot } => {
  const { meal } = mealHint(text);
  return meal ? { meal } : {};
};

const knownItems = (refs: FoodRef[], lookup: FoodLookup): ParsedItem[] =>
  refs.map((r) => {
    const n = unweighedPortions(r, lookup);
    return {
      rawFragment: n !== undefined ? portionsText(n) : `${Math.round(r.grams)} g`,
      quantity: n !== undefined ? { count: n } : { grams: r.grams },
      foodQuery: lookup.get(r.source, r.foodId)?.name ?? '',
    };
  });

export function useEntryFlow(deps: FlowDeps = defaultDeps, place?: Place): EntryFlow {
  const [stage, setStage] = useState<FlowStage>('idle');
  const [cards, setCards] = useState<WarningCard[]>([]);
  const [questions, setQuestions] = useState<SafetyQuestion[]>([]);
  const questionsRef = useRef<SafetyQuestion[]>([]);
  const [failures, setFailures] = useState<RuleFailure[]>([]);
  const [lines, setLines] = useState<ResolvedLine[]>([]);
  const [unresolved, setUnresolved] = useState<ParsedItem[]>([]);
  const [aiReadings, setAiReadings] = useState<AiReading[]>([]);
  const [aiRefused, setAiRefused] = useState(false);
  const [dataMissing, setDataMissing] = useState(false);
  const [viewingAlternatives, setViewingAlternatives] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [lastText, setLastText] = useState('');
  const [storedCount, setStoredCount] = useState(0);
  const [genericTargets, setGenericTargets] = useState(false);
  const [judgedDay, setJudgedDay] = useState<string | null>(null);
  // A part-finished entry (resolving, questions, the gate) must not be lost to an app update.
  useHoldUpdates(stage !== 'idle' && stage !== 'committed');
  const session = useRef<Session | null>(null);
  const seq = useRef(0);
  /** True while an entry is being written, so a second tap cannot write it twice or start another over it. */
  const committing = useRef(false);
  // A sheet that was closed while the food list was still loading must not go on to log what was discarded.
  useEffect(() => () => { seq.current++; }, []);
  /** What resolved when some items did not, kept so the person may continue without the unresolved ones. */
  const pendingResolution = useRef<{ items: ParsedItem[]; resolution: Resolution; viaAi?: boolean } | null>(null);
  const aiPending = useRef<AiApplied | null>(null);
  /** True while the pending reading is a DISH breakdown, whose amounts are the model's and not the database's. */
  const [dishPending, setDishPending] = useState(false);
  const revisesRef = useRef<Revises | null>(null);
  const keptRef = useRef<Session['kept'] | null>(null);
  const depsRef = useRef(deps);
  depsRef.current = deps;
  const placeRef = useRef(place);
  placeRef.current = place;
  /** What was stored last, handed to the outcome. */
  const loggedRef = useRef<Logged | undefined>(undefined);

  const clearPending = useCallback(() => {
    session.current = null;
    setCards([]);
    setQuestions([]);
    setFailures([]);
    setLines([]);
    setUnresolved([]);
    setAiReadings([]);
    setAiRefused(false);
    aiPending.current = null;
    setViewingAlternatives(false);
    setGenericTargets(false);
    setJudgedDay(null);
  }, []);

  const store = useCallback(async (action: 'added' | 'addedAfterAlternatives' | 'cancelled'): Promise<boolean> => {
    const s = session.current;
    if (!s) return false;
    const d = depsRef.current;
    // Abandoning a correction changes nothing: the original stays exactly as it was.
    loggedRef.current = undefined;
    if (s.revises && action === 'cancelled') return true;
    const entry: DiaryEntry = {
      id: globalThis.crypto.randomUUID(),
      at: s.revises ? s.revises.at : (s.backdatedTo ?? d.now()).toISOString(),
      rawText: s.text,
      resolution: s.kept?.resolution ?? (s.resolution.refs.some((r) => r.source === 'batch') ? 'batch' : s.viaAi ? 'ai' : 'local'),
      items: s.resolution.refs.map((r) => (r.source !== 'batch' ? r : {
        ...r,
        ...(batchHasCustomIngredient(r.foodId) ? { selfReported: true } : {}),
        ...(batchHasScannedIngredient(r.foodId) ? { scanned: true } : {}),
      })),
      nutrients: s.resolution.nutrients,
      coverage: s.resolution.coverage,
      classification: s.resolution.classification,
      // Every claim the person read, each at its own level: a card's absorbed claims are part of what was shown.
      warningsShown: cardsRef.current.flatMap((c) => [
        { ruleId: c.ruleId, level: c.level },
        ...c.merged.map((m) => ({ ruleId: m.ruleId, level: m.level })),
      ]),
      userAction: action,
      state: 'active',
    };
    // A revision keeps the slot the entry already had — including having none — and only a genuinely new entry
    // takes the clock's guess. This reads `revises`, not `kept`, because `kept` is set by the figure-correction
    // path alone: a text correction goes through `submit` and would otherwise have the clock overwrite a slot the
    // person chose, and invent one for an entry from before slots existed.
    const meal = s.revises ? s.revises.meal : (s.meal ?? mealFromClock(new Date(entry.at)));
    if (meal !== undefined) entry.meal = meal;
    if (s.revises ? s.revises.timeUnknown : s.backdatedTo) entry.timeUnknown = true;
    // A correction keeps the entry's own fped: the food is unchanged, so nothing is recomputed from the refs.
    const fped = s.kept ? s.kept.fped : sumFped(s.resolution.refs);
    if (fped) entry.fped = fped;
    if (s.kept && s.kept.correctedKeys.length > 0) entry.correctedKeys = s.kept.correctedKeys;
    try {
      if (s.revises) {
        const { id: _id, ...fields } = entry;
        await (d.store.reviseEntry ?? reviseEntry)(s.revises.id, fields);
      } else {
        await d.store.addEntry(entry);
      }
    } catch (e) {
      setError(`This entry could not be saved: ${e instanceof Error ? e.message : String(e)}`);
      return false;
    }
    // A portion eaten comes off the fridge counter. The entry is already safe, so a counter failure must not undo it.
    if (action !== 'cancelled' && !s.revises) {
      const portionsTaken: Logged['portionsTaken'] = [];
      for (const ref of s.resolution.refs) {
        if (ref.source !== 'batch') continue;
        const per = d.lookup.get('batch', ref.foodId)?.portions[0]?.grams;
        const n = per !== undefined ? portionsFor(ref.grams, per) : 1;
        try {
          let taken = 0;
          for (let i = 0; i < n; i++) if (await decrementBatchPortion(ref.foodId)) taken += 1;
          if (taken > 0) portionsTaken.push({ batchId: ref.foodId, n: taken });
        } catch { /* the counter is a convenience; the diary entry stands */ }
      }
      loggedRef.current = { entryId: entry.id, dayKey: localDayKey(entry.at), ...(entry.meal ? { meal: entry.meal } : {}), portionsTaken };
    }
    setStoredCount((n) => n + 1);
    return true;
  }, []);
  // The cards on screen at the moment of the click are exactly the cards that were shown.
  const cardsRef = useRef<WarningCard[]>([]);
  cardsRef.current = cards;
  const failuresRef = useRef<RuleFailure[]>([]);
  failuresRef.current = failures;

  const finish = useCallback(
    async (action: 'added' | 'addedAfterAlternatives' | 'cancelled') => {
      const s = session.current;
      if (!s || committing.current) return;
      const note = failuresRef.current;
      const shownLines = s.lines;
      committing.current = true;
      try {
        if (!(await store(action))) return;
      } finally {
        committing.current = false;
      }
      setOutcome({
        action: action === 'cancelled' ? 'cancelled' : 'added', lines: shownLines, failures: note,
        ...(loggedRef.current ? { logged: loggedRef.current } : {}),
      });
      clearPending();
      setError(null);
      setStage(action === 'cancelled' ? 'idle' : 'committed');
    },
    [store, clearPending],
  );

  const evaluateSession = useCallback(
    async (s: Session, initialAnswers: Record<string, boolean>, allowInstantCommit: boolean) => {
      let answers = initialAnswers;
      let out = evaluate(depsRef.current.rules, { ...s.base, answers });
      // A "no" given before, for these very foods, answers the question without asking again.
      const remembered = rememberedAnswers(depsRef.current.rules, out.questions, s.base);
      if (Object.keys(remembered).length > 0) {
        answers = { ...answers, ...remembered };
        out = evaluate(depsRef.current.rules, { ...s.base, answers });
      }
      const all = [...s.carried, ...out.failures];
      s.answers = answers;
      setCards(out.cards);
      cardsRef.current = out.cards;
      setQuestions(out.questions);
      questionsRef.current = out.questions;
      setFailures(all);
      failuresRef.current = all;
      if (out.questions.length > 0) {
        setStage('questions');
        return;
      }
      if (needsAttention(s, all, out.cards)) {
        setStage('gate');
        return;
      }
      // Silence is the normal case: nothing to show, so commit at once.
      if (allowInstantCommit) await finish(s.viewedAlternatives ? 'addedAfterAlternatives' : 'added');
    },
    [finish],
  );

  const run = useCallback(
    async (text: string, resolutionOverride?: { items: ParsedItem[]; resolution: Resolution; meal?: MealSlot }, viaAi = false) => {
      if (committing.current) return;
      const revises = revisesRef.current;
      const kept = keptRef.current;
      const my = ++seq.current;
      const d = depsRef.current;
      // Only words typed for THIS entry say which meal it is. The words of one being repeated name the meal it was then.
      const hint = resolutionOverride ? { text, ...(resolutionOverride.meal ? { meal: resolutionOverride.meal } : {}) } : mealHint(text);
      const chosen = placeRef.current;
      setLastText(text);
      setError(null);
      setOutcome(null);
      clearPending();
      setStage('resolving');
      try {
        await d.loadData();
        if (my !== seq.current) return;
        const ready = d.isDataReady();
        setDataMissing(!ready);
        const parsed = resolutionOverride ?? (() => {
          const items = splitWith(parseEntry(hint.text).items, d.lookup);
          return { items, resolution: resolveItems(items, d.lookup) };
        })();
        const { items, resolution } = parsed;
        const lns = describeLines(items, resolution, d.lookup);
        setLines(lns);
        setUnresolved(resolution.needsHelp);
        if (!resolutionOverride && ready && (resolution.needsHelp.length > 0 || items.length === 0)) {
          // Keep the local result first: declining the model's reading falls back to it.
          pendingResolution.current = { items, resolution };
          // Only the unresolved phrase leaves the device, and only when the person switched this on.
          // The reading is shown for correction BEFORE any rule runs; a failure here is silent.
          let refused = false;
          const applied = await applyAi(text, items, resolution, d.lookup, d.ai, (f: AiFailure) => {
            if (f === 'rejected') refused = true;
          }).catch(() => null);
          if (my !== seq.current) return;
          if (!applied) setAiRefused(refused);
          if (applied) {
            aiPending.current = applied;
            setLines(describeLines(applied.items, applied.resolution, d.lookup));
            setUnresolved(applied.resolution.needsHelp);
            setAiReadings(applied.readings);
            setStage('aiReview');
            return;
          }
        }
        if (resolution.needsHelp.length > 0 || resolution.refs.length === 0) {
          // Keep what did resolve so "continue without" can use it; nothing is stored yet.
          pendingResolution.current = { items, resolution, ...(viaAi ? { viaAi } : {}) };
          setStage('needsHelp');
          return;
        }

        // An entry for an earlier day is judged against that day's total and the week that ended on it.
        const meal = revises ? undefined : (hint.meal ?? chosen?.meal);
        const backdatedTo =
          !revises && chosen !== undefined && chosen.dayKey !== localDayKey(d.now())
            ? backdatedTime(chosen.dayKey, meal ?? mealFromClock(d.now()))
            : undefined;
        // A changed entry is judged against the day it belongs to, not the day it is being changed on.
        const now = revises ? new Date(revises.at) : (backdatedTo ?? d.now());
        const keys = last7DayKeys(now);
        // Started with the history read, not after it: the same figure the screens use, so the rules and the person see one
        // energy target. It never rejects; undefined means the formula.
        const reportedRead = loadReportedEnergy(now, d.store.healthDaysBetween);
        const carried: RuleFailure[] = [];
        let history: DiaryEntry[] = [];
        try {
          history = await d.store.entriesBetween(localDayRange(keys[0]!).fromISO, localDayRange(keys[6]!).toISO);
        } catch {
          carried.push({
            ruleId: 'history', category: 'nutrition',
            message: 'we could not read your earlier entries, so the daily and weekly checks may understate',
          });
        }
        if (my !== seq.current) return;
        // The entry being corrected is about to be replaced, so it must not count toward its own gate.
        if (revises) history = history.filter((e) => e.id !== revises.id);
        let profile: Profile | null = null;
        try {
          profile = await d.store.getProfile();
        } catch {
          profile = null;
        }
        const reported = await reportedRead;
        if (my !== seq.current) return;
        const foods = identities(resolution.refs, d.lookup);
        // Fail visibly: when only SOME refs lose their food, the engine (which reports only an empty list) stays silent,
        // and the safety rules would read as "checked, nothing found" for the foods they never saw.
        if (foods.length > 0 && foods.length < resolution.refs.length) {
          carried.push({
            ruleId: 'food-identity', category: 'safety',
            message: `${resolution.refs.length - foods.length} of the foods in this entry could not be identified, so the safety checks did not cover them`,
          });
        }
        const s: Session = {
          text, resolution, lines: lns, foods, answers: {}, viewedAlternatives: false, viaAi, carried, ...(revises ? { revises } : {}), ...(kept ? { kept } : {}),
          ...(backdatedTo ? { backdatedTo, meal: meal ?? mealFromClock(d.now()) } : meal ? { meal } : {}),
          base: {
            pending: resolution,
            foods,
            rawText: text,
            today: dayTotals(history, keys[6]!),
            week: weekContext(history, now),
            targets: computeTargets(profile, now, reported?.kcal),
            profile,
            now,
            shownToday: history.filter((e) => localDayKey(e.at) === keys[6]).flatMap((e) => e.warningsShown),
          },
        };
        session.current = s;
        setGenericTargets(s.base.targets.isGeneric);
        setJudgedDay(keys[6]! === localDayKey(d.now()) ? null : keys[6]!);
        await evaluateSession(s, {}, true);
      } catch (e) {
        if (my !== seq.current) return;
        setError(`Something went wrong while checking this entry: ${e instanceof Error ? e.message : String(e)}`);
        setStage('idle');
      }
    },
    [clearPending, evaluateSession],
  );

  const submit = useCallback(
    async (text: string, opts?: { revises?: Revises }) => {
      if (text.trim() === '') return;
      revisesRef.current = opts?.revises ?? null;
      keptRef.current = null;
      pendingResolution.current = null;
      await run(text);
    },
    [run],
  );

  const submitKnownFood = useCallback(
    async (food: DatasetFood, grams: number, text: string, source: FoodSource = 'off') => {
      revisesRef.current = null;
      keptRef.current = null;
      pendingResolution.current = null;
      const items: ParsedItem[] = [{ rawFragment: text, quantity: { grams }, foodQuery: food.name }];
      await run(text, { items, resolution: resolveKnownFood(source, food, grams) });
    },
    [run],
  );

  const correctEntry = useCallback(
    async (entry: DiaryEntry, c: Correction) => {
      // Not parsed: the foods stay exactly as the entry was committed, so no other database match can be substituted.
      const applied = applyCorrection(entry, c);
      const resolution: Resolution = {
        refs: entry.items,
        nutrients: applied.nutrients,
        coverage: applied.coverage,
        classification: entry.classification,
        needsHelp: [],
        confidence: 1,
      };
      revisesRef.current = revisionOf(entry);
      keptRef.current = { resolution: entry.resolution, fped: entry.fped, correctedKeys: applied.correctedKeys };
      pendingResolution.current = null;
      // No parsed items: nothing is re-judged as an unusual serving, since the portion is not what changes.
      await run(entry.rawText, { items: [], resolution });
    },
    [run],
  );

  /**
   * Change only which meal an entry belonged to.
   *
   * It does not go through `run`: no food is being re-read, so there is nothing to resolve and nothing to judge,
   * and putting a slot change through the warning gate would show someone a warning for moving breakfast to lunch.
   * It is still a revision, like every other change here — the original is kept as `superseded`, never mutated.
   */
  const setEntryMeal = useCallback(async (entry: DiaryEntry, meal: MealSlot): Promise<DiaryEntry | undefined> => {
    if (entry.meal === meal) return undefined;
    const d = depsRef.current;
    const { id: _id, ...fields } = { ...entry, meal };
    // The revision gets a new id, so the caller must follow it or it is left holding a superseded row.
    return (d.store.reviseEntry ?? reviseEntry)(entry.id, fields);
  }, []);

  /**
   * Log a meal the person saved earlier.
   *
   * The meal stores which foods and how much, never their figures or their flags, so this reads the foods as
   * they are today and works everything out again. From here it is an ordinary entry — the same rules, the
   * same warning gate, the same confirmation. Nothing is added silently.
   *
   * A meal whose foods are not all still there is not logged at all, and the refs that could not be replayed
   * are returned so the screen can say so. Logging the rest would quietly add a smaller meal than the person
   * asked for, with coverage claiming it was complete.
   */
  const submitSavedMeal = useCallback(
    async (meal: SavedMeal): Promise<FoodRef[]> => {
      const d = depsRef.current;
      await d.loadData();
      const { resolution, missing } = replaySavedMeal(meal, d.lookup);
      if (missing.length > 0 || resolution.refs.length === 0) return missing;
      // Same resets as every other way in: without them a correction still pending on this flow would make
      // this meal supersede that entry instead of adding one of its own.
      revisesRef.current = null;
      keptRef.current = null;
      pendingResolution.current = null;
      // The text is the foods and weights, not the meal's name: see mealEntryText.
      const text = mealEntryText(resolution.refs, d.lookup);
      await run(text, { items: knownItems(resolution.refs, d.lookup), resolution });
      return missing;
    },
    [run],
  );

  const submitPicked = useCallback(
    async (picks: Pick<FoodRef, 'source' | 'foodId' | 'grams' | 'portionLabel'>[], typed: string): Promise<FoodRef[]> => {
      const d = depsRef.current;
      await d.loadData();
      const hint = mealHint(typed);
      const typedItems = splitWith(parseEntry(hint.text).items, d.lookup);
      const typedResult = resolveItems(typedItems, d.lookup);
      // Every food, picked or typed, goes through the one place that rebuilds a ref and adds the figures up, so the
      // total's coverage is worked out over all of them and not over two half-totals.
      const bare = picks.map((p) => ({ ...p, classification: NO_FLAGS }) as FoodRef);
      const { resolution, missing } = replaySavedMeal({ id: '', name: '', savedAt: '', refs: [...bare, ...typedResult.refs] }, d.lookup);
      if (missing.length > 0) return missing;
      revisesRef.current = null;
      keptRef.current = null;
      pendingResolution.current = null;
      const skipped = new Set(typedResult.needsHelp);
      const items = [...knownItems(bare, d.lookup), ...typedItems.filter((i) => !skipped.has(i))];
      const words = [entryText(bare, d.lookup), typed.trim()].filter((s) => s !== '').join(', ');
      await run(words, { items, resolution: { ...resolution, needsHelp: typedResult.needsHelp }, ...(hint.meal ? { meal: hint.meal } : {}) });
      return [];
    },
    [run],
  );

  const relog = useCallback(
    async (entry: DiaryEntry): Promise<void> => {
      const d = depsRef.current;
      await d.loadData();
      const { resolution, missing } = replaySavedMeal({ id: '', name: '', savedAt: '', refs: entry.items }, d.lookup);
      revisesRef.current = null;
      keptRef.current = null;
      pendingResolution.current = null;
      if (missing.length > 0 || resolution.refs.length === 0) {
        // A food behind it is gone, so the words are all there is to go on.
        await run(mealHint(entry.rawText).text);
        return;
      }
      if (entry.correctedKeys && entry.correctedKeys.length > 0) {
        // Figures the person set by hand are theirs, and "the same again" means those.
        keptRef.current = { resolution: entry.resolution, fped: entry.fped, correctedKeys: entry.correctedKeys };
        await run(entry.rawText, {
          items: [],
          resolution: {
            refs: entry.items, nutrients: entry.nutrients, coverage: entry.coverage, classification: entry.classification,
            needsHelp: [], confidence: 1,
          },
        });
        return;
      }
      await run(entry.rawText, { items: knownItems(resolution.refs, d.lookup), resolution });
    },
    [run],
  );

  const changeAmounts = useCallback(
    async (entry: DiaryEntry, grams: number[]): Promise<FoodRef[]> => {
      const d = depsRef.current;
      await d.loadData();
      // The portion name is dropped where the weight changed: "1 slice" is no longer what this is.
      const refs = entry.items.map((r, i) => {
        const g = grams[i] ?? r.grams;
        if (g === r.grams) return r;
        const { portionLabel: _was, ...rest } = r;
        return { ...rest, grams: g };
      });
      const { resolution, missing } = replaySavedMeal({ id: '', name: '', savedAt: '', refs }, d.lookup);
      if (missing.length > 0 || resolution.refs.length === 0) return missing;
      revisesRef.current = revisionOf(entry);
      keptRef.current = null;
      pendingResolution.current = null;
      await run(entryText(resolution.refs, d.lookup), { items: knownItems(resolution.refs, d.lookup), resolution });
      return [];
    },
    [run],
  );

  const continueWithout = useCallback(async () => {
    const p = pendingResolution.current;
    const text = lastText;
    if (!p || p.resolution.refs.length === 0) return;
    await run(text, { items: p.items, resolution: { ...p.resolution, needsHelp: [] }, ...said(text) }, p.viaAi === true);
  }, [run, lastText]);

  const acceptAi = useCallback(async () => {
    const a = aiPending.current;
    setDishPending(false);
    if (!a) return;
    await run(lastText, { items: a.items, resolution: a.resolution, ...said(lastText) }, true);
  }, [run, lastText]);

  /**
   * Try the text again as a composite dish: ask what it is made of, then resolve each part in the dataset.
   *
   * Offered only where nothing else worked, because it is a bigger claim than reading one word — it is a guess
   * at a recipe. Everything after the component names is ordinary: the dataset supplies every figure, the gate
   * runs as usual, and the person confirms. A part the dataset cannot match stays unresolved on screen.
   */
  const tryDish = useCallback(async (): Promise<boolean> => {
    const d = depsRef.current;
    let refused = false;
    const applied = await applyDish(lastText, d.lookup, d.ai, (f: AiFailure) => {
      if (f === 'rejected') refused = true;
    }).catch(() => null);
    setAiRefused(refused);
    if (!applied) return false;
    // NOT `run`: passing a resolutionOverride skips the review stage and the gate may then commit instantly,
    // which would put amounts the model invented straight into the diary with nobody having seen them. The
    // amounts are the model's guess at a recipe — the one case where its figures DO reach a total — so this
    // goes through the same confirm-or-decline path the phrase reading uses. `acceptAi` does the committing.
    aiPending.current = applied;
    setAiReadings(applied.readings);
    setDishPending(true);
    setLines(describeLines(applied.items, applied.resolution, d.lookup));
    setUnresolved(applied.resolution.needsHelp);
    setStage('aiReview');
    return true;
  }, [lastText]);

  const rejectAi = useCallback(() => {
    setDishPending(false);
    const p = pendingResolution.current;
    if (!p) return;
    const d = depsRef.current;
    aiPending.current = null;
    setAiReadings([]);
    setLines(describeLines(p.items, p.resolution, d.lookup));
    setUnresolved(p.resolution.needsHelp);
    setStage('needsHelp');
  }, []);

  const answer = useCallback(
    (answerKey: string, yes: boolean) => {
      const s = session.current;
      if (!s) return;
      if (!yes) {
        const q = questionsRef.current.find((x) => x.answerKey === answerKey);
        if (q) rememberNo(answerKey, foodsAskedAbout(depsRef.current.rules, q, s.base));
      }
      void evaluateSession(s, { ...s.answers, [answerKey]: yes }, true).catch((e: unknown) => {
        setError(`Something went wrong while checking this entry: ${e instanceof Error ? e.message : String(e)}`);
      });
    },
    [evaluateSession],
  );

  const addAnyway = useCallback(async () => {
    const s = session.current;
    if (!s) return;
    await finish(s.viewedAlternatives ? 'addedAfterAlternatives' : 'added');
  }, [finish]);

  const showAlternatives = useCallback(() => {
    if (session.current) session.current.viewedAlternatives = true;
    setViewingAlternatives(true);
  }, []);
  const backToGate = useCallback(() => setViewingAlternatives(false), []);

  const cancel = useCallback(async () => {
    const s = session.current;
    if (!s) return;
    await finish('cancelled');
  }, [finish, clearPending]);

  const edit = useCallback(() => {
    seq.current++;
    clearPending();
    setOutcome(null);
    setStage('idle');
  }, [clearPending]);

  const dismissOutcome = useCallback(() => {
    setOutcome(null);
    setStage('idle');
  }, []);

  return {
    stage, cards, questions, failures, lines, unresolved, aiReadings, aiRefused, dishPending, dataMissing, viewingAlternatives, outcome, error, lastText,
    genericTargets, judgedDay, storedCount, submit, submitKnownFood, submitPicked, relog, changeAmounts, submitSavedMeal, correctEntry, setEntryMeal, answer, addAnyway, showAlternatives, backToGate, cancel, edit, continueWithout, acceptAi, tryDish, rejectAi, dismissOutcome,
  };
}
