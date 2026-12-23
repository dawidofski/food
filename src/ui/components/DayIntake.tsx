import { useEffect, useMemo, useState } from 'react';
import { allSupplements, doseOf, dosesBetween, setDose } from '@/data/db';
import { getFood, loadFoods } from '@/data/foodRepository';
import { localDayKey } from '@/domain/dayBoundary';
import { foodIntakeOn, needsFoods } from '@/domain/foodIntake';
import { hasFoodData } from '@/domain/foodSources';
import { countsTowards, doseTotals, INTAKE_ORDER, intakeGuide, isOverLimit, type FoodIntakeKey } from '@/domain/intake';
import type { DiaryEntry } from '@/types/diary';
import type { Profile, Targets } from '@/types/profile';
import type { IntakeKey, Supplement, SupplementDose } from '@/types/supplement';
import IntakeRow, { IntakeLegend } from '@/ui/components/IntakeRow';
import { unitsText } from '@/ui/intakeText';

/** How many nutrients are shown before "show all". */
const FEW = 6;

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
        const back = Math.max(1, ...mine.map((s) => s.everyDays ?? 1));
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
  const perDay = doseTotals(held.doses.map((d) => ({ units: d.units / (d.everyDays ?? 1), amounts: d.amounts })));
  const guide = intakeGuide(profile, now, targets);
  const eaten = (k: IntakeKey): number | undefined => (food.entryCount > 0 && hasFoodData(k) ? food.amounts[k as FoodIntakeKey] : undefined);
  const part = (k: IntakeKey): number => {
    const ref = guide.reference[k]?.amount;
    return ref ? ((eaten(k) ?? 0) + countsTowards(k, taken[k] ?? 0)) / ref : 2;
  };
  const over = (k: IntakeKey): boolean => isOverLimit(guide.limit[k], eaten(k), perDay[k] ?? 0);

  const shown = held.mine.filter((s) => s.active || held.doses.some((d) => d.supplementId === s.id));
  const dose = (s: Supplement): number => held.doses.find((d) => d.supplementId === s.id)?.units ?? 0;
  const lastTaken = (s: Supplement): string | undefined =>
    held.before.filter((d) => d.supplementId === s.id && d.date > shift(dayKey, -(s.everyDays ?? 1))).map((d) => d.date).sort().pop();
  const due = shown.filter((s) => s.active && dose(s) === 0 && lastTaken(s) === undefined);

  // The ones a supplement is about come first, those past a limit before the rest, then whatever is furthest behind.
  const rows = INTAKE_ORDER.filter((k) => (taken[k] ?? 0) > 0 || (hasFoodData(k) && food.entryCount > 0 && food.amounts[k as FoodIntakeKey] !== undefined && (k !== 'caffeineMg' || eaten(k)! > 0)))
    .sort((a, b) => Number(over(b)) - Number(over(a)) || Number((taken[b] ?? 0) > 0) - Number((taken[a] ?? 0) > 0) || part(a) - part(b));
  const withRef = rows.filter((k) => guide.reference[k] !== undefined && guide.reference[k]!.kind !== 'claim');
  const reached = withRef.filter((k) => part(k) >= 1).length;
  const visible = all ? rows : rows.slice(0, FEW);

  /** Everything there is to take has been taken, so the list steps aside for the food. */
  const allTaken = shown.length > 0 && shown.every((s) => dose(s) > 0 || lastTaken(s) !== undefined);
  const list = (
    <ul aria-label="Supplements" className="space-y-1">
      {shown.map((s) => {
        const n = dose(s);
        const last = lastTaken(s);
        return (
          <li key={s.id} className="flex items-center gap-2">
            <button
              type="button"
              aria-pressed={n > 0}
              onClick={() => take([[s, n > 0 ? 0 : s.usual]])}
              className={`flex min-h-11 min-w-0 flex-1 items-center gap-2 rounded-lg border px-3 text-left text-sm ${n > 0 ? 'border-slate-900 dark:border-slate-100 bg-slate-100 dark:bg-slate-800' : 'border-slate-300 dark:border-slate-700'}`}
            >
              <span aria-hidden="true" className={`flex h-5 w-5 shrink-0 items-center justify-center rounded border text-xs ${n > 0 ? 'border-slate-900 dark:border-slate-100 bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900' : 'border-slate-500'}`}>{n > 0 ? '✓' : ''}</span>
              <span className="min-w-0 py-1">
                <span className="block truncate">{s.name}</span>
                <span className="block text-xs text-slate-600 dark:text-slate-400">
                  {n > 0 ? `${unitsText(n, s.unit)} taken` : last !== undefined ? `Not due: taken ${new Date(`${last}T12:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}, every ${s.everyDays} days` : unitsText(s.usual, s.unit)}
                </span>
              </span>
            </button>
            {n > 0 && (
              <>
                <button type="button" aria-label={`One ${s.unit} less of ${s.name}`} onClick={() => take([[s, Math.max(0, n - 1)]])} className="min-h-11 min-w-11 rounded-lg border border-slate-300 dark:border-slate-700 text-lg">−</button>
                <button type="button" aria-label={`One ${s.unit} more of ${s.name}`} onClick={() => take([[s, n + 1]])} className="min-h-11 min-w-11 rounded-lg border border-slate-300 dark:border-slate-700 text-lg">+</button>
              </>
            )}
          </li>
        );
      })}
    </ul>
  );

  return (
    <section aria-labelledby="intake-h" data-testid="day-intake" className="space-y-2 rounded-xl border border-slate-300 dark:border-slate-700 p-3">
      <div className="flex items-baseline justify-between gap-2">
        <h2 id="intake-h" className="text-base font-semibold">Vitamins and supplements</h2>
        {withRef.length > 0 && <span className="text-xs text-slate-600 dark:text-slate-400">{`${reached} of ${withRef.length} reached`}</span>}
      </div>

      {shown.length === 0 && onSetUp && (
        <button type="button" onClick={onSetUp} className="min-h-11 w-full rounded-lg border border-slate-400 dark:border-slate-500 px-3 text-left text-sm">Add the supplements you take</button>
      )}
      {shown.length > 0 && (allTaken
        ? (
          <details>
            <summary className="min-h-11 cursor-pointer py-2.5 text-sm">{shown.some((s) => dose(s) === 0) ? '✓ Nothing left to take: the rest is not due' : `✓ ${shown.length === 1 ? `${shown[0]!.name} taken` : `All ${shown.length} supplements taken`}`}</summary>
            {list}
          </details>
        )
        : list)}
      {error === 'save' && <p role="alert" className="text-sm text-red-800 dark:text-red-300">That could not be saved. Try again.</p>}
      {due.length > 1 && (
        <button type="button" onClick={() => take(due.map((s) => [s, s.usual]))} className="min-h-11 w-full rounded-lg bg-slate-900 dark:bg-slate-100 px-3 text-sm font-medium text-white dark:text-slate-900">{`Took all ${due.length}`}</button>
      )}

      {rows.length > 0 && (
        <>
          <IntakeLegend />
          <div className="divide-y divide-slate-200 dark:divide-slate-800">
            {visible.map((k) => (
              <IntakeRow key={k} nutrient={k} food={eaten(k)} atLeast={food.entryCount > 0 && hasFoodData(k) && food.atLeast.has(k as FoodIntakeKey)} supplement={taken[k] ?? 0} forLimit={perDay[k] ?? 0} guide={guide} allergens={profile?.flaggedAllergens ?? []} />
            ))}
          </div>
          {rows.length > FEW && (
            <button type="button" aria-expanded={all} onClick={() => setAll((v) => !v)} className="min-h-11 w-full text-sm underline">{all ? 'Show fewer' : `Show all ${rows.length} vitamins and minerals`}</button>
          )}
        </>
      )}
    </section>
  );
}
