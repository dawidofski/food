import { useState } from 'react';
import { isKnownValue } from '@/domain/nutrients';
import type { RecentAtMeal } from '@/state/suggest';
import type { DiaryEntry, MealSlot } from '@/types/diary';
import { fmtAmount } from '@/ui/components/NutrientBar';
import { dayName, MEAL_NAME } from '@/ui/components/PlacePicker';
import { localDayKey } from '@/domain/dayBoundary';

/** How many are shown before "show more". */
const FEW = 6;
const MOST = 20;

/** What was logged at this meal lately. One tap logs it again as it was. */
export default function QuickAdd({ meal, recent, todayKey, onLog }: { meal: MealSlot; recent: RecentAtMeal[]; todayKey: string; onLog: (e: DiaryEntry) => void }) {
  const [all, setAll] = useState(false);
  const name = MEAL_NAME[meal].toLowerCase();
  const shown = recent.slice(0, all ? MOST : FEW);
  return (
    <section aria-labelledby="quick-h" data-testid="quick-add" className="card">
      <h2 id="quick-h" className="text-base font-semibold">{`Quick add for ${name}`}</h2>
      {recent.length === 0 ? (
        <p className="pt-1 text-sm text-slate-600 dark:text-slate-400">{`What you log as ${name} shows up here, to add again with one tap.`}</p>
      ) : (
        <>
          <ul className="divide-y divide-slate-200 dark:divide-slate-800">
            {shown.map(({ key, entry: e, days }) => (
              <li key={key}>
                <button type="button" aria-label={`Add ${e.rawText}`} onClick={() => onLog(e)} className="flex min-h-14 w-full items-center gap-3 py-2 text-left">
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-base">{e.rawText}</span>
                    <span className="block text-xs text-slate-600 dark:text-slate-400">
                      {[...(isKnownValue(e.nutrients.energyKcal) ? [`${fmtAmount(e.nutrients.energyKcal)} kcal`] : []), days > 1 ? `on ${days} days, last ${dayName(localDayKey(e.at), todayKey).toLowerCase()}` : dayName(localDayKey(e.at), todayKey).toLowerCase()].join(', ')}
                    </span>
                  </span>
                  <span aria-hidden="true" className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-yolk-400 text-xl leading-none text-ink">+</span>
                </button>
              </li>
            ))}
          </ul>
          {recent.length > FEW && <button type="button" aria-expanded={all} onClick={() => setAll((v) => !v)} className="min-h-11 w-full text-sm underline">{all ? 'Show fewer' : `Show ${Math.min(MOST, recent.length) - FEW} more`}</button>}
        </>
      )}
    </section>
  );
}
