import { useMemo, useState } from 'react';
import { readSupplementPhoto } from '@/ai/deepseek';
import { fetchOffProduct } from '@/data/offApi';
import type { HsnProduct } from '@/data/hsnProducts';
import { searchHsn } from '@/domain/hsnSearch';
import type { Supplement } from '@/types/supplement';
import { PhotoReader } from '@/ui/components/LabelPhoto';
import SupplementForm, { type Draft } from '@/ui/components/SupplementForm';
import ScanBarcode, { defaultScanDeps, type ScanDeps } from '@/ui/screens/ScanBarcode';

const btn = 'min-h-12 w-full rounded-lg border border-slate-400 dark:border-slate-500 px-4 text-left text-base';
const CHECK = 'These are the amounts HSN printed when this list was made. Compare them with your packet: recipes change.';

// Looked up without being kept: a supplement must not turn up later as a food to log.
const scanDeps: ScanDeps = { ...defaultScanDeps, find: async (code) => {
  const r = await fetchOffProduct(code);
  return r.kind === 'found' ? { ...r, fromCache: false } : r;
} };

const fromHsn = (p: HsnProduct, barcode?: string): Draft => ({
  name: p.name, brand: 'HSN', unit: p.unit, usual: p.usual, amounts: p.amounts,
  ...(p.everyDays ? { everyDays: p.everyDays } : {}), ...(barcode ? { barcode } : {}),
});

type Step = { at: 'start' } | { at: 'scan' } | { at: 'pick'; barcode?: string; found?: string; why?: string } | { at: 'form'; draft: Draft; note?: string };

/** Adding a supplement: scan it, find it among HSN's, photograph the label, or type it. All of them end at the same form to check. */
export default function AddSupplement({ mine, deps = scanDeps, onSaved, onExisting, onClose }: { mine: readonly Supplement[]; deps?: ScanDeps; onSaved: (s: Supplement) => void; onExisting: (s: Supplement) => void; onClose: () => void }) {
  const [step, setStep] = useState<Step>({ at: 'start' });

  const scanned = (barcode: string, name: string | undefined, why?: string) => {
    const have = mine.find((s) => s.barcode === barcode);
    if (have) return onExisting(have);
    setStep({ at: 'pick', barcode, ...(name ? { found: name } : {}), ...(why ? { why } : {}) });
  };

  if (step.at === 'scan') {
    return <ScanBarcode deps={deps} onLog={() => undefined} onProduct={scanned} onClose={() => setStep({ at: 'start' })} onEnterManually={() => setStep({ at: 'form', draft: {} })} />;
  }
  if (step.at === 'form') {
    return (
      <section aria-labelledby="sp-check" className="space-y-3 rounded-xl border-2 border-slate-400 dark:border-slate-500 p-3">
        <h2 id="sp-check" className="text-lg font-semibold">Check and save</h2>
        <SupplementForm draft={step.draft} {...(step.note ? { note: step.note } : {})} onSaved={onSaved} onCancel={() => setStep({ at: 'start' })} />
      </section>
    );
  }
  const barcode = step.at === 'pick' ? step.barcode : undefined;
  const manual: Draft = { ...(barcode ? { barcode } : {}), ...(step.at === 'pick' && step.found ? { name: step.found } : {}) };
  const other = (
    <>
      <PhotoReader
        read={readSupplementPhoto}
        onRead={(l) => setStep((cur) => (cur !== step ? cur : { at: 'form', draft: { ...manual, ...(l.name ? { name: `${l.name[0]!.toUpperCase()}${l.name.slice(1)}` } : {}), usual: l.units, amounts: Object.fromEntries(Object.entries(l.amounts).map(([k, v]) => [k, v / l.units])) }, note: 'Read from your photo. Check every figure against the label before saving.' }))}
        button="Photograph the label"
        explains="The photo is sent to DeepSeek, which copies the printed amounts. You check every one before it is saved."
        unreadable="No amounts could be read in that photo. Photograph the table with the amounts per dose, or type them in."
      />
      <button type="button" onClick={() => setStep({ at: 'form', draft: manual })} className={btn}>Type it from the label</button>
    </>
  );
  return (
    <section aria-labelledby="sp-new" className="space-y-3 rounded-xl border-2 border-slate-400 dark:border-slate-500 p-3">
      <div className="flex items-center justify-between">
        <h2 id="sp-new" className="text-lg font-semibold">{step.at === 'pick' && barcode ? 'Which one is it?' : 'Add a supplement'}</h2>
        <button type="button" onClick={onClose} className="min-h-11 px-3 text-sm underline">Close</button>
      </div>
      {step.at === 'start' && (
        <>
          <button type="button" onClick={() => setStep({ at: 'scan' })} className="min-h-12 w-full rounded-lg bg-slate-900 dark:bg-slate-100 px-4 text-base font-medium text-white dark:text-slate-900">Scan the barcode</button>
          <HsnPicker onPick={(p) => setStep({ at: 'form', draft: fromHsn(p), note: CHECK })} />
          {other}
        </>
      )}
      {step.at === 'pick' && (
        <>
          <p className="text-sm">
            {step.why ?? (step.found ? `The barcode is “${step.found}”. Barcode data has no vitamin amounts, so choose the product to fill them in.` : 'That barcode is not in Open Food Facts. Choose the product here.')}
            {' The barcode is remembered with it.'}
          </p>
          <HsnPicker {...(step.found ? { suggest: step.found } : {})} onPick={(p) => setStep({ at: 'form', draft: fromHsn(p, barcode), note: CHECK })} />
          {other}
        </>
      )}
    </section>
  );
}

function HsnPicker({ suggest, onPick }: { suggest?: string; onPick: (p: HsnProduct) => void }) {
  const [q, setQ] = useState('');
  const list = useMemo(() => (q.trim() === '' ? (suggest ? searchHsn(suggest, { loose: true, limit: 5 }) : []) : searchHsn(q)), [q, suggest]);
  return (
    <div className="space-y-2">
      <label htmlFor="hsn-q" className="block text-sm font-medium">Find an HSN product</label>
      <input id="hsn-q" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="magnesium, omega 3, D3 4000…" className="min-h-12 w-full rounded-lg border border-slate-400 dark:border-slate-500 bg-white dark:bg-slate-950 px-3 text-base" />
      {list.length > 0 && (
        <ul aria-label="HSN products" className="max-h-72 space-y-1 overflow-y-auto">
          {list.map((p) => <li key={p.name}><button type="button" onClick={() => onPick(p)} className={btn}>{p.name}</button></li>)}
        </ul>
      )}
      {q.trim() !== '' && list.length === 0 && <p className="text-sm">Not in the list. Add it from its label instead.</p>}
    </div>
  );
}
