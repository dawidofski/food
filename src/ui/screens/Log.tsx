import { useDeferredValue, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { isAiEnabled } from '@/state/aiSettings';
import { allSavedMeals as allMealsFromDb, putSavedMeal as putMealInDb } from '@/data/db';
import { mealFromEntry } from '@/domain/savedMeals';
import SavedMeals from '@/ui/components/SavedMeals';
import { useHoldUpdates } from '@/state/updates';
import { amountText, asPicked, eatenFoods, lastFragment, lastSameMeal, suggestFoods, usualFor, type Picked, type Suggestion } from '@/state/suggest';
import { defaultDeps, useEntryFlow, type FlowDeps, type Outcome, type Place } from '@/state/useEntryFlow';
import { localDayKey } from '@/domain/dayBoundary';
import { mealFromClock } from '@/domain/meals';
import type { DiaryEntry, FoodRef, MealSlot } from '@/types/diary';
import PlacePicker, { dayName, MEAL_NAME } from '@/ui/components/PlacePicker';
import Plate from '@/ui/components/Plate';
import VoiceInput from '@/ui/components/VoiceInput';
import { fmtGrams } from '@/ui/format';
import { useToday } from '@/ui/useToday';
import EntryRow from '@/ui/components/EntryRow';
import WarningGate, { CheckNotes, ResolvedLines } from './WarningGate';
import { FoodEditor } from './MyFoods';
import ScanBarcode, { type ScanDeps } from './ScanBarcode';

const RECENT_LIMIT = 8;
/** How far back "usual" looks. Long enough for a habit to show, short enough that an old one fades. */
const USUAL_DAYS = 45;

/** Which day the copied meal was on, seen from the day it is being copied to. */
function sameDayName(from: string, to: string, todayKey: string): string {
  if (to === todayKey) return dayName(from, todayKey);
  return new Date(`${from}T12:00:00`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
}

export default function Log({
  deps = defaultDeps,
  initialDraft = '',
  scan,
  onUnsavedWork,
  place: startPlace,
  startScanning = false,
  onLogged,
}: {
  deps?: FlowDeps;
  initialDraft?: string;
  /**
   * Reports whether there is work here that closing would destroy: typed text, an open food editor, a part-
   * finished scan, a meal part-way through being named, or a warning gate the person is reading. The same predicate `useHoldUpdates` uses, because
   * the same things are worth protecting from a service-worker reload and from a stray back swipe.
   */
  onUnsavedWork?: (unsaved: boolean) => void;
  /** The day and meal to start on. Absent means now. */
  place?: Place;
  /** Opens with the barcode panel already up, for the home-screen shortcut. */
  startScanning?: boolean;
  /** Called when an entry has reached the diary. When it is given, the caller says so and this screen does not. */
  onLogged?: (outcome: Outcome) => void;
  /** The barcode scanner's seam, injected by tests so nothing touches a camera or the network. */
  scan?: ScanDeps;
}) {
  const [dayKey, setDayKey] = useState(startPlace?.dayKey ?? localDayKey(deps.now()));
  const [meal, setMeal] = useState<MealSlot>(startPlace?.meal ?? mealFromClock(deps.now()));
  const flow = useEntryFlow(deps, { dayKey, meal });
  const [plate, setPlate] = useState<Picked[]>([]);
  const [history, setHistory] = useState<DiaryEntry[]>([]);
  /** Bumped when the food data has been read, so suggestions appear without another key press. */
  const [ready, setReady] = useState(() => deps.isDataReady());
  const [pickNote, setPickNote] = useState<string | null>(null);
  const box = useRef<HTMLInputElement | null>(null);
  const [draft, setDraft] = useState(initialDraft);
  // Left open overnight with nothing in it, the sheet moves on to the new day. Food already typed keeps the day it had.
  const todayKey = useToday(deps.now, (was, is) => {
    if (draft.trim() !== '' || plate.length > 0) return;
    setDayKey((k) => (k === was ? is : k));
    setMeal(mealFromClock(deps.now()));
  });
  const [recent, setRecent] = useState<DiaryEntry[]>([]);
  /** The name to start the editor with, or null when the editor is closed. */
  const [editorName, setEditorName] = useState<string | null>(null);
  /** True when the editor was opened from a scan, so the food it makes is a new thing eaten and not the word just typed. */
  const [fromScan, setFromScan] = useState(false);
  /** True while the barcode panel is open. A scan proposes a food; it never adds one. */
  const [scanning, setScanning] = useState(startScanning);
  /** One attempt per entry: asking twice spends the person's money for the same answer. */
  const [dishTried, setDishTried] = useState(false);
  const [dishFailed, setDishFailed] = useState(false);
  /** The entry being named as a meal, or null. */
  const [naming, setNaming] = useState<DiaryEntry | null>(null);
  const [mealName, setMealName] = useState('');
  const [mealNote, setMealNote] = useState<string | null>(null);
  const [mealsToken, setMealsToken] = useState(0);

  useEffect(() => {
    let live = true;
    const now = deps.now();
    const from = new Date(now.getTime() - USUAL_DAYS * 24 * 3600 * 1000).toISOString();
    const weekAgo = new Date(now.getTime() - 7 * 24 * 3600 * 1000).toISOString();
    deps.store
      .entriesBetween(from, now.toISOString())
      .then((rows) => {
        if (!live) return;
        setHistory(rows);
        setRecent([...rows].reverse().filter((e) => e.at >= weekAgo).slice(0, RECENT_LIMIT));
      })
      .catch(() => {
        if (!live) return;
        setHistory([]);
        setRecent([]);
      });
    return () => {
      live = false;
    };
  }, [deps, flow.storedCount]);

  useEffect(() => {
    let live = true;
    // The food list has to be in memory before anything can be suggested, and before a past food has a name.
    deps.loadData().then(() => { if (live) setReady(deps.isDataReady()); }, () => undefined);
    return () => { live = false; };
  }, [deps]);

  // Once an entry is stored (added or cancelled) the field is cleared; editing a pending entry keeps the text.
  useEffect(() => {
    if (!flow.outcome) return;
    setDraft('');
    setPlate([]);
  }, [flow.outcome]);

  const slowDraft = useDeferredValue(draft);
  const eaten = useMemo(() => eatenFoods(history), [history]);
  const suggestions = useMemo(
    () => (ready ? suggestFoods(lastFragment(slowDraft).fragment, deps.lookup, eaten) : []),
    [ready, slowDraft, deps.lookup, eaten],
  );
  const usual = useMemo(() => (ready ? usualFor(history, meal, deps.lookup) : []), [ready, history, meal, deps.lookup]);
  const same = useMemo(() => (ready ? lastSameMeal(history, meal, dayKey, deps.lookup) : undefined), [ready, history, meal, dayKey, deps.lookup]);

  /** The finished words stay in the box; the half-typed one becomes a food on the plate. */
  const pick = (s: Suggestion) => {
    setPlate((p) => [...p, { source: s.source, foodId: s.foodId, name: s.name, grams: s.grams, unit: s.unit, ...(s.unweighed ? { unweighed: true as const } : {}) }]);
    setDraft(lastFragment(draft).before);
    setPickNote(null);
    box.current?.focus();
  };

  /** Something is already waiting to be logged. Logging closes this sheet, so anything else has to join it, not replace it. */
  const pending = plate.length > 0 || draft.trim() !== '';

  /** Puts foods on the plate beside what is there. Returns the ones that are gone; when there are any, nothing is added. */
  const addToPlate = (refs: FoodRef[]): FoodRef[] => {
    const picked = refs.map((r) => asPicked(r, deps.lookup));
    const missing = refs.filter((_, i) => picked[i] === undefined);
    if (missing.length === 0) {
      setPlate((p) => [...p, ...picked.filter((x): x is Picked => x !== undefined)]);
      setPickNote(null);
      window.scrollTo?.({ top: 0 });
      box.current?.focus();
    }
    return missing;
  };

  const again = (e: DiaryEntry) => {
    setEditorName(null);
    if (!pending) { void flow.relog(e); return; }
    if (e.correctedKeys && e.correctedKeys.length > 0) {
      setPickNote('You corrected that entry’s figures by hand, so it can only be logged by itself. Log or clear what is above first.');
    } else if (e.items.length === 0 || addToPlate(e.items).length > 0) {
      setPickNote('A food in that entry is not among your foods any more, so it was not added.');
    }
  };

  const logRefs = (refs: Pick<FoodRef, 'source' | 'foodId' | 'grams' | 'portionLabel'>[], typed: string) => {
    setPickNote(null);
    void flow.submitPicked(refs, typed).then(
      (missing) => { if (missing.length > 0) setPickNote('One of those foods is not among your foods any more, so nothing was logged.'); },
      () => setPickNote('That could not be logged. Nothing has been saved.'),
    );
  };

  /** Everything on the plate and everything typed, as one entry. */
  const send = () => {
    const typed = draft.replace(/[\s,;+]+$/, '');
    if (plate.length === 0) void flow.submit(typed);
    else logRefs(plate.map(({ source, foodId, grams }) => ({ source, foodId, grams })), typed);
  };

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    setEditorName(null);
    send();
  };

  // Typed text, an open food editor, a part-finished scan and a half-typed meal name are unsaved work too.
  const typing = draft.trim() !== '' || plate.length > 0 || editorName !== null || scanning || mealName.trim() !== '';
  useHoldUpdates(typing);

  const gateOpen = flow.stage === 'gate' || flow.stage === 'questions';

  // A gate the person is part-way through reading counts as work: it cost them a submission and a wait.
  //
  // An outcome on screen means the entry reached the diary, so there is nothing left to lose and closing must
  // not ask. Without this the person logs a meal and is then asked whether to throw away "what you have typed
  // here", about food that is already saved and a box that is already empty.
  const unsaved =
    flow.outcome === null &&
    (typing || gateOpen || flow.stage === 'resolving' || flow.stage === 'needsHelp' || flow.stage === 'aiReview');
  useEffect(() => {
    onUnsavedWork?.(unsaved);
  }, [onUnsavedWork, unsaved]);

  // Last, so the caller already knows there is nothing left to lose when it closes this screen.
  const onLoggedRef = useRef(onLogged);
  onLoggedRef.current = onLogged;
  useEffect(() => {
    if (flow.outcome?.action === 'added') onLoggedRef.current?.(flow.outcome);
  }, [flow.outcome]);

  const nothingYet = draft.trim() === '' && plate.length === 0 && !scanning && editorName === null && flow.stage === 'idle';

  return (
    <main className="mx-auto min-h-screen w-full max-w-xl space-y-4 p-4">
      <h1 className="text-xl font-semibold">What did you eat?</h1>

      <PlacePicker dayKey={dayKey} meal={meal} todayKey={todayKey} onDay={setDayKey} onMeal={setMeal} />

      {plate.length > 0 && (
        <Plate
          items={plate}
          onChange={(i, grams) => setPlate((p) => p.map((x, n) => (n === i ? { ...x, grams } : x)))}
          onRemove={(i) => setPlate((p) => p.filter((_, n) => n !== i))}
        />
      )}

      <form onSubmit={onSubmit} className="flex gap-2">
        <label htmlFor="entry-text" className="sr-only">What you ate</label>
        <input
          id="entry-text"
          ref={box}
          type="text"
          enterKeyHint="done"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder={plate.length > 0 ? 'Anything else?' : 'e.g. 2 eggs and toast'}
          autoComplete="off"
          className="min-h-14 min-w-0 flex-1 rounded-xl border-2 border-slate-400 dark:border-slate-500 px-3 text-lg"
        />
        <button type="submit" className="min-h-14 rounded-xl bg-slate-900 dark:bg-slate-100 px-6 text-lg text-white dark:text-slate-900">Log</button>
      </form>
      {pickNote !== null && <p role="alert" className="text-sm text-red-800 dark:text-red-300">{pickNote}</p>}

      {suggestions.length > 0 && !gateOpen && flow.stage !== 'needsHelp' && flow.stage !== 'aiReview' && (
        <ul aria-label="Foods that match" className="divide-y divide-slate-200 dark:divide-slate-800 rounded-xl border border-slate-300 dark:border-slate-700">
          {suggestions.map((s) => (
            <li key={`${s.source}:${s.foodId}`}>
              <button type="button" onClick={() => pick(s)} className="flex min-h-12 w-full items-center justify-between gap-3 px-3 py-2 text-left">
                <span className="min-w-0">
                  <span className="block text-base">{s.name}</span>
                  {s.fullName.toLowerCase() !== s.name.toLowerCase() && (
                    <span className="block truncate text-xs text-slate-600 dark:text-slate-400">{s.fullName}</span>
                  )}
                </span>
                <span className="shrink-0 text-xs text-slate-600 dark:text-slate-400">
                  {s.why === 'eaten' ? 'logged before · ' : s.why === 'own' ? 'yours · ' : ''}{amountText(s, fmtGrams)}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}

      {!scanning && plate.length === 0 && <VoiceInput text={draft} onText={setDraft} />}

      {!scanning && (
        <button
          type="button"
          onClick={() => { setEditorName(null); setScanning(true); }}
          className="min-h-12 w-full rounded-xl border border-slate-400 dark:border-slate-500 px-4 text-base"
        >
          Scan a barcode
        </button>
      )}

      {scanning && (
        <ScanBarcode
          {...(scan ? { deps: scan } : {})}
          onClose={() => setScanning(false)}
          onEnterManually={() => { setScanning(false); setFromScan(true); setEditorName(''); }}
          onLog={(food, grams, text) => {
            setScanning(false);
            if (pending) {
              setPlate((p) => [...p, { source: 'off', foodId: food.id, name: food.name, grams, unit: { grams, label: `${Math.round(grams)} g` } }]);
              return;
            }
            void flow.submitKnownFood(food, grams, text);
          }}
        />
      )}

      {nothingYet && same && (
        <button
          type="button"
          onClick={() => logRefs(same.refs, '')}
          className="min-h-14 w-full rounded-xl border-2 border-slate-900 dark:border-slate-100 px-4 py-2 text-left"
        >
          <span className="block text-base font-semibold">{`Same ${MEAL_NAME[meal].toLowerCase()} as ${sameDayName(same.dayKey, dayKey, todayKey)}`}</span>
          <span className="block text-sm text-slate-700 dark:text-slate-300">{same.label}</span>
        </button>
      )}
      {nothingYet && usual.length > 0 && (
        <section aria-label={`Usual for ${MEAL_NAME[meal].toLowerCase()}`} className="space-y-1">
          <h2 className="text-sm font-semibold uppercase text-slate-600 dark:text-slate-400">{`Usual for ${MEAL_NAME[meal].toLowerCase()}`}</h2>
          <div className="flex flex-wrap gap-2">
            {usual.map((u) => (
              <button key={u.key} type="button" onClick={() => logRefs(u.refs, '')} className="min-h-11 rounded-full border border-slate-400 dark:border-slate-500 px-4 text-left text-base">
                {u.label}
              </button>
            ))}
          </div>
          <p className="text-xs text-slate-600 dark:text-slate-400">One tap logs it, in the amount you had last time.</p>
        </section>
      )}

      {flow.stage === 'resolving' && <p className="text-sm text-slate-600 dark:text-slate-400">Checking&hellip;</p>}
      {flow.error && !gateOpen && <p role="alert" className="text-sm text-red-800 dark:text-red-300">{flow.error}</p>}

      {editorName !== null && (
        <section className="rounded-xl border-2 border-slate-400 dark:border-slate-500 p-3">
          <FoodEditor
            initialName={editorName.charAt(0).toUpperCase() + editorName.slice(1)}
            onCancel={() => { setEditorName(null); setFromScan(false); }}
            onSaved={(saved) => {
              setEditorName(null);
              // Made for a scan that found nothing, it goes on the plate with its amount to check, beside anything
              // already there. Made for a word that was not known, that same text can now be read.
              if (fromScan) {
                setFromScan(false);
                const { grams, label } = saved.referencePortion;
                setPlate((p) => [...p, { source: 'custom', foodId: saved.id, name: saved.name, grams, unit: { grams, label } }]);
              } else if (plate.length > 0) send();
              else if (flow.lastText.trim() !== '') void flow.submit(flow.lastText);
              else setDraft(saved.name);
            }}
          />
        </section>
      )}

      {flow.stage === 'needsHelp' && editorName === null && (
        <section className="space-y-3 rounded-xl border-2 border-slate-400 dark:border-slate-500 p-3">
          {flow.dataMissing ? (
            <p>The food database could not be loaded, so nothing could be matched. Nothing has been saved.</p>
          ) : flow.unresolved.length > 0 ? (
            <p>
              I don&rsquo;t know {flow.unresolved.map((u) => `“${u.foodQuery}”`).join(', ')} yet. Nothing has been saved.
            </p>
          ) : (
            <p>I couldn&rsquo;t find a food in that. Nothing has been saved.</p>
          )}
          {flow.aiRefused && (
            <p data-testid="ai-refused" className="text-sm text-slate-700 dark:text-slate-300">
              The AI helper was asked but the service refused the request, so it could not read this; adding it yourself still works.
            </p>
          )}
          {flow.lines.length > 0 && <ResolvedLines lines={flow.lines} />}
          <div className="flex flex-col gap-2">
            {flow.unresolved.map((u) => (
              <button
                key={u.rawFragment}
                type="button"
                onClick={() => setEditorName(u.foodQuery)}
                className="min-h-12 rounded-lg border border-slate-400 dark:border-slate-500 px-4 text-left"
              >
                Add &ldquo;{u.foodQuery}&rdquo; as my own food
              </button>
            ))}
            {isAiEnabled() && plate.length === 0 && (
              <button
                type="button"
                onClick={() => { setDishTried(true); void flow.tryDish().then((ok) => { if (!ok) setDishFailed(true); }); }}
                disabled={dishTried}
                className="min-h-12 rounded-lg border border-slate-400 dark:border-slate-500 px-4 text-left disabled:opacity-50"
              >
                It&rsquo;s a dish &mdash; work out what&rsquo;s in it
              </button>
            )}
            {dishFailed && (
              <p role="alert" className="text-sm">
                {flow.aiRefused
                  ? 'The AI service could not be reached or refused the request, so nothing was worked out. Adding it yourself still works.'
                  : 'That could not be broken down either. Adding it yourself still works.'}
              </p>
            )}
            <button type="button" onClick={() => setEditorName('')} className="min-h-12 rounded-lg border border-slate-400 dark:border-slate-500 px-4 text-left">
              Enter the nutrition manually
            </button>
            {flow.lines.length > 0 && (
              <button type="button" onClick={() => void flow.continueWithout()} className="min-h-12 rounded-lg border border-slate-400 dark:border-slate-500 px-4 text-left">
                Log the rest without it
              </button>
            )}
            <button type="button" onClick={flow.edit} className="min-h-11 text-left text-sm underline">Change what I typed</button>
          </div>
        </section>
      )}

      {flow.stage === 'aiReview' && (
        <section data-testid="ai-review" className="space-y-3 rounded-xl border-2 border-slate-400 dark:border-slate-500 p-3">
          <p className="font-medium">
            {flow.dishPending
              ? 'DeepSeek (an AI) was asked what this dish is made of. Please check it before anything is checked or saved.'
              : 'I didn’t recognise part of that, so DeepSeek (an AI) was asked to read it. Please check its reading before anything is checked or saved.'}
          </p>
          <ul className="space-y-1">
            {flow.aiReadings.map((r) => (
              <li key={r.phrase} className="text-sm">
                You typed &ldquo;{r.phrase}&rdquo;. The AI described it as &ldquo;{r.description}&rdquo;, which matches {r.reads.join(' and ')} in the database.
              </li>
            ))}
          </ul>
          <p className="text-sm text-slate-700 dark:text-slate-300">
            {flow.dishPending
              ? 'Each food was found in the database and every nutrition figure comes from there — but the AMOUNTS are the AI’s guess at a typical serving, not a measurement and not from the database. Treat them as a starting point: use this, then open the entry to correct any amount, or type it yourself instead.'
              : 'The AI only described your words; the food was then found in the database. The amounts below come from the database, not from the AI.'}
          </p>
          {flow.lines.length > 0 && <ResolvedLines lines={flow.lines} />}
          <div className="flex flex-col gap-2">
            <button type="button" onClick={() => void flow.acceptAi()} className="min-h-12 rounded-lg bg-slate-900 dark:bg-slate-100 px-4 text-left text-white dark:text-slate-900">
              Use this reading
            </button>
            <button type="button" onClick={flow.rejectAi} className="min-h-12 rounded-lg border border-slate-400 dark:border-slate-500 px-4 text-left">
              Don&rsquo;t use it
            </button>
            <button type="button" onClick={flow.edit} className="min-h-11 text-left text-sm underline">Change what I typed</button>
          </div>
        </section>
      )}

      {flow.outcome && !(onLogged && flow.outcome.action === 'added') && (
        <section role="status" data-testid="outcome" className="space-y-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 p-3">
          {flow.outcome.action === 'added' ? (
            <>
              <p className="font-medium">Added.</p>
              <ResolvedLines lines={flow.outcome.lines} />
              <CheckNotes failures={flow.outcome.failures} />
            </>
          ) : (
            <p>Cancelled. It is kept in your history as cancelled and is not counted in any total.</p>
          )}
          <button type="button" onClick={flow.dismissOutcome} className="min-h-11 text-sm underline">Dismiss</button>
        </section>
      )}

      <SavedMeals
        reloadToken={mealsToken}
        store={deps.store}
        onLog={(m) => (pending ? Promise.resolve(addToPlate(m.refs)) : flow.submitSavedMeal(m))}
      />

      {naming && (
        <section aria-label="Name this meal" className="space-y-2 rounded-xl border-2 border-slate-400 dark:border-slate-500 p-3">
          <p className="text-base">{`Save “${naming.rawText}” as a meal you can log again?`}</p>
          <p className="text-xs text-slate-600 dark:text-slate-400">
            It remembers which foods and how much — not their figures. Each time you log it, those foods are
            read again as they are then, so a correction you make to one later reaches this meal too.
          </p>
          <label className="block text-sm">
            Call it
            <input
              type="text"
              value={mealName}
              onChange={(e) => setMealName(e.target.value)}
              autoComplete="off"
              placeholder="my usual porridge"
              className="mt-1 min-h-12 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3"
            />
          </label>
          {mealNote && <p role="alert" className="text-sm">{mealNote}</p>}
          <div className="flex gap-2">
            <button
              type="button"
              disabled={mealName.trim() === ''}
              onClick={() => {
                const m = mealFromEntry(naming, mealName, globalThis.crypto.randomUUID(), deps.now().toISOString());
                if (m === undefined) {
                  setMealNote('That entry has no foods with a weight behind it, so there is nothing to log again.');
                  return;
                }
                // Two meals with the same name are two identical buttons: there would be no way to tell which
                // one you were about to log, or which one you were removing.
                void (deps.store.allSavedMeals ?? allMealsFromDb)()
                  .then((existing) => {
                    if (existing.some((e) => e.name.toLowerCase() === m.name.toLowerCase())) {
                      setMealNote(`You already have a meal called “${m.name}”. Give this one a different name, or remove that one first.`);
                      return undefined;
                    }
                    return (deps.store.putSavedMeal ?? putMealInDb)(m).then(() => {
                      setNaming(null);
                      setMealName('');
                      setMealsToken((n) => n + 1);
                    });
                  })
                  .catch(() => setMealNote('That could not be saved.'));
              }}
              className="min-h-12 flex-1 rounded-lg border border-slate-900 dark:border-slate-100 px-3 text-sm font-semibold disabled:opacity-50"
            >
              Save it
            </button>
            <button type="button" onClick={() => { setNaming(null); setMealName(''); setMealNote(null); }} className="min-h-12 rounded-lg border border-slate-300 dark:border-slate-700 px-3 text-sm">
              Cancel
            </button>
          </div>
        </section>
      )}

      {recent.length > 0 && (
        <section aria-label="Recent entries">
          <h2 className="text-sm font-semibold uppercase text-slate-600 dark:text-slate-400">Recent</h2>
          <ul>
            {recent.map((e) => (
              <EntryRow
                key={e.id}
                entry={e}
                onRelog={() => again(e)}
                onSaveMeal={(row) => { setNaming(row); setMealNote(null); }}
              />
            ))}
          </ul>
        </section>
      )}

      {gateOpen && <WarningGate flow={flow} />}
    </main>
  );
}
