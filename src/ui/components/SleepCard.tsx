import type { DayHealth } from '@/state/dayHealth';
import { whyNoSleep } from '@/state/healthLink';
import { isApp } from '@/state/native';
import EnergyLine from '@/ui/components/EnergyLine';
import NoSleep from '@/ui/components/NoSleep';
import { bedText, clockText, hoursText } from '@/ui/format';

const STAGES = [
  { key: 'deepMinutes', name: 'Deep', color: 'var(--deep)' },
  { key: 'lightMinutes', name: 'Light', color: 'var(--light)' },
  { key: 'remMinutes', name: 'REM', color: 'var(--rem)' },
  { key: 'awakeMinutes', name: 'Awake', color: 'var(--awake)' },
] as const;

/**
 * The night that ended on the day: how long, from when to when, in which stages, and the energy it left. Without one, the
 * app says why for today, when it is given `onRead`.
 */
export default function SleepCard({ health, onRead }: { health: DayHealth; onRead?: () => void }) {
  const d = health.day;
  const slept = d?.sleepMinutes;
  if (slept === undefined && d?.sleepScore === undefined) {
    if (!onRead || !isApp() || whyNoSleep() === null) return null;
    return (
      <section aria-labelledby="sleep-h" data-testid="sleep" className="space-y-3 card">
        <h2 id="sleep-h" className="text-base font-semibold">Sleep</h2>
        <NoSleep onRead={onRead} />
      </section>
    );
  }
  const stages = STAGES.flatMap((s) => (d?.[s.key] === undefined ? [] : [{ ...s, minutes: d[s.key]! }]));
  const all = stages.reduce((n, s) => n + s.minutes, 0);
  return (
    <section aria-labelledby="sleep-h" data-testid="sleep" className="space-y-3 card">
      <div className="flex items-baseline justify-between gap-3">
        <h2 id="sleep-h" className="text-base font-semibold">Sleep</h2>
        {d?.bedAt !== undefined && d.wakeAt !== undefined && <span data-testid="sleep-times" className="text-sm tabular-nums">{`${bedText(d.bedAt)} to ${clockText(d.wakeAt)}`}</span>}
      </div>
      {slept !== undefined && <p className="figure text-3xl leading-none">{hoursText(slept)}</p>}
      {slept === undefined && d?.sleepScore !== undefined && <p className="text-sm">{`Samsung Health scored this night ${Math.round(d.sleepScore)} of 100 and shared no hours.`}</p>}
      {all > 0 && (
        <div data-testid="sleep-stages" className="space-y-2">
          <div aria-hidden="true" className="flex h-4 gap-0.5 overflow-hidden rounded">
            {stages.filter((s) => s.minutes > 0).map((s) => <span key={s.key} style={{ width: `${(s.minutes / all) * 100}%`, background: s.color }} />)}
          </div>
          <dl className="grid grid-cols-4 gap-2 text-sm">
            {stages.map((s) => (
              <div key={s.key}>
                <dt className="flex items-center gap-1 text-xs text-slate-600 dark:text-slate-400"><span aria-hidden="true" className="h-2 w-2 rounded-full" style={{ background: s.color }} />{s.name}</dt>
                <dd className="font-semibold tabular-nums">{hoursText(s.minutes).replace(' min', ' m')}</dd>
              </div>
            ))}
          </dl>
        </div>
      )}
      {health.energy && <EnergyLine energy={health.energy} />}
    </section>
  );
}
