import { isKnownValue } from '@/domain/nutrients';
import type { DayTotals } from '@/domain/totals';
import { NUTRIENT_LABEL } from './components/CoverageNote';
import { fmtAmount } from './components/NutrientBar';

/**
 * One headline figure in words. "Left" is only said when the day's total is complete: with a food whose figure is
 * unknown, what is left is less than the sum says, by an amount nobody knows, so what has been counted is shown instead.
 */
export function reading(k: 'energyKcal' | 'proteinG', totals: DayTotals, target: number) {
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
