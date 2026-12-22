import { useState } from 'react';
import { amountText, type Picked } from '@/state/suggest';
import { fmtGrams } from '@/ui/format';

const COUNTS: { n: number; text: string }[] = [{ n: 0.5, text: '½' }, { n: 1, text: '1' }, { n: 2, text: '2' }, { n: 3, text: '3' }];

const near = (a: number, b: number): boolean => Math.abs(a - b) < 0.05;

/** The foods picked so far, each with its amount one tap away. What is on screen is what gets logged. */
export default function Plate({ items, onChange, onRemove }: {
  items: Picked[];
  onChange: (index: number, grams: number) => void;
  onRemove: (index: number) => void;
}) {
  return (
    <ul aria-label="On your plate" className="space-y-2">
      {items.map((p, i) => <PlateRow key={`${p.source}:${p.foodId}:${i}`} item={p} onGrams={(g) => onChange(i, g)} onRemove={() => onRemove(i)} />)}
    </ul>
  );
}

function PlateRow({ item, onGrams, onRemove }: { item: Picked; onGrams: (grams: number) => void; onRemove: () => void }) {
  /** What is in the weight box while it is being typed in; null means it shows the weight that counts. */
  const [typing, setTyping] = useState<string | null>(null);
  const shown = String(Math.round(item.grams * 10) / 10);
  return (
    <li data-testid="plate-item" className="rounded-xl border border-slate-300 dark:border-slate-700 p-3">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-base font-semibold">{item.name}</p>
          <p className="text-xs text-slate-600 dark:text-slate-400">
            {item.unweighed ? amountText(item, fmtGrams) : `${item.unit.label.replace(/^1 /, '1 × ')}${/\d g$/.test(item.unit.label) ? '' : ` is ${fmtGrams(item.unit.grams)}`}`}
          </p>
        </div>
        <button type="button" onClick={onRemove} aria-label={`Take ${item.name} off`} className="-mr-1 -mt-1 min-h-11 min-w-11 text-lg">✕</button>
      </div>
      <div className="mt-2 flex items-center gap-1">
        {COUNTS.map((c) => {
          const on = near(item.grams, c.n * item.unit.grams);
          return (
            <button
              key={c.n}
              type="button"
              aria-pressed={on}
              aria-label={`${c.text} of ${item.name}`}
              onClick={() => { setTyping(null); onGrams(c.n * item.unit.grams); }}
              className={`min-h-11 flex-1 rounded-lg border text-base ${on ? 'border-slate-900 dark:border-slate-100 bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900' : 'border-slate-300 dark:border-slate-700'}`}
            >
              {c.text}
            </button>
          );
        })}
        {!item.unweighed && <span className="flex items-center gap-1 text-sm">
          <input
            aria-label={`Grams of ${item.name}`}
            type="text"
            inputMode="decimal"
            value={typing ?? shown}
            onFocus={(e) => e.target.select()}
            onChange={(e) => {
              setTyping(e.target.value);
              const g = Number(e.target.value.replace(',', '.'));
              if (e.target.value.trim() !== '' && Number.isFinite(g) && g > 0 && g <= 5000) onGrams(g);
            }}
            onBlur={() => setTyping(null)}
            className="min-h-11 w-16 rounded-lg border border-slate-400 dark:border-slate-500 bg-white dark:bg-slate-950 px-2 text-right text-base"
          />
          g
        </span>}
      </div>
    </li>
  );
}
