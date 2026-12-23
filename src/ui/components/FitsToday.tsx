import { useEffect, useMemo, useState } from 'react';
import { loadReportedEnergy } from '@/data/reportedEnergy';
import { mealFromClock } from '@/domain/meals';
import { computeTargets } from '@/domain/targets';
import { fitsToday } from '@/state/suggest';
import type { FlowDeps } from '@/state/useEntryFlow';
import type { DiaryEntry, FoodRef, MealSlot } from '@/types/diary';
import type { Targets } from '@/types/profile';
import { fmtAmount } from '@/ui/components/NutrientBar';

/**
 * What to eat now: things this person has eaten before that suit what is left of today, best first. Folded and always
 * the same height until it is opened, so the buttons under it never move while it is being worked out.
 */
export default function FitsToday({ deps, history, meal, dayKey, onLog }: { deps: FlowDeps; history: DiaryEntry[]; meal: MealSlot; dayKey: string; onLog: (refs: FoodRef[]) => void }) {
  const [mine, setMine] = useState<{ targets: Targets; flagged: string[] } | null>(null);
  useEffect(() => {
    let live = true;
    const now = deps.now();
    Promise.all([deps.store.getProfile(), loadReportedEnergy(now, deps.store.healthDaysBetween)]).then(
      ([p, r]) => { if (live) setMine({ targets: computeTargets(p, now, r?.kcal), flagged: p?.flaggedAllergens ?? [] }); },
      () => undefined,
    );
    return () => { live = false; };
  }, [deps]);
  const fits = useMemo(() => (mine ? fitsToday(history, meal, dayKey, mine.targets, deps.lookup, { clock: mealFromClock(deps.now()), flagged: mine.flagged }) : []), [mine, history, meal, dayKey, deps]);
  return (
    <details className="rounded-xl border border-slate-300 dark:border-slate-700">
      <summary className="min-h-12 cursor-pointer px-3 py-3 text-base">What to eat now</summary>
      {fits.length === 0 ? <p className="px-3 pb-3 text-sm">Nothing you ate in the last weeks fits what is known to be left of today.</p> : (
        <>
          <ul className="divide-y divide-slate-200 border-t border-slate-200 dark:divide-slate-800 dark:border-slate-800">
            {fits.map((f) => (
              <li key={f.key}>
                <button type="button" onClick={() => onLog(f.refs)} className="min-h-14 w-full px-3 py-2 text-left">
                  <span className="block text-base">{f.label}</span>
                  <span className="block text-xs text-slate-600 dark:text-slate-400">{`${fmtAmount(f.kcal)} kcal${f.proteinG !== undefined ? `, ${fmtAmount(f.proteinG)} g protein` : ''}; ${f.why}`}</span>
                </button>
              </li>
            ))}
          </ul>
          <p className="px-3 pb-3 pt-1 text-xs text-slate-600 dark:text-slate-400">From what you ate in the last weeks, best for what is left of today first. One tap logs it, unless there is a warning to read first.</p>
        </>
      )}
    </details>
  );
}
