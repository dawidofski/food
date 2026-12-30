import type { ReactNode } from 'react';
import { isKnownValue } from '@/domain/nutrients';
import type { DayTotals, MealGroup } from '@/domain/totals';
import type { NutrientKey } from '@/types/nutrients';
import { NUTRIENT_LABEL } from './CoverageNote';
import { MEAL_COLOR } from '@/ui/mealColor';
import { fmtAmount } from './NutrientBar';

const GROUP_LABEL: Record<MealGroup, string> = {
  breakfast: 'Breakfast',
  lunch: 'Lunch',
  dinner: 'Dinner',
  snack: 'Snacks',
  earlier: 'Earlier',
};

/** The figures a slot heading carries beneath its energy: what this meal contributed, so a thin breakfast is visible. */
const SUB_FIGURES: NutrientKey[] = ['proteinG', 'satFatG'];

/**
 * One figure for a slot, named, or nothing at all.
 *
 * A key no entry in the slot knew has no figure — never `0`, which would read as "this meal had none". A total
 * that is only partly known is a floor and says "at least", the same reading `NutrientBar` gives it, because some
 * of the slot's entries carried no value for it. A floor under half a unit says so in words instead: `fmtAmount`
 * would print it as "at least 0 g", which reads as none at all. `CoverageNote` makes the same exception, for the
 * same reason.
 *
 * The figure is always named. "12 g, 4 g" tells nobody which is protein and which is saturated fat, and when
 * only one of the two is known a bare figure says nothing at all.
 */
function figure(totals: DayTotals, key: NutrientKey, named = true): string | undefined {
  const v = totals.nutrients[key];
  if (!isKnownValue(v) || totals.coverage[key] === 'unknown') return undefined;
  const complete = totals.coverage[key] === 'known' && totals.energyCoveredShare[key] >= 0.999;
  const { name, unit } = NUTRIENT_LABEL[key];
  // The slot's energy stands alone under its own heading, so it is not named; the rest share a line and are.
  const of = named ? ` ${name.toLowerCase()}` : '';
  const amount = fmtAmount(v);
  if (complete) return `${amount} ${unit}${of}`;
  if (v > 0 && amount.startsWith('0')) return `under 1 ${unit}${named ? ` of${of}` : ''} counted so far`;
  return `at least ${amount} ${unit}${of}`;
}

/**
 * A meal slot: what it contributed, then what was logged in it.
 *
 * The heading's figures are this slot's own, so the person can see which meal is thin on protein and which carries
 * the saturated fat. The app states the figures and does not grade them: a verdict would need cutoffs nobody
 * published, and inventing authority is what this project refuses to do.
 *
 * An empty slot shows a dash. `earlier` holds entries logged before slots existed, or a value this build does not
 * recognise; its caller renders it only when it has something in it.
 */
export default function MealSection({
  group,
  totals,
  onAdd,
  onCopy,
  copying = false,
  children,
}: {
  group: MealGroup;
  totals: DayTotals;
  /** Adds food to this meal on this day. Absent, and no button is drawn. */
  onAdd?: () => void;
  /** Opens or closes the panel that copies this meal. Drawn only when there is something in it. */
  onCopy?: () => void;
  /** That panel is open. */
  copying?: boolean;
  /** The slot's entry rows. */
  children: ReactNode;
}) {
  const energy = figure(totals, 'energyKcal', false);
  const subs = SUB_FIGURES.map((k) => figure(totals, k)).filter((s): s is string => s !== undefined);
  const empty = totals.entryCount === 0;

  return (
    <section aria-labelledby={`meal-${group}`} data-testid={`meal-${group}`} className="py-2">
      <div className="flex items-center gap-3">
        <span aria-hidden="true" className="h-8 w-1.5 shrink-0 rounded-full" style={{ background: MEAL_COLOR[group], opacity: empty ? 0.35 : 1 }} />
        <div className="min-w-0 flex-1">
          <h2 id={`meal-${group}`} className="font-semibold leading-tight">{GROUP_LABEL[group]}</h2>
          {!empty && subs.length > 0 && <p className="text-xs text-slate-600 dark:text-slate-400">{subs.join(', ')}</p>}
        </div>
        <span className={`shrink-0 text-sm tabular-nums ${empty ? 'text-slate-600 dark:text-slate-400' : 'font-semibold'}`}>{empty ? '—' : (energy ?? '')}</span>
        {onCopy && !empty && (
          <button type="button" onClick={onCopy} aria-expanded={copying} aria-label={`Copy ${GROUP_LABEL[group].toLowerCase()} to another day`} className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-slate-600 dark:text-slate-400">
            <svg aria-hidden="true" viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <rect x="9" y="9" width="11" height="11" rx="2.5" />
              <path d="M15 9V6.5A2.5 2.5 0 0 0 12.5 4h-6A2.5 2.5 0 0 0 4 6.5v6A2.5 2.5 0 0 0 6.5 15H9" />
            </svg>
          </button>
        )}
        {onAdd && (
          <button type="button" onClick={onAdd} aria-label={`Add to ${GROUP_LABEL[group].toLowerCase()}`} className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-slate-100 text-xl leading-none dark:bg-slate-800">
            +
          </button>
        )}
      </div>
      {children}
    </section>
  );
}
