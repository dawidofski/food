import { useEffect, useState, type FormEvent } from 'react';
import { localDayKey } from '@/domain/dayBoundary';
import { isKnownValue } from '@/domain/nutrients';
import type { Correction } from '@/domain/corrections';
import { deleteEntry } from '@/data/db';
import { mealHint } from '@/domain/parseEntry';
import { offProductMeta } from '@/data/offCache';
import { revisionOf, useEntryFlow, type FlowDeps } from '@/state/useEntryFlow';
import type { DiaryEntry, Level } from '@/types/diary';
import type { NutrientKey } from '@/types/nutrients';
import CoverageNote, { NUTRIENT_LABEL } from '@/ui/components/CoverageNote';
import { fmtAmount } from '@/ui/components/NutrientBar';
import { FIGURES_LEAD, PartialFigureNote, figureText, isPartialFigure, partialNoteId, readFigure } from '@/ui/components/figureForm';
import OpenFoodFactsBadge from '@/ui/components/OpenFoodFactsBadge';
import EstimateBadge from '@/ui/components/EstimateBadge';
import { noEstimateText } from '@/ui/estimateText';
import SelfReportedBadge from '@/ui/components/SelfReportedBadge';
import CorrectedBadge from '@/ui/components/CorrectedBadge';
import EntryTime from '@/ui/components/EntryTime';
import MealPicker from '@/ui/components/MealPicker';
import TagPicker from '@/ui/components/TagPicker';
import { useAppBack } from '@/ui/useAppBack';
import WarningGate from './WarningGate';
import { fieldClass } from './FirstRun';

const LEVEL_WORD: Record<Level, string> = { INFO: 'info', MODERATE: 'moderate', HIGH: 'high', CRITICAL: 'critical' };
const SHOWN: NutrientKey[] = ['energyKcal', 'proteinG', 'fibreG', 'sodiumMg', 'satFatG', 'addedSugarsG'];
const btn = 'min-h-12 rounded-xl border border-slate-500 px-4 text-base';

/** The day and time of an entry, or the day alone when its time was never known. */
const whenText = ({ at, timeUnknown }: DiaryEntry): string => {
  const d = new Date(at);
  return Number.isFinite(d.getTime())
    ? d.toLocaleString('en-GB', { weekday: 'long', day: 'numeric', month: 'short', ...(timeUnknown ? {} : { hour: '2-digit', minute: '2-digit' }) })
    : '';
};

/** What removing this entry takes off the day's totals: only figures that are actually known, never a zero for an unknown. */
function removalText(entry: DiaryEntry, isToday: boolean): string {
  const parts: string[] = [];
  for (const k of SHOWN) {
    const v = entry.nutrients[k];
    if (!isKnownValue(v)) continue;
    const { name, unit } = NUTRIENT_LABEL[k];
    parts.push(unit === 'kcal' ? `${fmtAmount(v)} kcal` : `${fmtAmount(v)} ${unit} ${name}`);
  }
  const day = isToday ? 'today' : 'that day';
  if (parts.length === 0) return `This entry has no nutrient figures, so ${day}’s totals will not change.`;
  const list = parts.length === 1 ? parts[0]! : `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`;
  return `This will remove ${list} from ${day}’s totals.`;
}

const fieldText = (entry: DiaryEntry, k: NutrientKey): string => figureText(entry.nutrients[k]);

/** Names of the figures the person corrected by hand. A key this build does not know is skipped, never thrown on. */
function correctedNames(keys: NutrientKey[] | undefined): string[] {
  const labels: Partial<Record<string, { name: string }>> = NUTRIENT_LABEL;
  return [...new Set(keys ?? [])].flatMap((k) => {
    const name = labels[k]?.name;
    return name ? [name] : [];
  });
}

function listNames(names: string[]): string {
  return names.length <= 1 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

export default function EntryDetail({
  entry, deps, onClose, onChanged,
}: {
  entry: DiaryEntry;
  deps: FlowDeps;
  onClose: () => void;
  onChanged: (nextId?: string) => void;
}) {
  const flow = useEntryFlow(deps);
  useAppBack(onClose);
  const [mode, setMode] = useState<'view' | 'edit' | 'amounts' | 'figures' | 'confirmDelete'>('view');
  const [text, setText] = useState(entry.rawText);
  const [failed, setFailed] = useState<string | null>(null);
  /** Corrected figures belong to the weights they were typed for, and a batch portion or a missing food has no weight to change. */
  const canChangeAmounts =
    entry.items.length > 0 && !(entry.correctedKeys && entry.correctedKeys.length > 0) &&
    entry.items.every((i) => i.source !== 'batch' && deps.lookup.get(i.source, i.foodId) !== undefined);
  const initialAmounts = (): string[] => entry.items.map((i) => String(Math.round(i.grams * 10) / 10));
  const [amounts, setAmounts] = useState(initialAmounts);
  const [amountError, setAmountError] = useState<string | null>(null);
  const onSaveAmounts = (e: FormEvent) => {
    e.preventDefault();
    const was = initialAmounts();
    // An untouched box keeps the exact weight, which may have more decimals than the box shows.
    const grams = entry.items.map((it, i) => (amounts[i] === was[i] ? it.grams : Number((amounts[i] ?? '').trim().replace(',', '.') || NaN)));
    if (grams.some((g) => !Number.isFinite(g) || g <= 0 || g > 5000)) {
      setAmountError('Every amount needs a number of grams, more than 0 and at most 5000. Nothing has been changed.');
      return;
    }
    setAmountError(null);
    if (grams.every((g, i) => g === entry.items[i]!.grams)) { setMode('view'); return; }
    void flow.changeAmounts(entry, grams).then(
      (missing) => { if (missing.length > 0) setAmountError('One of these foods is not among your foods any more, so the amounts cannot be changed.'); },
      () => setAmountError('That could not be saved. Nothing has been changed.'),
    );
  };
  const initialFigures = (): Partial<Record<NutrientKey, string>> => Object.fromEntries(SHOWN.map((k) => [k, fieldText(entry, k)]));
  const [figures, setFigures] = useState(initialFigures);
  const [figureError, setFigureError] = useState<string | null>(null);
  const [mealError, setMealError] = useState<string | null>(null);
  const [mealSaving, setMealSaving] = useState(false);
  /** Changes what goes with the entry and not its food. A revision has a new id; without handing it up, the diary reloads, cannot find this entry and closes the screen under the person. */
  const change = (save: () => Promise<DiaryEntry | undefined>, what: string) => {
    if (mealSaving) return;
    setMealError(null);
    setMealSaving(true);
    void save()
      .then((revision) => onChanged(revision?.id))
      .catch(() => setMealError(`${what} could not be changed. The entry is unchanged.`))
      .finally(() => setMealSaving(false));
  };

  useEffect(() => {
    if (!flow.outcome) return;
    if (flow.outcome.action === 'added') {
      onChanged();
      onClose();
    } else {
      // Abandoning a correction changes nothing; stay on the form.
      flow.dismissOutcome();
    }
  }, [flow.outcome]); // eslint-disable-line react-hooks/exhaustive-deps

  const ruleTitle = (id: string): string => deps.rules.find((r) => r.id === id)?.title ?? id;
  const isToday = localDayKey(entry.at) === localDayKey(deps.now());
  const gateOpen = flow.stage === 'gate' || flow.stage === 'questions';

  const onSave = (e: FormEvent) => {
    e.preventDefault();
    // Words that name another meal than before move the entry to it. Unchanged ones do not: it may have been moved by hand.
    const said = mealHint(text).meal;
    const moved = said !== undefined && said !== mealHint(entry.rawText).meal;
    void flow.submit(text, { revises: { ...revisionOf(entry), ...(moved ? { meal: said } : {}) } });
  };

  const onSaveFigures = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    // Only fields that changed are sent: an untouched field changes nothing, and a figure not shown here is never mentioned.
    const correction: Correction = {};
    for (const k of SHOWN) {
      // Read from the DOM now, never cached: a flag mirrored into state goes stale when the DOM changes without a React event.
      const badInput = (e.currentTarget.elements.namedItem(`fig-${k}`) as HTMLInputElement | null)?.validity.badInput ?? false;
      const read = readFigure(k, figures[k] ?? '', fieldText(entry, k), badInput);
      if (read.kind === 'refused') { setFigureError(read.message); return; }
      if (read.kind === 'clear') correction[k] = null;
      else if (read.kind === 'set') correction[k] = read.value;
    }
    setFigureError(null);
    if (Object.keys(correction).length === 0) { setMode('view'); return; }
    void flow.correctEntry(entry, correction);
  };

  const confirmDelete = async () => {
    try {
      await (deps.store.deleteEntry ?? deleteEntry)(entry.id);
      onChanged();
      onClose();
    } catch (e) {
      setFailed(`This could not be deleted: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  return (
    <section aria-label="Entry" className="space-y-4">
      <button type="button" onClick={onClose} className="min-h-11 text-sm underline">Back to the diary</button>
      <div>
        <h2 className="text-xl font-semibold">{entry.rawText}</h2>
        <p className="text-sm text-slate-600 dark:text-slate-400">{whenText(entry)}</p>
      </div>

      <MealPicker
        value={entry.meal}
        // Disabled while a write is in flight, and while the gate is open: a revision here would supersede the
        // row the pending correction is about, and discard it.
        disabled={mealSaving || gateOpen}
        onChange={(m) => {
          if (m !== entry.meal) change(() => flow.setEntryMeal(entry, m), 'That meal');
        }}
      />
      <EntryTime entry={entry} now={deps.now} disabled={mealSaving || gateOpen} onSave={(at) => change(() => flow.setEntryTime(entry, at), 'That time')} />
      <TagPicker value={entry.tags ?? []} disabled={mealSaving || gateOpen} onToggle={(t, on) => change(() => flow.setEntryTag(entry, t, on), 'That tag')} />
      {mealError && <p role="alert" className="text-sm">{mealError}</p>}

      <ul className="space-y-1">
        {entry.items.map((i, n) => (
          <li key={`${i.foodId}-${n}`} className="text-base">
            {deps.lookup.get(i.source, i.foodId)?.name ?? i.foodId}
            {i.source !== 'batch' && Number.isFinite(i.grams) && ` — ${fmtAmount(i.grams)} g`}
            {i.source === 'batch' && <span className="ml-1 text-sm text-slate-700 dark:text-slate-300">(portion from a batch)</span>}
            {(i.source === 'custom' || i.selfReported) && <SelfReportedBadge />}
            {(i.source === 'ai' || i.estimated) && <EstimateBadge part={i.source !== 'ai'} />}
            {i.scanned && <OpenFoodFactsBadge part />}
            {i.source === 'off' && <OpenFoodFactsBadge {...(offProductMeta(i.foodId)?.lastModified !== undefined ? { lastModified: offProductMeta(i.foodId)!.lastModified! } : {})} />}
          </li>
        ))}
      </ul>

      {correctedNames(entry.correctedKeys).length > 0 && (
        <p className="text-sm text-teal-900 dark:text-teal-200">
          <CorrectedBadge keys={entry.correctedKeys} />
          {` You corrected ${listNames(correctedNames(entry.correctedKeys))} by hand. The entry’s other figures are unchanged.`}
        </p>
      )}

      <dl className="space-y-1 text-sm">
        {SHOWN.map((k) => {
          const v = entry.nutrients[k];
          if (!isKnownValue(v)) return null;
          const { name, unit } = NUTRIENT_LABEL[k];
          return (
            <div key={k} className="flex justify-between gap-2">
              <dt className="capitalize">{name}</dt>
              <dd>{entry.coverage[k] === 'partial' ? <CoverageNote nutrient={k} coverage="partial" value={v} /> : `${fmtAmount(v)} ${unit}`}</dd>
            </div>
          );
        })}
      </dl>

      <section aria-label="Warnings shown" className="space-y-1 card">
        <h3 className="text-sm font-semibold">Shown when you logged this</h3>
        {entry.warningsShown.length === 0 ? (
          <p className="text-sm">No warnings were shown for this entry.</p>
        ) : (
          <ul className="text-sm">
            {entry.warningsShown.map((w, n) => (
              <li key={`${w.ruleId}-${n}`}>{`${ruleTitle(w.ruleId)} (${LEVEL_WORD[w.level]})`}</li>
            ))}
          </ul>
        )}
        {entry.userAction === 'addedAfterAlternatives' && <p className="text-sm">You looked at the alternatives before adding it.</p>}
      </section>

      {failed && <p role="alert" className="text-sm text-slate-900 dark:text-slate-100">{failed}</p>}

      {mode === 'view' && (
        <div className="flex flex-wrap gap-2">
          {canChangeAmounts && <button type="button" className={`${btn} flex-1`} onClick={() => { setAmounts(initialAmounts()); setMode('amounts'); }}>Change amounts</button>}
          <button type="button" className={`${btn} flex-1`} onClick={() => setMode('edit')}>Edit</button>
          <button type="button" className={`${btn} flex-1`} onClick={() => setMode('figures')}>Correct the figures</button>
          <button type="button" className={`${btn} flex-1`} onClick={() => setMode('confirmDelete')}>Delete</button>
        </div>
      )}

      {mode === 'amounts' && (
        <form onSubmit={onSaveAmounts} className="space-y-3">
          {entry.items.map((i, n) => (
            <div key={`${i.foodId}-${n}`}>
              <label htmlFor={`amount-${n}`} className="block text-sm font-medium">{`${deps.lookup.get(i.source, i.foodId)?.name ?? i.foodId} (g)`}</label>
              <input
                id={`amount-${n}`}
                type="text"
                inputMode="decimal"
                value={amounts[n] ?? ''}
                onChange={(e) => setAmounts((a) => a.map((x, k) => (k === n ? e.target.value : x)))}
                className={fieldClass}
              />
            </div>
          ))}
          <p className="text-sm text-slate-700 dark:text-slate-300">
            The changed entry is checked again before it replaces this one. The original is kept in your history.
          </p>
          {amountError && <p role="alert" className="text-sm text-red-800 dark:text-red-300">{amountError}</p>}
          {flow.error && !gateOpen && <p role="alert" className="text-sm">{flow.error}</p>}
          <div className="flex gap-2">
            <button type="submit" className={`${btn} flex-1 bg-yolk-400 text-ink`}>Save amounts</button>
            <button type="button" className={`${btn} flex-1`} onClick={() => { flow.edit(); setAmountError(null); setMode('view'); }}>Discard</button>
          </div>
        </form>
      )}

      {mode === 'figures' && (
        <form onSubmit={onSaveFigures} className="space-y-3">
          <p className="text-sm text-slate-700 dark:text-slate-300">{FIGURES_LEAD}</p>
          {SHOWN.map((k) => (
            <div key={k}>
              <label htmlFor={`fig-${k}`} className="block text-sm font-medium capitalize">{`${NUTRIENT_LABEL[k].name} (${NUTRIENT_LABEL[k].unit})`}</label>
              <input
                id={`fig-${k}`}
                type="number"
                inputMode="decimal"
                step="any"
                value={figures[k] ?? ''}
                onChange={(e) => setFigures((f) => ({ ...f, [k]: e.target.value }))}
                className={fieldClass}
                {...(isPartialFigure(entry.coverage, k, entry.nutrients[k]) ? { 'aria-describedby': partialNoteId(`fig-${k}`) } : {})}
              />
              <PartialFigureNote k={k} coverage={entry.coverage} value={entry.nutrients[k]} inputId={`fig-${k}`} />
            </div>
          ))}
          <p className="text-sm text-slate-700 dark:text-slate-300">
            The corrected entry is checked again before it replaces this one. The original is kept in your history.
          </p>
          {figureError && <p role="alert" className="text-sm text-red-800 dark:text-red-300">{figureError}</p>}
          {flow.error && !gateOpen && <p role="alert" className="text-sm text-slate-900 dark:text-slate-100">{flow.error}</p>}
          <div className="flex gap-2">
            <button type="submit" className={`${btn} flex-1 bg-yolk-400 text-ink`}>Save figures</button>
            <button
              type="button"
              className={`${btn} flex-1`}
              onClick={() => { flow.edit(); setFigures(initialFigures()); setFigureError(null); setMode('view'); }}
            >
              Discard
            </button>
          </div>
        </form>
      )}

      {mode === 'edit' && (
        <form onSubmit={onSave} className="space-y-2">
          <label htmlFor="correct-text" className="text-sm font-semibold">Correct what you ate</label>
          <input
            id="correct-text"
            type="text"
            value={text}
            onChange={(e) => setText(e.target.value)}
            autoComplete="off"
            className="min-h-14 w-full rounded-xl border border-slate-500 px-3 text-lg"
          />
          {correctedNames(entry.correctedKeys).length > 0 && (
            <p data-testid="edit-loses-figures" role="alert" className="text-sm font-semibold">
              {`Changing the words here reads the food again from scratch, so the ${listNames(correctedNames(entry.correctedKeys))} you corrected by hand will go back to the database figures. Correct the figures instead if that is what you meant.`}
            </p>
          )}
          <p className="text-sm text-slate-700 dark:text-slate-300">
            The corrected entry is checked again before it replaces this one. The original is kept in your history.
          </p>
          {flow.stage === 'resolving' && <p className="text-sm text-slate-600 dark:text-slate-400">{flow.asking ? 'DeepSeek is working out what is in it…' : 'Checking…'}</p>}
          {flow.error && !gateOpen && <p role="alert" className="text-sm text-slate-900 dark:text-slate-100">{flow.error}</p>}
          {flow.stage === 'needsHelp' && (
            <p className="text-sm">
              {flow.unresolved.length > 0
                ? `I don’t know ${flow.unresolved.map((u) => `“${u.foodQuery}”`).join(', ')} yet. Nothing has been changed.`
                : 'I couldn’t find a food in that. Nothing has been changed.'}
              {flow.aiFailure !== null && ` ${noEstimateText(flow.aiFailure)}`}
            </p>
          )}
          <div className="flex gap-2">
            <button type="submit" className={`${btn} flex-1 bg-yolk-400 text-ink`}>Save correction</button>
            <button
              type="button"
              className={`${btn} flex-1`}
              onClick={() => { flow.edit(); setText(entry.rawText); setMode('view'); }}
            >
              Discard
            </button>
          </div>
        </form>
      )}

      {mode === 'confirmDelete' && (
        <div role="group" aria-label="Confirm delete" className="space-y-2 card">
          <p className="text-base">{removalText(entry, isToday)}</p>
          <p className="text-sm text-slate-700 dark:text-slate-300">
            It stays in your history marked as deleted, but no longer counts toward any total or weekly count.
          </p>
          <div className="flex gap-2">
            <button type="button" className={`${btn} flex-1 bg-yolk-400 text-ink`} onClick={() => void confirmDelete()}>Yes, delete it</button>
            <button type="button" className={`${btn} flex-1`} onClick={() => setMode('view')}>Keep it</button>
          </div>
        </div>
      )}

      {gateOpen && <WarningGate flow={flow} />}
    </section>
  );
}
