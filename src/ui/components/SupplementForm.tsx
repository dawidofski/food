import { useRef, useState, type FormEvent } from 'react';
import { putSupplement } from '@/data/db';
import { INTAKE_ORDER } from '@/domain/intake';
import type { Amounts, IntakeKey, Supplement } from '@/types/supplement';
import { intakeLabel, intakeName } from '@/ui/intakeText';

const UNITS = ['capsule', 'tablet', 'softgel', 'scoop', 'serving', 'drop', 'sachet', 'gummy', 'ml'];
const field = 'min-h-12 w-full rounded-xl border border-slate-500 bg-white dark:bg-slate-950 px-3 text-base';
const btn = 'min-h-12 rounded-xl border border-slate-500 px-4 text-sm';

type How = 'daily' | 'weekdays' | 'weekly' | 'every';
const WEEK = [['Mo', 'Monday'], ['Tu', 'Tuesday'], ['We', 'Wednesday'], ['Th', 'Thursday'], ['Fr', 'Friday'], ['Sa', 'Saturday'], ['Su', 'Sunday']] as const;

export type Draft = Partial<Omit<Supplement, 'amounts'>> & { amounts?: Amounts };

const text = (n: number): string => String(Number(n.toPrecision(5)));
const parse = (s: string): number | undefined => {
  const n = Number(s.trim().replace(',', '.'));
  return s.trim() !== '' && Number.isFinite(n) && n > 0 ? n : undefined;
};

/** "1.000" is a thousand in Spain and one elsewhere, and guessing wrong is a thousandfold error. */
const twoWays = (s: string): boolean => /^[1-9]\d{0,2}[.,]\d{3}$/.test(s.trim());

/** Every figure of one supplement, to check against the packet. Amounts are typed for the usual dose, as labels print them. */
export default function SupplementForm({ draft, note, onSaved, onCancel }: { draft: Draft; note?: string; onSaved: (s: Supplement) => void; onCancel: () => void }) {
  const [name, setName] = useState(draft.name ?? '');
  const [unit, setUnit] = useState(draft.unit ?? 'capsule');
  const [usual, setUsual] = useState(text(draft.usual ?? 1));
  const [how, setHow] = useState<How>(draft.weekdays?.length ? 'weekdays' : draft.everyDays === 7 ? 'weekly' : (draft.everyDays ?? 1) > 1 ? 'every' : 'daily');
  const [every, setEvery] = useState(text(draft.everyDays ?? 2));
  const [weekdays, setWeekdays] = useState<number[]>(draft.weekdays ?? []);
  const [rows, setRows] = useState<Partial<Record<IntakeKey, string>>>(() =>
    Object.fromEntries((Object.entries(draft.amounts ?? {}) as [IntakeKey, number][]).map(([k, v]) => [k, text(v * (draft.usual ?? 1))])));
  /** Per one unit, so changing how many are taken moves every amount with it and rounding never adds up. */
  const each = useRef<Amounts>({ ...draft.amounts });
  const count = useRef(draft.usual ?? 1);
  /** Typed by hand, as opposed to filled in or worked out here. */
  const typed = useRef(new Set<IntakeKey>());
  const id = useRef(draft.id ?? `supp-${globalThis.crypto.randomUUID()}`);
  const [error, setError] = useState<string | null>(null);

  const take = (s: string) => {
    setUsual(s);
    const n = parse(s);
    if (n === undefined || n === count.current) return;
    count.current = n;
    setRows((r) => Object.fromEntries((Object.entries(r) as [IntakeKey, string][]).map(([k, v]) => [k, each.current[k] === undefined ? v : text(each.current[k]! * n)])));
    typed.current.clear();
  };
  const amount = (k: IntakeKey, s: string) => {
    typed.current.add(k);
    const v = twoWays(s) ? undefined : parse(s);
    if (v === undefined) delete each.current[k];
    else each.current[k] = v / count.current;
    setRows((r) => ({ ...r, [k]: s }));
  };
  const shown = INTAKE_ORDER.filter((k) => rows[k] !== undefined);
  const units = UNITS.includes(unit) ? UNITS : [unit, ...UNITS];

  const save = (e: FormEvent) => {
    e.preventDefault();
    const n = parse(usual);
    const days = how === 'every' ? parse(every) : how === 'weekly' ? 7 : 1;
    if (name.trim() === '') return setError('Give it a name.');
    if (n === undefined || n > 50) return setError('Say how many you take at a time: more than 0 and at most 50.');
    if (days === undefined || !Number.isInteger(days) || days > 90) return setError('Days between doses needs a whole number from 1 to 90.');
    if (how === 'weekdays' && weekdays.length === 0) return setError('Choose at least one day of the week.');
    const amounts: Amounts = {};
    for (const k of shown) {
      if (rows[k]!.trim() === '') continue;
      if (typed.current.has(k) && twoWays(rows[k]!)) return setError(`${intakeName(k)}: “${rows[k]!.trim()}” can be read as ${rows[k]!.trim().replace(/[.,]/, '')} or as ${text(parse(rows[k]!)!)}. Write it without the point or comma, or with fewer decimals.`);
      const v = parse(rows[k]!);
      if (v === undefined || v > 1_000_000) return setError(`${intakeName(k)} needs a number above zero, or leave it empty.`);
      amounts[k] = v / n;
    }
    if (Object.keys(amounts).length === 0) return setError('Add at least one nutrient from the label.');
    const s: Supplement = {
      id: id.current,
      name: name.trim(),
      ...(draft.brand ? { brand: draft.brand } : {}),
      ...(draft.barcode ? { barcode: draft.barcode } : {}),
      unit,
      amounts,
      usual: n,
      ...(how === 'weekdays' && weekdays.length < 7 ? { weekdays: [...weekdays].sort((a, b) => a - b) } : days > 1 ? { everyDays: days } : {}),
      active: draft.active ?? true,
      addedAt: draft.addedAt ?? new Date().toISOString(),
    };
    putSupplement(s).then(() => onSaved(s), () => setError('It could not be saved. Nothing has been changed.'));
  };

  return (
    <form onSubmit={save} data-testid="supplement-form" className="space-y-3" noValidate>
      {note && <p className="text-sm">{note}</p>}
      <div>
        <label htmlFor="sp-name" className="block text-sm font-medium">Name</label>
        <input id="sp-name" value={name} onChange={(e) => setName(e.target.value)} className={field} />
      </div>
      <div className="grid grid-cols-2 gap-2">
        <div>
          <label htmlFor="sp-usual" className="block text-sm font-medium">I take</label>
          <input id="sp-usual" inputMode="decimal" value={usual} onChange={(e) => take(e.target.value)} className={field} />
        </div>
        <div>
          <label htmlFor="sp-unit" className="block text-sm font-medium">Kind</label>
          <select id="sp-unit" value={unit} onChange={(e) => setUnit(e.target.value)} className={field}>
            {units.map((u) => <option key={u} value={u}>{u}</option>)}
          </select>
        </div>
      </div>
      <div>
        <label htmlFor="sp-how" className="block text-sm font-medium">How often</label>
        <select id="sp-how" value={how} onChange={(e) => setHow(e.target.value as How)} className={field}>
          <option value="daily">Every day</option>
          <option value="weekdays">On certain days of the week</option>
          <option value="weekly">Once a week, on any day</option>
          <option value="every">Every few days</option>
        </select>
      </div>
      {how === 'weekdays' && (
        <div role="group" aria-label="Days of the week" className="grid grid-cols-7 gap-1">
          {WEEK.map(([short, full], i) => {
            const on = weekdays.includes(i + 1);
            return (
              <button key={full} type="button" aria-label={full} aria-pressed={on} onClick={() => setWeekdays((w) => (on ? w.filter((d) => d !== i + 1) : [...w, i + 1]))}
                className={`min-h-12 rounded-xl border text-sm ${on ? 'border-sky-700 bg-sky-700 font-semibold text-white dark:border-sky-300 dark:bg-sky-300 dark:text-ink' : 'border-slate-500'}`}>{short}</button>
            );
          })}
        </div>
      )}
      {how === 'every' && (
        <div>
          <label htmlFor="sp-every" className="block text-sm font-medium">Days from one dose to the next</label>
          <input id="sp-every" inputMode="numeric" value={every} onChange={(e) => setEvery(e.target.value)} className={field} />
        </div>
      )}
      <fieldset className="space-y-2">
        <legend className="text-sm font-medium">{`What ${parse(usual) === 1 ? `one ${unit} holds` : `${usual || '?'} ${unit}s together hold`}`}</legend>
        {shown.map((k) => (
          <div key={k} className="flex items-center gap-2">
            <label htmlFor={`sp-${k}`} className="min-w-0 flex-1 text-sm">{intakeName(k)}</label>
            <input id={`sp-${k}`} inputMode="decimal" value={rows[k]} onChange={(e) => amount(k, e.target.value)} className="min-h-11 w-24 rounded-xl border border-slate-500 bg-white dark:bg-slate-950 px-2 text-right" />
            <span className="w-8 text-sm">{intakeLabel(k).unit}</span>
          </div>
        ))}
        <label htmlFor="sp-add" className="sr-only">Add a nutrient</label>
        <select id="sp-add" value="" onChange={(e) => { const k = e.target.value as IntakeKey; if (k) setRows((r) => ({ ...r, [k]: '' })); }} className={field}>
          <option value="">Add a nutrient…</option>
          {INTAKE_ORDER.filter((k) => rows[k] === undefined).map((k) => <option key={k} value={k}>{`${intakeName(k)} (${intakeLabel(k).unit})`}</option>)}
        </select>
      </fieldset>
      {error && <p role="alert" className="text-sm text-red-800 dark:text-red-300">{error}</p>}
      <div className="flex gap-2">
        <button type="submit" className="min-h-12 flex-1 rounded-xl bg-yolk-400 px-4 text-base font-medium text-ink">Save</button>
        <button type="button" onClick={onCancel} className={btn}>Cancel</button>
      </div>
    </form>
  );
}
