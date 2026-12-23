import { AppBack } from '@/ui/useAppBack';
import { useEffect, useState } from 'react';
import { allSupplements, deleteSupplement, putSupplement } from '@/data/db';
import { loadIntakeBackground, USUAL_DAYS, type IntakeBackground } from '@/data/usualFood';
import { daysPerDose, scheduleText } from '@/domain/doseDays';
import { MIN_USUAL_DAYS } from '@/domain/foodIntake';
import { hasFoodData, judgeSupplement } from '@/domain/foodSources';
import { doseTotals, INTAKE_ORDER, isOverLimit, limitTotals, type FoodIntakeKey } from '@/domain/intake';
import type { Amounts, IntakeKey, Supplement } from '@/types/supplement';
import AddSupplement from '@/ui/components/AddSupplement';
import IntakeRow, { IntakeLegend } from '@/ui/components/IntakeRow';
import SupplementForm from '@/ui/components/SupplementForm';
import type { ScanDeps } from '@/ui/screens/ScanBarcode';
import { intakeLabel, unitsText } from '@/ui/intakeText';

const btn = 'min-h-12 rounded-xl border border-slate-500 px-4 text-sm';
const list = (keys: IntakeKey[]): string => {
  const n = keys.map((k) => intakeLabel(k).name);
  return n.length < 2 ? n.join('') : `${n.slice(0, -1).join(', ')} and ${n[n.length - 1]}`;
};
/** What a supplement brings on an average day, spread out when it is not taken daily. */
const perDay = (s: Supplement): Amounts => doseTotals([{ units: s.usual / daysPerDose(s), amounts: s.amounts }]);
const forLimits = (list: Supplement[]): Amounts => limitTotals(list.map((s) => ({ units: s.usual, days: daysPerDose(s), amounts: s.amounts })));
const doseText = (s: Supplement): string => `${unitsText(s.usual, s.unit)} ${scheduleText(s)}`;

/** A supplement with this few nutrients shows its foods straight away; a multivitamin would be a wall of them. */
const OPEN_UP_TO = 3;

type View = { at: 'list' } | { at: 'add' } | { at: 'one'; id: string } | { at: 'edit'; id: string };

/** What the person takes: what it adds up to with their food, and for each one whether food could do it instead. */
export default function Supplements({ now = () => new Date(), scanDeps }: { now?: () => Date; scanDeps?: ScanDeps }) {
  const [mine, setMine] = useState<Supplement[] | null>(null);
  const [back, setBack] = useState<IntakeBackground | null>(null);
  const [failed, setFailed] = useState(false);
  const [view, setView] = useState<View>({ at: 'list' });
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let live = true;
    Promise.all([allSupplements(), loadIntakeBackground(now())]).then(
      ([rows, b]) => { if (live) { setMine(rows.sort((a, z) => Number(z.active) - Number(a.active) || (a.addedAt < z.addedAt ? -1 : 1))); setBack(b); } },
      () => { if (live) setFailed(true); },
    );
    return () => { live = false; };
  }, [reload]); // eslint-disable-line react-hooks/exhaustive-deps

  const go = (v: View) => { setView(v); setReload((n) => n + 1); };
  const body = () => {
    if (failed) return <p role="alert">Your supplements could not be read. Nothing has been lost.</p>;
    if (!mine || !back) return <p>Loading…</p>;
    if (view.at === 'add') return <AddSupplement mine={mine} {...(scanDeps ? { deps: scanDeps } : {})} onSaved={(s) => go({ at: 'one', id: s.id })} onExisting={(s) => setView({ at: 'one', id: s.id })} onClose={() => setView({ at: 'list' })} />;
    const one = view.at === 'one' || view.at === 'edit' ? mine.find((s) => s.id === view.id) : undefined;
    if (one && view.at === 'edit') return <SupplementForm draft={one} onSaved={() => go({ at: 'one', id: one.id })} onCancel={() => setView({ at: 'one', id: one.id })} />;
    if (one) return <One s={one} others={mine.filter((x) => x.active && x.id !== one.id)} back={back} onBack={() => setView({ at: 'list' })} onEdit={() => setView({ at: 'edit', id: one.id })} onChanged={(gone) => go(gone ? { at: 'list' } : { at: 'one', id: one.id })} />;
    // Just saved, and the list is still being read again.
    if (view.at !== 'list') return <p>Loading…</p>;
    const active = mine.filter((s) => s.active);
    return (
      <>
        <button type="button" onClick={() => setView({ at: 'add' })} className="min-h-12 w-full rounded-xl bg-yolk-400 px-4 text-base font-medium text-ink">Add a supplement</button>
        {mine.length === 0 && <p className="text-sm">Add what you take to see what it brings on top of your food, whether it is too much, and which foods could replace it.</p>}
        {mine.length > 0 && (
          <ul aria-label="My supplements" className="space-y-2">
            {mine.map((s) => (
              <li key={s.id}>
                <button type="button" onClick={() => setView({ at: 'one', id: s.id })} className={`min-h-14 w-full card text-left ${s.active ? '' : 'opacity-70'}`}>
                  <span className="block text-base font-medium">{s.name}</span>
                  <span className="block text-sm text-slate-700 dark:text-slate-300">{s.active ? `${doseText(s)}${verdict(s, back)}` : 'Stopped'}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
        {active.length > 0 && <Together active={active} back={back} />}
      </>
    );
  };
  return (
    <main className="mx-auto min-h-screen w-full max-w-xl space-y-4 p-4">
      <h1 className="sr-only">Supplements</h1>
      {view.at !== 'list' && <AppBack close={() => setView(view.at === 'edit' ? { at: 'one', id: view.id } : { at: 'list' })} />}
      {body()}
    </main>
  );
}

const enoughDays = (b: IntakeBackground): boolean => b.usual.days >= MIN_USUAL_DAYS;

/** One line for the list. Nothing is said before there is enough food logged to say it. */
function verdict(s: Supplement, b: IntakeBackground): string {
  if (!enoughDays(b)) return '';
  const rows = judgeSupplement(perDay(s), b.usual.amounts, b.guide, b.usual.atLeast);
  const covered = rows.filter((r) => r.verdict === 'covered');
  const short = rows.filter((r) => r.verdict === 'short');
  if (covered.length === 0 && short.length === 0) return '';
  if (short.length === 0 && covered.length < rows.length) return `. Food covers ${covered.length > 3 ? `${covered.length} of ${rows.length}` : list(covered.map((r) => r.key))}; the rest is not known`;
  return short.length === 0 ? '. Your food already covers it' : short.length === rows.length && rows.length > 1 ? '. Food falls short of all of it' : `. Food falls short of ${short.length > 3 ? `${short.length} of ${rows.length}` : list(short.map((r) => r.key))}`;
}

function UsualNote({ back }: { back: IntakeBackground }) {
  return (
    <p className="text-xs text-slate-600 dark:text-slate-400">
      {enoughDays(back)
        ? `Food is your average over ${back.usual.days} of the last ${USUAL_DAYS} days; days that were hardly logged are left out.`
        : `Food needs at least ${MIN_USUAL_DAYS} well-logged days in the last ${USUAL_DAYS} to be compared; there ${back.usual.days === 1 ? 'is' : 'are'} ${back.usual.days} so far.`}
      {back.isGeneric && ' The reference intakes are a general adult’s until your profile is filled in.'}
    </p>
  );
}

const foodOf = (b: IntakeBackground, k: IntakeKey): number | undefined => (enoughDays(b) && hasFoodData(k) ? b.usual.amounts[k as FoodIntakeKey] : undefined);
const floorOf = (b: IntakeBackground, k: IntakeKey): boolean => hasFoodData(k) && b.usual.atLeast.has(k as FoodIntakeKey);

function Together({ active, back }: { active: Supplement[]; back: IntakeBackground }) {
  const sum = doseTotals(active.map((s) => ({ units: s.usual / daysPerDose(s), amounts: s.amounts })));
  const most = forLimits(active);
  const keys = INTAKE_ORDER.filter((k) => (sum[k] ?? 0) > 0);
  const over = keys.filter((k) => isOverLimit(back.guide.limit[k], foodOf(back, k), most[k]!));
  return (
    <section aria-labelledby="together-h" className="space-y-2 card">
      <h2 id="together-h" className="text-base font-semibold">On a usual day, with your food</h2>
      {over.length > 0 && <p role="note" className="rounded-xl border border-amber-400 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/40 px-3 py-2 text-sm text-amber-950 dark:text-amber-200">{`Together this is more than the safe limit for ${list(over)}.`}</p>}
      <UsualNote back={back} />
      <IntakeLegend />
      <div className="divide-y divide-slate-200 dark:divide-slate-800">
        {[...over, ...keys.filter((k) => !over.includes(k))].map((k) => (
          <IntakeRow key={k} nutrient={k} food={foodOf(back, k)} atLeast={floorOf(back, k)} supplement={sum[k]!} forLimit={most[k]!} guide={back.guide} allergens={back.profile?.flaggedAllergens ?? []} averaged />
        ))}
      </div>
    </section>
  );
}

function One({ s, others, back, onBack, onEdit, onChanged }: { s: Supplement; others: Supplement[]; back: IntakeBackground; onBack: () => void; onEdit: () => void; onChanged: (gone: boolean) => void }) {
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState(false);
  const day = perDay(s);
  const most = forLimits([s, ...others]);
  const rows = judgeSupplement(day, enoughDays(back) ? back.usual.amounts : null, back.guide, back.usual.atLeast);
  const covered = rows.filter((r) => r.verdict === 'covered').map((r) => r.key);
  const short = rows.filter((r) => r.verdict === 'short').map((r) => r.key);
  const unknown = enoughDays(back) ? rows.filter((r) => r.verdict === 'unknown').map((r) => r.key) : [];
  const keys = INTAKE_ORDER.filter((k) => (day[k] ?? 0) > 0);
  // With the other supplements counted in, since a limit is about everything taken.
  const over = keys.filter((k) => isOverLimit(back.guide.limit[k], foodOf(back, k), most[k]!));
  const run = (p: Promise<void>, gone = false) => { p.then(() => onChanged(gone), () => setError(true)); };

  return (
    <div className="space-y-4">
      <button type="button" onClick={onBack} className="min-h-11 text-sm underline">All supplements</button>
      <div>
        <h2 className="text-lg font-semibold">{s.name}</h2>
        <p className="text-sm">{s.active ? doseText(s) : 'Stopped. Past days keep what you took.'}{s.active && daysPerDose(s) > 1 ? '. The figures here are spread over the days between.' : ''}</p>
      </div>

      <section aria-labelledby="need-h" data-testid="need" className="space-y-2 card">
        <h3 id="need-h" className="text-base font-semibold">Do you need it?</h3>
        {!enoughDays(back) && <p className="text-sm">{`Not known yet: log at least ${MIN_USUAL_DAYS} full days of food and this compares them.`}</p>}
        {covered.length > 0 && <p className="text-sm">{`Your food alone already reaches the reference for ${list(covered)}.`}</p>}
        {short.length > 0 && <p className="text-sm">{`Without it you would fall short of ${list(short)}, going by what you logged. ${keys.length <= OPEN_UP_TO ? 'Foods that bring it are below.' : 'Touch each one below for foods that bring it.'}`}</p>}
        {unknown.length > 0 && <p className="text-sm">{`Whether your food brings enough ${list(unknown)} is not known: some or all of what you logged has no figure for it.`}</p>}
        {over.length > 0 && <p className="text-sm font-semibold text-amber-800 dark:text-amber-300">{`⚠ ${s.active ? `With everything you take, ${list(over)} ${over.length === 1 ? 'is' : 'are'}` : `If you took it again, ${list(over)} would be`} above the safe limit.`}</p>}
        <UsualNote back={back} />
      </section>

      <section aria-labelledby="holds-h" className="space-y-2">
        <h3 id="holds-h" className="text-base font-semibold">What it brings, and the foods that could instead</h3>
        <IntakeLegend />
        <div className="divide-y divide-slate-200 dark:divide-slate-800">
          {keys.map((k) => (
            <IntakeRow key={k} nutrient={k} food={foodOf(back, k)} atLeast={floorOf(back, k)} supplement={day[k]!} forLimit={most[k]!} guide={back.guide} allergens={back.profile?.flaggedAllergens ?? []} averaged instead startOpen={keys.length <= OPEN_UP_TO} />
          ))}
        </div>
        <p className="text-xs text-slate-600 dark:text-slate-400">References and limits are EFSA’s, for healthy adults. If a doctor told you to take this, ask them before you stop.</p>
      </section>

      {error && <p role="alert" className="text-sm text-red-800 dark:text-red-300">That could not be saved. Nothing has been changed.</p>}
      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={onEdit} className={btn}>Change dose or amounts</button>
        <button type="button" onClick={() => run(putSupplement({ ...s, active: !s.active }))} className={btn}>{s.active ? 'I stopped taking it' : 'I take it again'}</button>
        {asking
          ? <button type="button" onClick={() => run(deleteSupplement(s.id), true)} className={`${btn} border-red-800 dark:border-red-300 text-red-800 dark:text-red-300`}>Yes, delete it</button>
          : <button type="button" onClick={() => setAsking(true)} className={btn}>Delete</button>}
      </div>
    </div>
  );
}
