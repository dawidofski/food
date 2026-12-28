import { useEffect, useMemo, useState } from 'react';
import { allSupplements, doseOf, dosesBetween, setDose } from '@/data/db';
import { getFood, loadFoods } from '@/data/foodRepository';
import { localDayKey } from '@/domain/dayBoundary';
import { foodIntakeOn, needsFoods } from '@/domain/foodIntake';
import { hasFoodData } from '@/domain/foodSources';
import { countsTowards, doseTotals, INTAKE_ORDER, intakeGuide, isOverLimit, limitTotals, type FoodIntakeKey, type IntakeGuide } from '@/domain/intake';
import type { DiaryEntry } from '@/types/diary';
import type { Profile, Targets } from '@/types/profile';
import type { Amounts, IntakeKey, Supplement, SupplementDose } from '@/types/supplement';

const shift = (key: string, days: number): string => {
  const d = new Date(`${key}T12:00:00`);
  d.setDate(d.getDate() + days);
  return localDayKey(d);
};

/** A day's vitamins and minerals, from what was eaten and from the supplements ticked off. */
export type DayIntakeState = {
  dayKey: string;
  mine: Supplement[];
  doses: SupplementDose[];
  /** What was taken in the days before, so a supplement for every few days knows when it is due. */
  before: SupplementDose[];
  take: (rows: [Supplement, number][]) => void;
  notSaved: boolean;
  /** What food brought. Nothing eaten is 0; undefined is not known. */
  eaten: (k: IntakeKey) => number | undefined;
  /** Some of the food had no figure for it. */
  atLeast: (k: IntakeKey) => boolean;
  taken: Amounts;
  /** The supplements' share per day, for the limits. */
  perDay: Amounts;
  guide: IntakeGuide;
  over: IntakeKey[];
  /** How many have a figure to reach and how many reached it. */
  reached: number;
  toReach: number;
};

/** Undefined while it is being read. */
export function useDayIntake({ entries, dayKey, profile, targets, now, reloadToken = 0, onTaken }: { entries: DiaryEntry[]; dayKey: string; profile: Profile | null; targets: Targets; now: Date; reloadToken?: number; /** After a dose was saved, so that other apps hear of it. */ onTaken?: () => void }): DayIntakeState | 'unreadable' | undefined {
  const [held, setHeld] = useState<{ key: string; mine: Supplement[]; doses: SupplementDose[]; before: SupplementDose[] } | null>(null);
  const [reload, setReload] = useState(0);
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

  if (error === 'read') return 'unreadable';
  if (held?.key !== dayKey) return undefined;

  const take = (rows: [Supplement, number][]) => {
    // Shown at once, so a second quick tap counts on from the first.
    const ids = new Set(rows.map(([s]) => s.id));
    setHeld((h) => (h?.key !== dayKey ? h : { ...h, doses: [...h.doses.filter((d) => !ids.has(d.supplementId)), ...rows.filter(([, units]) => units > 0).map(([s, units]) => doseOf(dayKey, s, units))] }));
    void (async () => {
      try {
        setError(null);
        for (const [s, units] of rows) await setDose(dayKey, s, units);
        onTaken?.();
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
  const eaten = (k: IntakeKey): number | undefined => (!hasFoodData(k) ? undefined : food.entryCount === 0 ? 0 : food.amounts[k as FoodIntakeKey]);
  const toReach = INTAKE_ORDER.filter((k) => guide.reference[k] !== undefined && guide.reference[k]!.kind !== 'claim' && (hasFoodData(k) || (taken[k] ?? 0) > 0));
  return {
    dayKey, mine: held.mine, doses: held.doses, before: held.before, take, notSaved: error === 'save', eaten, taken, perDay, guide,
    atLeast: (k) => food.entryCount > 0 && hasFoodData(k) && food.atLeast.has(k as FoodIntakeKey),
    over: INTAKE_ORDER.filter((k) => isOverLimit(guide.limit[k], eaten(k), perDay[k] ?? 0) || (k === 'caffeineMg' && (eaten(k) ?? 0) + (taken[k] ?? 0) > guide.limit.caffeineMg!.amount)),
    reached: toReach.filter((k) => (eaten(k) ?? 0) + countsTowards(k, taken[k] ?? 0) >= guide.reference[k]!.amount).length,
    toReach: toReach.length,
  };
}
