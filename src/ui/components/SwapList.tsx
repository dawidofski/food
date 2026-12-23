import { useEffect, useState } from 'react';
import { getFood, loadFoods } from '@/data/foodRepository';
import { avoiding, hasFoodData, NAMED_SOURCES, swapsFor, type Swap } from '@/domain/foodSources';
import type { IntakeKey, SupplementOnlyKey } from '@/types/supplement';
import { fmtAmount } from '@/ui/components/NutrientBar';
import { intakeLabel } from '@/ui/intakeText';

const times = (s: Swap): string => (s.times <= 1 ? s.say : `${s.times} × ${s.say}`);

/** Foods that bring `need` of a nutrient, or the richest ones and what each brings when none does it alone. */
export default function SwapList({ nutrient, need, allergens }: { nutrient: IntakeKey; need: number; allergens: readonly string[] }) {
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>(getFood('2706293') ? 'ready' : 'loading');
  useEffect(() => {
    if (state !== 'loading') return;
    let live = true;
    loadFoods().then(() => { if (live) setState('ready'); }, () => { if (live) setState('failed'); });
    return () => { live = false; };
  }, [state]);

  if (!hasFoodData(nutrient)) return <p className="text-sm">{NAMED_SOURCES[nutrient as SupplementOnlyKey]}{allergens.length > 0 && ' This list does not take your allergies into account.'}</p>;
  if (nutrient === 'caffeineMg') return <p className="text-sm">Coffee and tea. It is not a nutrient you need.</p>;
  if (state === 'loading') return <p className="text-sm">Looking up foods…</p>;
  if (state === 'failed') return <p className="text-sm">The food data could not be read, so no foods can be shown.</p>;
  const { unit } = intakeLabel(nutrient);
  const { enough, richest } = swapsFor(nutrient, need, getFood, avoiding(allergens));
  if (richest.length === 0) return <p className="text-sm">No food here has it, or all of them are on your allergy list.</p>;
  const list = enough.length > 0 ? enough : richest;
  return (
    <div data-testid={`swaps-${nutrient}`}>
      <p className="text-sm font-medium">
        {enough.length > 0 ? `Any one of these brings the ${fmtAmount(need)} ${unit}:` : `No single food easily brings ${fmtAmount(need)} ${unit}. The richest are:`}
      </p>
      <ul className="list-disc pl-5 text-sm">
        {list.map((s) => (
          <li key={s.foodId}>
            {enough.length > 0 ? times(s) : s.say}
            <span className="text-slate-600 dark:text-slate-400">{` (${fmtAmount(s.each * (enough.length > 0 ? Math.max(1, s.times) : 1))} ${unit}, ${fmtAmount(s.kcal * (enough.length > 0 ? Math.max(1, s.times) : 1))} kcal)`}</span>
          </li>
        ))}
      </ul>
      {allergens.length > 0 && <p className="text-xs text-slate-600 dark:text-slate-400">Foods marked with your allergens are left out, but the food data does not mark them all. Check the label.</p>}
    </div>
  );
}
