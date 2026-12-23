import { isDueOn, scheduleText } from '@/domain/doseDays';
import type { Supplement } from '@/types/supplement';
import { fmtAmount } from '@/ui/components/NutrientBar';
import { intakeLabel, unitsText } from '@/ui/intakeText';
import type { DayIntakeState } from '@/ui/useDayIntake';

const step = 'min-h-11 min-w-11 rounded-full bg-slate-100 text-xl leading-none dark:bg-slate-800';

/** The supplements to tick off for a day. What they and the food bring is in `AllNutrients`. */
export default function DayIntake({ day: held, onSetUp }: {
  day: DayIntakeState;
  /** Opens the page where supplements are added. */
  onSetUp?: () => void;
}) {
  const { take, over: tooMuch } = held;
  const shown = held.mine.filter((s) => s.active || held.doses.some((d) => d.supplementId === s.id));
  const dose = (s: Supplement): number => held.doses.find((d) => d.supplementId === s.id)?.units ?? 0;
  const lastTaken = (s: Supplement): string | undefined => held.before.filter((d) => d.supplementId === s.id).map((d) => d.date).sort().pop();
  const isDue = (s: Supplement): boolean => s.active && isDueOn(s, held.dayKey, lastTaken(s));
  const due = shown.filter((s) => dose(s) === 0 && isDue(s));
  const had = shown.filter((s) => dose(s) > 0);
  /** Nothing to do about these today, so they stay out of the way; one can still be ticked early. */
  const resting = shown.filter((s) => dose(s) === 0 && !isDue(s));

  const chip = (s: Supplement) => {
    const n = dose(s);
    return (
      <button
        key={s.id}
        type="button"
        aria-pressed={n > 0}
        onClick={() => take([[s, n > 0 ? 0 : s.usual]])}
        className={`flex min-h-12 max-w-full items-center gap-2 rounded-2xl px-3 py-1.5 text-left text-sm ${n > 0 ? 'bg-slate-200 dark:bg-slate-700' : 'bg-slate-100 dark:bg-slate-800'}`}
      >
        <span aria-hidden="true" className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-2 text-xs font-bold ${n > 0 ? 'border-yolk-400 bg-yolk-400 text-ink' : 'border-slate-500 dark:border-slate-400'}`}>{n > 0 ? '✓' : ''}</span>
        <span className="min-w-0">
          <span className="block truncate font-medium">{s.name}</span>
          <span className="block text-xs text-slate-600 dark:text-slate-300">{n > 0 ? `${unitsText(n, s.unit)} taken` : unitsText(s.usual, s.unit)}</span>
        </span>
      </button>
    );
  };
  const why = (s: Supplement): string => {
    const last = lastTaken(s);
    return s.weekdays?.length || last === undefined ? `taken ${scheduleText(s)}` : `taken ${new Date(`${last}T12:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}, ${scheduleText(s)}`;
  };

  return (
    <section aria-labelledby="intake-h" data-testid="day-intake" className="space-y-3 card">
      <div className="flex items-baseline justify-between gap-2">
        <h2 id="intake-h" className="text-base font-semibold">Supplements</h2>
        {shown.length > 0 && (
          <span className="text-xs text-slate-600 dark:text-slate-400">
            {due.length > 0 ? `${had.length} of ${had.length + due.length} taken` : had.length > 0 ? 'All taken' : 'None due'}
          </span>
        )}
      </div>

      {shown.length === 0 && onSetUp && (
        <button type="button" onClick={onSetUp} className="min-h-12 w-full rounded-2xl bg-slate-100 px-3 text-left text-sm dark:bg-slate-800">Add the supplements you take</button>
      )}
      {(due.length > 0 || had.length > 0) && <div role="group" aria-label="To take" className="flex flex-wrap gap-2">{[...due, ...had].map(chip)}</div>}
      {held.notSaved && <p role="alert" className="text-sm text-red-800 dark:text-red-300">That could not be saved. Try again.</p>}
      {due.length > 1 && (
        <button type="button" onClick={() => take(due.map((s) => [s, s.usual]))} className="min-h-12 w-full rounded-2xl bg-yolk-400 px-3 text-sm font-semibold text-ink">{`Took all ${due.length}`}</button>
      )}
      {tooMuch.length > 0 && (
        <p data-testid="over-safe" className="rounded-xl bg-amber-100 px-3 py-2 text-sm text-amber-950 dark:bg-amber-950 dark:text-amber-200">
          {`Above the safe limit: ${tooMuch.map((k) => intakeLabel(k).name).join(', ')}. The figures are under all macros, vitamins and minerals.`}
        </p>
      )}

      <div className="divide-y divide-slate-200 dark:divide-slate-800">
        {had.length > 0 && (
          <details>
            <summary className="min-h-11 cursor-pointer py-3 text-sm">Took more or fewer?</summary>
            <ul className="space-y-1 pb-2">
              {had.map((s) => (
                <li key={s.id} className="flex items-center gap-2 text-sm">
                  <span className="min-w-0 flex-1 truncate">{s.name}</span>
                  <button type="button" aria-label={`One ${s.unit} less of ${s.name}`} onClick={() => take([[s, Math.max(0, dose(s) - 1)]])} className={step}>−</button>
                  <span className="min-w-6 text-center font-semibold tabular-nums">{fmtAmount(dose(s))}</span>
                  <button type="button" aria-label={`One ${s.unit} more of ${s.name}`} onClick={() => take([[s, dose(s) + 1]])} className={step}>+</button>
                </li>
              ))}
            </ul>
          </details>
        )}
        {resting.length > 0 && (
          <details data-testid="not-due">
            <summary className="min-h-11 cursor-pointer py-3 text-sm">{resting.length === 1 ? `Not due: ${resting[0]!.name}` : `Not due: ${resting.length} supplements`}</summary>
            <ul className="space-y-2 pb-2">
              {resting.map((s) => <li key={s.id}>{chip(s)}<p className="pl-3 pt-1 text-xs text-slate-600 dark:text-slate-400">{`Not due: ${why(s)}`}</p></li>)}
            </ul>
          </details>
        )}
      </div>
    </section>
  );
}
