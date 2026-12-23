import { useEffect, useMemo, useState } from 'react';
import { allSupplements, doseOf, dosesBetween, setDose } from '@/data/db';
import { getFood, loadFoods } from '@/data/foodRepository';
import { localDayKey } from '@/domain/dayBoundary';
import { isDueOn, scheduleText } from '@/domain/doseDays';
import { foodIntakeOn, needsFoods } from '@/domain/foodIntake';
import { hasFoodData } from '@/domain/foodSources';
import { countsTowards, doseTotals, INTAKE_ORDER, intakeGuide, isOverLimit, limitTotals, type FoodIntakeKey } from '@/domain/intake';
import type { DiaryEntry } from '@/types/diary';
import type { Profile, Targets } from '@/types/profile';
import type { IntakeKey, Supplement, SupplementDose } from '@/types/supplement';
import IntakeRow, { IntakeLegend } from '@/ui/components/IntakeRow';
import { fmtAmount } from '@/ui/components/NutrientBar';
import { intakeLabel, unitsText } from '@/ui/intakeText';

/** How many nutrients are shown before "show all". */
const FEW = 6;

const step = 'min-h-11 min-w-11 rounded-full bg-slate-100 text-xl leading-none dark:bg-slate-800';

const shift = (key: string, days: number): string => {
  const d = new Date(`${key}T12:00:00`);
  d.setDate(d.getDate() + days);
  return localDayKey(d);
};

/** The supplements to tick off for a day, and the day's vitamins and minerals from food and from them. */
export default function DayIntake({ entries, dayKey, profile, targets, now, reloadToken = 0, onSetUp }: {
  entries: DiaryEntry[];
  dayKey: string;
  profile: Profile | null;
  targets: Targets;
  now: Date;
  reloadToken?: number;
  /** Opens the page where supplements are added. */
  onSetUp?: () => void;
}) {
  const [held, setHeld] = useState<{ key: string; mine: Supplement[]; doses: SupplementDose[]; before: SupplementDose[] } | null>(null);
  const [reload, setReload] = useState(0);
  const [all, setAll] = useState(false);
  const [error, setError] = useState<'read' | 'save' | null>(null);
  const [, setFoodsIn] = useState(0);

  useEffect(() => {
    let live = true;
    void (async () => {
      try {
        const mine = (await allSupplements()).sort((a, b) => (a.addedAt < b.addedAt ? -1 : 1));
        const back = Math.max(1, ...mine.map((s) => (s.weekdays?.length ? 1 : s.everyDays ?? 1)));
        const rows = await dosesBetween(shift(dayKey, 1 - back), dayKey);
        if (!live) return;
        setError((e) => (e === 'read' ? null : e));
        setHeld({ key: dayKey, mine, doses: rows.filter((d) => d.date === dayKey), before: rows.filter((d) => d.date !== dayKey) });
      } catch {
        if (live) setError('read');
      }
    })();
    return () => { live = false; };
  }, [dayKey, reload, reloadToken]);

  const day = useMemo(() => entries.filter((e) => localDayKey(e.at) === dayKey), [entries, dayKey]);
  const lookUp = needsFoods(day);
  useEffect(() => {
    if (!lookUp) return;
    let live = true;
    loadFoods().then(() => { if (live) setFoodsIn((n) => n + 1); }, () => undefined);
    return () => { live = false; };
  }, [lookUp]);

  useEffect(() => setError(null), [dayKey]);

  if (error === 'read') return <p role="alert" className="text-sm">Your supplements could not be read. Nothing has been lost.</p>;
  if (held?.key !== dayKey) return null;

  const take = (rows: [Supplement, number][]) => {
    // Shown at once, so a second quick tap counts on from the first.
    const ids = new Set(rows.map(([s]) => s.id));
    setHeld((h) => (h?.key !== dayKey ? h : { ...h, doses: [...h.doses.filter((d) => !ids.has(d.supplementId)), ...rows.filter(([, units]) => units > 0).map(([s, units]) => doseOf(dayKey, s, units))] }));
    void (async () => {
      try {
        setError(null);
        for (const [s, units] of rows) await setDose(dayKey, s, units);
      } catch {
        setError('save');
      }
      setReload((n) => n + 1);
    })();
  };

  const food = foodIntakeOn(entries, dayKey, getFood);
  const taken = doseTotals(held.doses);
  const perDay = limitTotals(held.doses.map((d) => ({ units: d.units, days: d.everyDays ?? 1, amounts: d.amounts })));
  const guide = intakeGuide(profile, now, targets);
  const eaten = (k: IntakeKey): number | undefined => (food.entryCount > 0 && hasFoodData(k) ? food.amounts[k as FoodIntakeKey] : undefined);
  const part = (k: IntakeKey): number => {
    const ref = guide.reference[k]?.amount;
    return ref ? ((eaten(k) ?? 0) + countsTowards(k, taken[k] ?? 0)) / ref : 2;
  };
  const over = (k: IntakeKey): boolean => isOverLimit(guide.limit[k], eaten(k), perDay[k] ?? 0) || (k === 'caffeineMg' && (eaten(k) ?? 0) > guide.limit.caffeineMg!.amount);

  const shown = held.mine.filter((s) => s.active || held.doses.some((d) => d.supplementId === s.id));
  const dose = (s: Supplement): number => held.doses.find((d) => d.supplementId === s.id)?.units ?? 0;
  const lastTaken = (s: Supplement): string | undefined => held.before.filter((d) => d.supplementId === s.id).map((d) => d.date).sort().pop();
  const isDue = (s: Supplement): boolean => s.active && isDueOn(s, dayKey, lastTaken(s));
  const due = shown.filter((s) => dose(s) === 0 && isDue(s));
  const had = shown.filter((s) => dose(s) > 0);
  /** Nothing to do about these today, so they stay out of the way; one can still be ticked early. */
  const resting = shown.filter((s) => dose(s) === 0 && !isDue(s));

  // The ones a supplement is about come first, those past a limit before the rest, then whatever is furthest behind.
  const rows = INTAKE_ORDER.filter((k) => (taken[k] ?? 0) > 0 || (hasFoodData(k) && food.entryCount > 0 && food.amounts[k as FoodIntakeKey] !== undefined && (k !== 'caffeineMg' || eaten(k)! > 0)))
    .sort((a, b) => Number(over(b)) - Number(over(a)) || Number((taken[b] ?? 0) > 0) - Number((taken[a] ?? 0) > 0) || part(a) - part(b));
  const withRef = rows.filter((k) => guide.reference[k] !== undefined && guide.reference[k]!.kind !== 'claim');
  const reached = withRef.filter((k) => part(k) >= 1).length;
  const visible = all ? rows : rows.slice(0, FEW);

  const tooMuch = rows.filter(over);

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
      {error === 'save' && <p role="alert" className="text-sm text-red-800 dark:text-red-300">That could not be saved. Try again.</p>}
      {due.length > 1 && (
        <button type="button" onClick={() => take(due.map((s) => [s, s.usual]))} className="min-h-12 w-full rounded-2xl bg-yolk-400 px-3 text-sm font-semibold text-ink">{`Took all ${due.length}`}</button>
      )}
      {tooMuch.length > 0 && (
        <p data-testid="over-safe" className="rounded-xl bg-amber-100 px-3 py-2 text-sm text-amber-950 dark:bg-amber-950 dark:text-amber-200">
          {`Above the safe limit: ${tooMuch.map((k) => intakeLabel(k).name).join(', ')}. The figures are under vitamins and minerals.`}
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
        {rows.length > 0 && (
          <details data-testid="day-vitamins">
            <summary className="min-h-11 cursor-pointer py-3 text-sm">
              <span className="flex justify-between gap-2">Vitamins and minerals{withRef.length > 0 && <span className="text-slate-600 dark:text-slate-400">{`${reached} of ${withRef.length} reached`}</span>}</span>
            </summary>
            <IntakeLegend />
            <div className="divide-y divide-slate-200 dark:divide-slate-800">
              {visible.map((k) => (
                <IntakeRow key={k} nutrient={k} food={eaten(k)} atLeast={food.entryCount > 0 && hasFoodData(k) && food.atLeast.has(k as FoodIntakeKey)} supplement={taken[k] ?? 0} forLimit={perDay[k] ?? 0} guide={guide} allergens={profile?.flaggedAllergens ?? []} />
              ))}
            </div>
            {rows.length > FEW && (
              <button type="button" aria-expanded={all} onClick={() => setAll((v) => !v)} className="min-h-11 w-full text-sm underline">{all ? 'Show fewer' : `Show all ${rows.length} vitamins and minerals`}</button>
            )}
          </details>
        )}
      </div>
    </section>
  );
}
