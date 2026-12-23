import { useState, type PointerEvent } from 'react';
import type { Bar } from '@/domain/overview';

const day = (k: string, long = false): string =>
  new Date(`${k}T12:00:00`).toLocaleDateString('en-GB', long ? { weekday: 'short', day: 'numeric', month: 'short' } : { day: 'numeric', month: 'short' });
const span = (b: Bar): string => (b.from === b.to ? day(b.from, true) : `${day(b.from)} – ${day(b.to)}`);

/**
 * One figure over time, from a zero baseline, with the line to compare it with. Touching a bar says its day and amount;
 * the same figures are listed underneath. A day nothing is known for has a dot, never a bar of nothing.
 */
export default function DayBars({ bars, mark, markWord, say, label }: { bars: Bar[]; mark?: number; markWord?: string; say: (v: number) => string; label: string }) {
  const [at, setAt] = useState<number | null>(null);
  const top = Math.max(mark ?? 0, ...bars.map((b) => b.value ?? 0)) * 1.08 || 1;
  const words = (b: Bar): string => (b.value === undefined ? 'not known' : `${b.atLeast ? 'at least ' : ''}${say(b.value)}${b.from !== b.to ? ` a day, over ${b.days} ${b.days === 1 ? 'day' : 'days'}` : ''}`);
  const pick = (e: PointerEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    if (r.width > 0) setAt(Math.min(bars.length - 1, Math.max(0, Math.floor(((e.clientX - r.left) / r.width) * bars.length))));
  };
  const shown = at !== null ? bars[at] : undefined;
  return (
    <div>
      <p data-testid="bar-read" className="min-h-5 text-sm">
        {shown ? <><span className="font-semibold">{span(shown)}</span>{`: ${words(shown)}`}</> : <span className="text-xs text-slate-600 dark:text-slate-400">{`${mark !== undefined ? `The line is ${markWord} ${say(mark)}. ` : ''}Touch a bar for its figure.`}</span>}
      </p>
      <div role="img" aria-label={label} onPointerDown={pick} onPointerMove={pick} className="relative mt-1 flex h-36 touch-pan-y items-end gap-0.5 border-b border-slate-300 dark:border-slate-700">
        {bars.map((b, i) => (
          <div key={b.from} className="flex h-full min-w-0 flex-1 items-end justify-center">
            {b.value === undefined
              ? <span data-status="unknown" className="pb-0.5 text-xs leading-none text-slate-600 dark:text-slate-400">·</span>
              : <div data-status="value" className={`w-full max-w-6 rounded-t ${i === at ? 'bg-sky-900 dark:bg-sky-300' : 'bg-sky-700 dark:bg-sky-500'}`} style={{ height: `${Math.max(1, (b.value / top) * 100)}%` }} />}
          </div>
        ))}
        {mark !== undefined && <div className="pointer-events-none absolute inset-x-0 border-t-2 border-dashed border-slate-900/60 dark:border-slate-100/60" style={{ bottom: `${(mark / top) * 100}%` }} />}
      </div>
      <p aria-hidden="true" className="flex justify-between text-xs text-slate-600 dark:text-slate-400"><span>{day(bars[0]!.from)}</span><span>{day(bars[bars.length - 1]!.to)}</span></p>
      <details className="text-sm">
        <summary className="min-h-11 cursor-pointer py-2">As a list</summary>
        <ol className="pb-2">
          {[...bars].reverse().map((b) => (
            <li key={b.from} className="flex justify-between gap-2 border-b border-slate-200 dark:border-slate-800 py-1"><span>{span(b)}</span><span className="text-right">{words(b)}</span></li>
          ))}
        </ol>
      </details>
    </div>
  );
}
