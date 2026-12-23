import { useState, type ReactNode, type SyntheticEvent } from 'react';
import { lsKey } from '@/data/db';
import { energySourceSentence } from '@/domain/energySource';
import { isKnownValue } from '@/domain/nutrients';
import { directionOf } from '@/domain/targetDirection';
import type { DayTotals, MealGroup } from '@/domain/totals';
import { NUTRIENT_LABEL } from './CoverageNote';
import type { NutrientKey } from '@/types/nutrients';
import type { Profile, Targets } from '@/types/profile';
import DayDial from './DayDial';
import NutrientBar, { fmtAmount } from './NutrientBar';

/** A second tick is drawn only when it sits clearly apart from the main one: at least 5% of the main figure below it. A typed override can land a gram away. */
const clearOf = (second: number, main: number): boolean => main - second >= main * 0.05;

type SecondMark = { value: number; label: string };

/**
 * `second` is a lower figure drawn on the same bar. Protein's is EFSA's floor beneath the target; added sugars' is WHO's
 * stricter conditional figure beneath the limit. It is left out when it would sit on the main mark.
 */
const TODAY_BARS: { key: NutrientKey; target: (t: Targets) => number; second?: (t: Targets) => SecondMark | undefined }[] = [
  { key: 'energyKcal', target: (t) => t.energyKcal },
  {
    key: 'proteinG',
    target: (t) => t.proteinG,
    second: (t) => (clearOf(t.proteinFloorG, t.proteinG) ? { value: t.proteinFloorG, label: 'EFSA reference intake for adults, 0.83 g per kg' } : undefined),
  },
  { key: 'fibreG', target: (t) => t.fibreG },
  { key: 'sodiumMg', target: (t) => t.sodiumMg },
  { key: 'satFatG', target: (t) => t.satFatG },
  {
    key: 'addedSugarsG',
    target: (t) => t.addedSugarsG,
    second: (t) => (clearOf(t.addedSugarsIdealG, t.addedSugarsG) ? { value: t.addedSugarsIdealG, label: "WHO's stricter, conditional advice, 5% of energy" } : undefined),
  },
];

/**
 * The footnote that says which of the figures behind the bars are this app's own working figures.
 *
 * It keys on what PRODUCED those figures — `basis.energy` and `basis.expenditure`, the same pair `energySource.ts` reads —
 * and not on whether the profile is generic. Each item is credited only where it reached a figure on this screen, so the
 * credit is never orphaned:
 *
 * - the activity factor, where the formula produced the expenditure figure AND the person did not type an energy target.
 *   A reported burn replaced the factor outright. A typed figure replaced its product: since amendment A3 the five
 *   share-derived limits are shares of the typed figure, so nothing left on this screen came through the factor.
 * - the goal offset, only where one can reach the energy target: never on the generic basis, and never under a typed
 *   energy figure, which `computeTargets` overlays while deleting `goalCapped`, so the goal moves the target by nothing.
 * - the fibre rule, always: it applies to whichever energy target is in force.
 */
export function ownTargetsNote(basis: Targets['basis'], isGeneric: boolean): string {
  const typed = basis.energy === 'custom';
  const usesFactor = !typed && basis.expenditure === 'formula';
  const usesGoal = !typed && !isGeneric;
  const own = [...(usesFactor ? ['the activity factor'] : []), ...(usesGoal ? ['the goal offset'] : []), 'the fibre rule'];
  const credit =
    own.length === 1
      ? `${own[0]!} is this app’s own working figure`
      : `${own.slice(0, -1).join(', ')} and ${own[own.length - 1]!} are this app’s own working figures`;
  const lead = usesGoal ? 'Any goal offset is added to the energy target; the' : 'The';
  return `${lead} fibre target is 14 g per 1,000 kcal, at least 30 g. ${credit[0]!.toUpperCase()}${credit.slice(1)}, not a published recommendation.`;
}

/** The summary the person taps to read where the figures came from. Exported so a test pins the exact words. */
export const PROVENANCE_SUMMARY = 'Where these figures come from';

const OPEN_KEY = 'dayFigures.open';
const BARS_KEY = 'dayFigures.bars';

/** A fold that remembers whether it was left open. Storage may be blocked; the fold then works for this visit only. */
function useFold(key: string): [boolean, (e: SyntheticEvent) => void] {
  const [open, setOpen] = useState<boolean>(() => {
    try {
      return localStorage.getItem(lsKey(key)) === '1';
    } catch {
      return false;
    }
  });
  // The summary drives it rather than the element's own `toggle` event: `toggle` is not dispatched everywhere a
  // <details> can be opened, and a preference that silently fails to save is worse than none. `preventDefault`
  // stops the native toggle so `open` has exactly one source of truth.
  const toggle = (e: SyntheticEvent) => {
    e.preventDefault();
    const next = !open;
    setOpen(next);
    try {
      localStorage.setItem(lsKey(key), next ? '1' : '0');
    } catch {
      // Storage is unavailable; the disclosure still works for this visit.
    }
  };
  return [open, toggle];
}

/** What can still be eaten today: the energy on the dial, the protein on a bar under it. */
function Headline({ totals, targets, byMeal }: { totals: DayTotals; targets: Targets; byMeal: Record<MealGroup, DayTotals> }) {
  const energy = reading('energyKcal', totals, targets.energyKcal);
  const protein = reading('proteinG', totals, targets.proteinG);
  return (
    <>
      <div data-testid="headline-energyKcal" className="relative mx-auto max-w-[19rem]">
        <DayDial byMeal={byMeal} target={targets.energyKcal} />
        <div className="absolute inset-x-0 top-[36%] text-center">
          <p className={`figure leading-none ${energy.main.length > 6 ? 'text-3xl' : 'text-[2.6rem]'}`}>{energy.main}</p>
          <p className="mx-auto mt-1 max-w-[9rem] text-sm leading-tight">{energy.word}</p>
        </div>
        <p className="absolute inset-x-0 bottom-0 text-center text-xs text-slate-600 dark:text-slate-400">{energy.of}</p>
      </div>
      <div data-testid="headline-proteinG">
        <p className="flex items-baseline justify-between gap-2">
          <span className="text-sm"><span className="figure text-xl">{protein.main}</span>{` ${protein.word}`}</span>
          <span className="shrink-0 text-xs text-slate-600 dark:text-slate-400">{protein.of}</span>
        </p>
        <div aria-hidden="true" className="mt-1.5 h-2.5 overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
          <div className={`h-full rounded-full ${protein.reached ? 'bg-emerald-700 dark:bg-emerald-500' : 'bg-sky-700 dark:bg-sky-500'}`} style={{ width: `${protein.pct}%` }} />
        </div>
      </div>
    </>
  );
}

/**
 * One headline figure in words. "Left" is only said when the day's total is complete: with a food whose figure is
 * unknown, what is left is less than the sum says, by an amount nobody knows, so what has been counted is shown instead.
 */
function reading(k: 'energyKcal' | 'proteinG', totals: DayTotals, target: number) {
  const { unit } = NUTRIENT_LABEL[k];
  const energy = k === 'energyKcal';
  const v = totals.entryCount === 0 ? 0 : totals.nutrients[k];
  const known = isKnownValue(v) && (totals.entryCount === 0 || totals.coverage[k] !== 'unknown');
  const complete = totals.entryCount === 0 || (known && totals.coverage[k] === 'known' && totals.energyCoveredShare[k] >= 0.999);
  const left = target - (known ? v : 0);
  const main = !known ? 'Not known' : !complete ? `${fmtAmount(v)}+` : left >= 0 ? fmtAmount(left) : energy ? fmtAmount(-left) : fmtAmount(v);
  const word = !known
    ? energy ? 'kcal eaten' : 'protein'
    : !complete
      ? energy ? 'kcal counted, more not known' : `${unit} protein counted, more not known`
      : left >= 0
        ? energy ? 'kcal left' : `${unit} protein to go`
        : energy ? 'kcal over' : `${unit} protein, target reached`;
  return {
    main, word,
    of: `${known ? fmtAmount(v) : '?'} of ${fmtAmount(target)} ${unit}`,
    reached: known && v >= target,
    pct: known && target > 0 ? Math.min(100, (v / target) * 100) : 0,
  };
}

/** The limits already passed, by name, so folding the bars away never hides one. */
function overLimits(totals: DayTotals, targets: Targets): string[] {
  return TODAY_BARS.filter(({ key, target }) => {
    const v = totals.nutrients[key];
    return directionOf(key) === 'ceiling' && isKnownValue(v) && totals.coverage[key] !== 'unknown' && v > target(targets);
  }).map(({ key }) => NUTRIENT_LABEL[key].name.toLowerCase());
}

/**
 * A day's figures against their targets, with every sentence saying where those targets came from behind one
 * disclosure.
 *
 * It is one component, rendered by both the diary and the missing screen, because two screens must never keep
 * separate accounts of where a figure came from — a previous plan's whole-branch review found exactly that, and
 * fixing it one screen at a time produced a screen that was correct alone and wrong beside its neighbour.
 *
 * The provenance text is collapsed by default and loses nothing: the full account is inside, from the one shared
 * wording source, never a copy of it.
 */
export default function DayFigures({
  totals,
  targets,
  activityLevel,
  reportedDays,
  emptyText,
  byMeal,
  score,
}: {
  totals: DayTotals;
  targets: Targets;
  activityLevel?: Profile['activityLevel'];
  /** How many of the window's days carried a reported burn figure. Absent when none did. */
  reportedDays?: number;
  /** Shown in place of the bars when nothing is logged. */
  emptyText: string;
  /** The same day by meal. Given, what is left of the energy and protein comes first and the bars fold away under it. */
  byMeal?: Record<MealGroup, DayTotals>;
  /** The day's score, one line under the protein. */
  score?: ReactNode;
}) {
  // Per-viewer convenience only: these never decide whether the sentences or the bars exist, only whether they start open.
  const [open, toggle] = useFold(OPEN_KEY);
  const [barsOpen, toggleBars] = useFold(BARS_KEY);
  const over = overLimits(totals, targets);
  const bars = TODAY_BARS.map(({ key, target, second }) => {
    const secondMark = second?.(targets);
    return (
      <NutrientBar
        key={key}
        nutrient={key}
        value={totals.nutrients[key]}
        coverage={totals.coverage[key]}
        energyCoveredShare={totals.energyCoveredShare[key]}
        target={target(targets)}
        {...(secondMark ? { secondMark } : {})}
      />
    );
  });

  const provenance = (
    <details data-testid="figures-provenance" open={open}>
      <summary onClick={toggle} className="min-h-11 cursor-pointer py-3 text-sm text-slate-600 dark:text-slate-400">{PROVENANCE_SUMMARY}</summary>
      <div className="space-y-2 pb-1">
        {targets.isGeneric && <p className="text-xs text-slate-600 dark:text-slate-400">Targets use general adult guidelines until your profile is set up.</p>}
        <p data-testid="energy-source" className="text-xs text-slate-600 dark:text-slate-400">
          {energySourceSentence(targets.basis, activityLevel, reportedDays, targets.isGeneric)}
        </p>
        <p data-testid="own-targets-note" className="text-xs text-slate-600 dark:text-slate-400">
          {ownTargetsNote(targets.basis, targets.isGeneric)} WHO advises at least 25 g
          of fibre a day. Protein comes from two sources: EFSA&rsquo;s reference intake of 0.83 g
          per kg of body weight, and for people who exercise, the International Society of Sports Nutrition&rsquo;s range of 1.4 to 2.0 g
          per kg, within which this app uses the middle, 1.7 g, and the top, 2.0 g, when your goal is to lose weight. The sodium, saturated fat and added sugar limits are WHO&rsquo;s. You can change any
          target in Settings.
        </p>
      </div>
    </details>
  );
  if (!byMeal) return <div className="space-y-3">{totals.entryCount === 0 ? <p className="text-base">{emptyText}</p> : bars}{provenance}</div>;

  return (
    <section aria-label="The day so far" className="space-y-3 card">
      <Headline totals={totals} targets={targets} byMeal={byMeal} />
      {totals.entryCount === 0 ? (
        <>
          <p className="text-sm">{emptyText}</p>
          {provenance}
        </>
      ) : (
        <>
          {over.length > 0 && (
            <p data-testid="over-limits" className="rounded-xl bg-amber-100 dark:bg-amber-950 px-3 py-2 text-sm text-amber-950 dark:text-amber-200">
              {`Over the day’s limit: ${over.join(', ')}.`}
            </p>
          )}
          {score}
          <details data-testid="all-bars" open={barsOpen}>
            <summary onClick={toggleBars} className="min-h-11 cursor-pointer py-3 text-sm">Fibre, salt, fat and sugar</summary>
            <div className="space-y-4 pb-1">{bars}</div>
          </details>
          {provenance}
        </>
      )}
    </section>
  );
}
