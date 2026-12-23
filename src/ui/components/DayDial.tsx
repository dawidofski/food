import { isKnownValue } from '@/domain/nutrients';
import { MEAL_GROUPS, type DayTotals, type MealGroup } from '@/domain/totals';
import { MEAL_COLOR } from '@/ui/mealColor';

const CX = 130;
const CY = 126;
const R = 104;
/** The dial leaves a third of the circle open at the foot, as a kitchen scale's does. */
const FROM = 150;
const SWEEP = 240;
const at = (deg: number, r: number): string => {
  const a = (deg * Math.PI) / 180;
  return `${(CX + r * Math.cos(a)).toFixed(2)} ${(CY + r * Math.sin(a)).toFixed(2)}`;
};
const ARC = `M ${at(FROM, R)} A ${R} ${R} 0 1 1 ${at(FROM + SWEEP, R)}`;
const TICKS = Array.from({ length: 41 }, (_, i) => i);

/**
 * The day's energy as a kitchen scale reads it: each meal is laid on in its own colour, and a full dial is the day's
 * goal. Past the goal the whole dial is what was eaten and a mark shows where the goal was. Hidden from a screen
 * reader, because every figure on it is written out beside it.
 */
export default function DayDial({ byMeal, target }: { byMeal: Record<MealGroup, DayTotals>; target: number }) {
  const parts = MEAL_GROUPS.map((g) => ({ g, kcal: isKnownValue(byMeal[g].nutrients.energyKcal) ? byMeal[g].nutrients.energyKcal! : 0 }));
  const eaten = parts.reduce((n, p) => n + p.kcal, 0);
  const full = Math.max(target, eaten) || 1;
  let run = 0;
  const drawn = parts.map((p) => {
    const start = run;
    run += (p.kcal / full) * 100;
    return { ...p, start, length: (p.kcal / full) * 100 };
  });
  return (
    <svg aria-hidden="true" viewBox="0 0 260 196" className="block w-full">
      {TICKS.map((i) => {
        const deg = FROM + (i / 40) * SWEEP;
        const long = i % 10 === 0;
        return <path key={i} d={`M ${at(deg, R - 17)} L ${at(deg, R - (long ? 27 : 22))}`} className={long ? 'stroke-slate-500' : 'stroke-slate-300 dark:stroke-slate-700'} strokeWidth={long ? 2.5 : 1.5} />;
      })}
      <path d={ARC} pathLength={100} fill="none" strokeWidth={20} className="stroke-slate-200 dark:stroke-slate-800" />
      {drawn.map((p) => (
        <path
          key={p.g}
          d={ARC}
          pathLength={100}
          fill="none"
          strokeWidth={20}
          stroke={MEAL_COLOR[p.g]}
          strokeDasharray={`${Math.max(0, p.length - (p.length > 1.5 ? 0.5 : 0))} 200`}
          strokeDashoffset={-p.start}
          className="transition-[stroke-dasharray,stroke-dashoffset] duration-500 ease-out motion-reduce:transition-none"
        />
      ))}
      {eaten > target && target > 0 && <path d={`M ${at(FROM + (target / full) * SWEEP, R - 13)} L ${at(FROM + (target / full) * SWEEP, R + 13)}`} strokeWidth={3} className="stroke-slate-900 dark:stroke-slate-100" />}
    </svg>
  );
}
