import { useState } from 'react';
import { lsKey } from '@/data/db';
import { isKnownValue } from '@/domain/nutrients';
import { hasFoodData } from '@/domain/foodSources';
import { INTAKE_ORDER } from '@/domain/intake';
import type { DayTotals } from '@/domain/totals';
import type { NutrientKey } from '@/types/nutrients';
import type { Targets } from '@/types/profile';
import type { IntakeKey } from '@/types/supplement';
import IntakeRow, { IntakeLegend } from '@/ui/components/IntakeRow';
import NutrientBar from '@/ui/components/NutrientBar';
import { intakeLabel } from '@/ui/intakeText';
import type { DayIntakeState } from '@/ui/useDayIntake';

/** A second tick is drawn only when it sits clearly apart from the main one: at least 5% of the main figure below it. A typed override can land a gram away. */
const clearOf = (second: number, main: number): boolean => main - second >= main * 0.05;

type SecondMark = { value: number; label: string };

/**
 * `second` is a lower figure drawn on the same bar. Protein's is EFSA's floor beneath the target; added sugars' is WHO's
 * stricter conditional figure beneath the limit. It is left out when it would sit on the main mark. Sugars as a whole
 * have no published figure to hold them against, so there is only the amount.
 */
export const MACRO_BARS: { key: NutrientKey; target?: (t: Targets) => number; second?: (t: Targets) => SecondMark | undefined }[] = [
  { key: 'energyKcal', target: (t) => t.energyKcal },
  {
    key: 'proteinG',
    target: (t) => t.proteinG,
    second: (t) => (clearOf(t.proteinFloorG, t.proteinG) ? { value: t.proteinFloorG, label: 'EFSA reference intake for adults, 0.83 g per kg' } : undefined),
  },
  { key: 'carbG', target: (t) => t.carbG },
  { key: 'fatG', target: (t) => t.fatG },
  { key: 'satFatG', target: (t) => t.satFatG },
  { key: 'fibreG', target: (t) => t.fibreG },
  { key: 'sugarsG' },
  {
    key: 'addedSugarsG',
    target: (t) => t.addedSugarsG,
    second: (t) => (clearOf(t.addedSugarsIdealG, t.addedSugarsG) ? { value: t.addedSugarsIdealG, label: "WHO's stricter, conditional advice, 5% of energy" } : undefined),
  },
  { key: 'sodiumMg', target: (t) => t.sodiumMg },
  { key: 'transFatG', target: (t) => t.transFatG },
];

/** The bars for every macro. Trans fat is in none of the bundled food data, so it only appears when a food of one's own gave it. */
export function MacroBars({ totals, targets }: { totals: DayTotals; targets: Targets }) {
  const empty = totals.entryCount === 0;
  return (
    <>
      {MACRO_BARS.filter(({ key }) => key !== 'transFatG' || isKnownValue(totals.nutrients.transFatG)).map(({ key, target, second }) => {
        const mark = second?.(targets);
        return (
          <NutrientBar
            key={key}
            nutrient={key}
            value={empty ? 0 : totals.nutrients[key]}
            coverage={empty ? 'known' : totals.coverage[key]}
            energyCoveredShare={empty ? 1 : totals.energyCoveredShare[key]}
            {...(target ? { target: target(targets) } : {})}
            {...(mark ? { secondMark: mark } : {})}
          />
        );
      })}
    </>
  );
}

const isVitamin = (k: IntakeKey): boolean => /^(vitamin|thiamin|riboflavin|niacin|pantothenic|biotin|folate)/.test(k);
const OTHER: IntakeKey[] = ['cholineMg', 'epaDhaMg', 'alaG', 'creatineG', 'caffeineMg'];
const GROUPS: { name: string; keys: IntakeKey[] }[] = [
  { name: 'Vitamins', keys: INTAKE_ORDER.filter(isVitamin) },
  { name: 'Minerals', keys: INTAKE_ORDER.filter((k) => !isVitamin(k) && !OTHER.includes(k)) },
  { name: 'Omega-3, choline and the rest', keys: OTHER },
];

const OPEN = lsKey('allNutrients.open');
const wasOpen = (): boolean => { try { return localStorage.getItem(OPEN) === '1'; } catch { return false; } };

/** Every macro, vitamin and mineral of the day against its target, folded away until it is wanted and then remembered. */
export default function AllNutrients({ totals, targets, intake, allergens }: { totals: DayTotals; targets: Targets; intake: DayIntakeState | undefined; allergens: readonly string[] }) {
  const [open, setOpen] = useState(wasOpen);
  const flip = () => {
    setOpen(!open);
    try { localStorage.setItem(OPEN, open ? '0' : '1'); } catch { /* it still opens for this visit */ }
  };
  const shown = (k: IntakeKey): boolean => hasFoodData(k) || (intake?.taken[k] ?? 0) > 0;
  const missing = INTAKE_ORDER.filter((k) => !shown(k) && k !== 'creatineG').map((k) => intakeLabel(k).name);
  return (
    <details data-testid="all-nutrients" open={open}>
      <summary onClick={(e) => { e.preventDefault(); flip(); }} className="min-h-11 cursor-pointer py-3 text-sm">
        <span className="flex justify-between gap-2">All macros, vitamins and minerals{intake && <span className="shrink-0 text-slate-600 dark:text-slate-400">{`${intake.reached} of ${intake.toReach}`}<span className="sr-only"> vitamins and minerals reached</span></span>}</span>
      </summary>
      {open && (
        <div className="space-y-5 pb-2">
          <section aria-labelledby="macros-h" data-testid="all-bars" className="space-y-4">
            <h3 id="macros-h" className="text-sm font-semibold">Macros</h3>
            <MacroBars totals={totals} targets={targets} />
          </section>
          {intake && (
            <div data-testid="day-vitamins" className="space-y-4">
              <IntakeLegend />
              {GROUPS.map((g) => (
                <section key={g.name} aria-label={g.name}>
                  <h3 className="pb-1 text-sm font-semibold">{g.name}</h3>
                  <div className="divide-y divide-slate-200 dark:divide-slate-800">
                    {g.keys.filter(shown).map((k) => (
                      <IntakeRow key={k} nutrient={k} food={intake.eaten(k)} atLeast={intake.atLeast(k)} supplement={intake.taken[k] ?? 0} forLimit={intake.perDay[k] ?? 0} guide={intake.guide} allergens={allergens} />
                    ))}
                  </div>
                </section>
              ))}
              {missing.length > 0 && <p data-testid="no-food-data" className="text-xs text-slate-600 dark:text-slate-400">{`The food data has no figures for ${missing.slice(0, -1).join(', ')}${missing.length > 1 ? ' and ' : ''}${missing[missing.length - 1]}. They appear here when a supplement you take has them.`}</p>}
            </div>
          )}
        </div>
      )}
    </details>
  );
}
