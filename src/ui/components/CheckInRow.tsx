import { useEffect, useState } from 'react';
import type { CheckIn } from '@/domain/dayTable';
import { getCheckIns, setCheckIn } from '@/state/checkIns';

const ASK: { id: keyof CheckIn; name: string; low: string; high: string }[] = [
  { id: 'energy', name: 'Energy', low: 'tired', high: 'energetic' },
  { id: 'hunger', name: 'Hunger', low: 'satisfied', high: 'hungry' },
];

/** How the day felt, one tap each and never required. Tapping the same answer again takes it back. */
export default function CheckInRow({ dayKey }: { dayKey: string }) {
  const [c, setC] = useState<CheckIn>(() => getCheckIns()[dayKey] ?? {});
  const [failed, setFailed] = useState(false);
  useEffect(() => { setC(getCheckIns()[dayKey] ?? {}); setFailed(false); }, [dayKey]);

  const tap = (id: keyof CheckIn, n: number): void => {
    const next = { ...c };
    if (next[id] === n) delete next[id];
    else next[id] = n;
    try { setCheckIn(dayKey, next); setC(next); setFailed(false); } catch { setFailed(true); }
  };
  return (
    <section aria-label="How the day felt" className="space-y-2 pb-2">
      {ASK.map((a) => (
        <div key={a.id} role="group" aria-label={`${a.name}, from 1 ${a.low} to 5 ${a.high}`} className="flex items-center justify-between gap-2">
          <span className="min-w-0 text-sm">{a.name}<span className="block text-xs text-slate-600 dark:text-slate-400">{`${a.low} to ${a.high}`}</span></span>
          <span className="flex shrink-0 gap-1">
            {[1, 2, 3, 4, 5].map((n) => (
              <button key={n} type="button" aria-label={`${a.name} ${n} of 5`} aria-pressed={c[a.id] === n} onClick={() => tap(a.id, n)} className={`h-11 w-11 rounded-full border text-sm tabular-nums ${c[a.id] === n ? 'border-ink bg-ink font-semibold text-white dark:border-slate-100 dark:bg-slate-100 dark:text-ink' : 'border-slate-500'}`}>{n}</button>
            ))}
          </span>
        </div>
      ))}
      {failed && <p role="alert" className="text-sm">That could not be saved. Free some space on the phone and try again.</p>}
    </section>
  );
}
