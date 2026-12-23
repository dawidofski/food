import { useState } from 'react';
import { againstLimit, countsTowards, FOLIC_ACID_FACTOR, isOverLimit, type IntakeGuide } from '@/domain/intake';
import type { IntakeKey } from '@/types/supplement';
import SwapList from '@/ui/components/SwapList';
import { fmtAmount } from '@/ui/components/NutrientBar';
import { intakeLabel, intakeName } from '@/ui/intakeText';

const KIND = {
  PRI: 'EFSA’s reference intake for adults, which goes by age and sex and not by weight',
  AI: 'EFSA’s adequate intake for adults, its best estimate where the evidence is thinner',
  claim: 'the daily amount behind the EU’s approved claims for creatine; nobody needs it to stay healthy',
};

/** These three go up with the energy a person needs. */
const ENERGY: IntakeKey[] = ['thiaminMg', 'niacinMg', 'alaG'];

/** The key to the two colours. One is enough above a list of rows. */
export function IntakeLegend() {
  return (
    <p className="flex gap-4 text-xs text-slate-600 dark:text-slate-400">
      <span className="flex items-center gap-1"><span aria-hidden="true" className="h-2 w-4 rounded-full bg-sky-700 dark:bg-sky-500" />From food</span>
      <span className="flex items-center gap-1"><span aria-hidden="true" className="h-2 w-4 rounded-full bg-orange-700 dark:bg-orange-600" />From supplements</span>
    </p>
  );
}

/**
 * One nutrient: how much came from food and how much from supplements, against the reference and the safe limit. A tap says
 * where the figures come from and which foods bring it. Food nobody knew is said to be unknown, never drawn as nothing.
 */
export default function IntakeRow({ nutrient, food, atLeast, supplement, forLimit = supplement, guide, allergens, averaged = false, instead = false, startOpen = false }: {
  nutrient: IntakeKey;
  /** Absent means the food's share is not known. */
  food: number | undefined;
  /** Some foods had no figure for it, so `food` is the least it can be. */
  atLeast: boolean;
  supplement: number;
  /** The supplement's share per day when it is not taken daily. Limits are about daily intake. */
  forLimit?: number;
  guide: IntakeGuide;
  allergens: readonly string[];
  /** True when the figures are an average day rather than one day. */
  averaged?: boolean;
  /** On a supplement's own page: foods to swap it for, even when food already brings enough. */
  instead?: boolean;
  startOpen?: boolean;
}) {
  const [open, setOpen] = useState(startOpen);
  const { unit } = intakeLabel(nutrient);
  const ref = guide.reference[nutrient];
  const limit = guide.limit[nutrient];
  const fromPill = countsTowards(nutrient, supplement);
  const total = (food ?? 0) + fromPill;
  const over = isOverLimit(limit, food, forLimit) || (nutrient === 'caffeineMg' && limit !== undefined && total > limit.amount);
  const goal = ref?.amount ?? limit?.amount;
  const scale = Math.max(goal ?? 0, total) || 1;
  const reached = ref !== undefined && total >= ref.amount;
  const share = (n: number): string => `${(n / scale) * 100}%`;
  const parts = [
    food === undefined ? (supplement > 0 ? 'food not known' : 'not known') : `${atLeast ? 'at least ' : ''}${fmtAmount(food)}${supplement > 0 ? ' food' : ''}`,
    ...(supplement > 0 ? [`${fmtAmount(fromPill)} supplements`] : []),
  ].join(' + ');
  const headline = supplement > 0 ? `${food === undefined || atLeast ? 'at least ' : ''}${fmtAmount(total)}` : parts;
  const missing = ref !== undefined && food !== undefined ? ref.amount - food : ref?.amount;

  return (
    <details data-testid={`intake-${nutrient}`} open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary className="min-h-11 cursor-pointer list-none py-1.5">
        <span className="flex items-baseline justify-between gap-2 text-sm">
          <span className="font-medium">{intakeName(nutrient)}{reached && !over && <span className="ml-1 text-emerald-800 dark:text-emerald-300">✓<span className="sr-only"> reached</span></span>}</span>
          <span className="text-right tabular-nums">{`${headline}${ref ? ` of ${fmtAmount(ref.amount)}` : ''} ${unit}`}</span>
        </span>
        <span aria-hidden="true" className="relative mt-1 flex h-2 gap-0.5 overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
          {food !== undefined && food > 0 && <span className="h-2 rounded-full bg-sky-700 dark:bg-sky-500" style={{ width: share(food) }} />}
          {fromPill > 0 && <span className="h-2 rounded-full bg-orange-700 dark:bg-orange-600" style={{ width: share(fromPill) }} />}
          {ref && total > ref.amount * 1.02 && <span className="absolute inset-y-0 w-0.5 bg-slate-900 dark:bg-slate-100" style={{ left: share(ref.amount) }} />}
        </span>
        {supplement > 0 && <span className="mt-1 block text-xs text-slate-600 dark:text-slate-400">{parts}</span>}
        {over && limit && (
          <span data-testid={`over-${nutrient}`} className="mt-1 block text-sm font-semibold text-amber-800 dark:text-amber-300">
            {`⚠ Above the safe limit of ${fmtAmount(limit.amount)} ${unit} a day${limit.scope === 'supplement' ? ' from supplements' : ''}`}
          </span>
        )}
      </summary>
      {open && (
        <div className="space-y-2 pb-3">
          <p className="text-xs text-slate-700 dark:text-slate-300">
            {ref ? `${fmtAmount(ref.amount)} ${unit} is ${ENERGY.includes(nutrient) ? 'EFSA’s reference for adults, worked out from how much energy you need' : KIND[ref.kind]}. ` : nutrient === 'caffeineMg' ? '' : 'EFSA sets no amount to reach. '}
            {limit
              ? `EFSA’s safe limit is ${fmtAmount(limit.amount)} ${unit} a day${limit.scope === 'supplement' ? ' from supplements' : ' in all'}${supplement > 0 ? `; ${averaged ? 'your usual day is' : 'this is'} ${food === undefined && limit.scope === 'total' ? 'at least ' : ''}${fmtAmount(againstLimit(limit, food, forLimit))}` : ''}.`
              : 'EFSA has set no upper limit for it.'}
            {nutrient === 'folateUg' && supplement > 0 && ` Folic acid from a supplement counts ${FOLIC_ACID_FACTOR} times.`}
            {nutrient === 'niacinMg' && ' The body also makes it from protein, which the food data leaves out, so food brings more than this shows.'}
            {nutrient === 'zincMg' && ' You need less or more of it depending on how much wholegrain and pulses you eat; this is EFSA’s figure for a middling amount.'}
            {nutrient === 'ironMg' && ref?.amount === 16 && ' It is the figure for women who still have periods; after that it is 11.'}
            {nutrient === 'niacinMg' && supplement > 0 && ' That limit is for nicotinamide, the usual form. For nicotinic acid it is only 10 mg, so check the label.'}
            {nutrient === 'vitaminAUg' && supplement > 0 && ' The limit is about vitamin A itself; beta-carotene does not count towards it.'}
            {nutrient === 'vitaminDUg' && ' The food data is American, where milk has vitamin D added; Spanish milk usually has none, so food may bring less than this. Your skin also makes it in the sun.'}
          </p>
          {missing !== undefined && missing > 0
            ? <SwapList nutrient={nutrient} need={missing} allergens={allergens} />
            : (
              <>
                {ref !== undefined && food !== undefined && <p className="text-sm">{`Food alone already brings enough${averaged ? '' : ' today'}.`}</p>}
                {instead && fromPill > 0 && <SwapList nutrient={nutrient} need={Math.min(fromPill, ref?.amount ?? fromPill)} allergens={allergens} />}
              </>
            )}
        </div>
      )}
    </details>
  );
}
