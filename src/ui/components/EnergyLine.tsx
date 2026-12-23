import type { EnergyPart, EnergyScore } from '@/domain/healthScore';
import { bedText, hoursText } from '@/ui/format';
import { fmtAmount } from '@/ui/components/NutrientBar';

const muted = 'text-xs text-slate-600 dark:text-slate-400';

const PART: Record<EnergyPart['id'], { name: string; say: (n: number) => string }> = {
  length: { name: 'Time asleep', say: hoursText },
  depth: { name: 'Deep and REM sleep', say: hoursText },
  regular: { name: 'Bedtime near your usual', say: bedText },
  heart: { name: 'Heart rate at rest', say: (n) => String(Math.round(n)) },
  load: { name: 'How hard the day before was', say: fmtAmount },
};

/** The energy score on one line, and every figure it was made of behind it. */
export default function EnergyLine({ energy, startOpen = false }: { energy: EnergyScore; startOpen?: boolean }) {
  return (
    <details data-testid="energy-score" {...(startOpen ? { open: true } : {})}>
      <summary className="flex min-h-11 cursor-pointer items-baseline justify-between gap-3 border-t border-slate-200 py-3 text-sm dark:border-slate-800">
        <span>Energy score</span>
        <span><span className="figure text-lg">{energy.score}</span> of 100</span>
      </summary>
      <div className="space-y-2 pb-1">
        <ul className="space-y-1.5 text-sm">
          {energy.parts.map((p) => (
            <li key={p.id} className="flex items-baseline justify-between gap-3">
              <span>
                {PART[p.id].name}
                {p.now !== undefined && <span className={`block ${muted}`}>{`${PART[p.id].say(p.now)}${p.usual !== undefined ? `, usually ${PART[p.id].say(p.usual)}` : ''}`}</span>}
              </span>
              <span className="shrink-0 tabular-nums">{p.points === undefined ? <span className={muted}>{p.now === undefined ? 'not known' : 'needs a week of days'}</span> : `${p.points} of 100`}</span>
            </li>
          ))}
        </ul>
        <p className={muted}>
          Worked out by this app from your own readings. It is not Samsung&rsquo;s energy score, which Samsung does not share, and not a medical measure.
          Time asleep counts for most; the rest is held against your own last four weeks. What is not known is left out.
        </p>
      </div>
    </details>
  );
}
