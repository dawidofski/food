import { useEffect, useState } from 'react';
import { addDays, GOOD_DAYS, GOOD_SCORE, isGood, mondayOf, type Badge } from '@/domain/rewards';
import { LASTING } from '@/domain/score';
import { loadRewards, markSeen, type Rewards } from '@/state/rewards';
import { localDayKey } from '@/domain/dayBoundary';
import { PART_CHALLENGE } from '@/ui/scoreText';

const muted = 'text-xs text-slate-600 dark:text-slate-400';

/** Badges for a run or a best day: how far along is the best so far, not where things stand now. */
const BEST = new Set(['week', 'score90', 'protein5', 'produce3', 'salt5', 'fish2', 'goodmonth', 'steps', 'sleep5']);

/** What is stamped on each cap. */
const STAMP: Record<string, string> = {
  first: '1', week: '7', month: '30', hundred: '100', score90: '90', protein5: '5', fibre: '1', produce3: '3', salt5: '5', fish2: '2',
  goodweek: '5/7', goodmonth: '4', challenge: '1', challenge5: '5', steps: '10k', sleep5: '7h', record: 'kg', experiment: '14', weight: 'kg',
};
/** A bottle cap: 18 crimps round a circle. */
const CRIMPS = 18;
const CAP = `${Array.from({ length: CRIMPS * 2 }, (_, i) => {
  const a = (i / (CRIMPS * 2)) * 2 * Math.PI;
  const r = i % 2 === 0 ? 30 : 26.5;
  return `${i === 0 ? 'M' : 'L'} ${(32 + r * Math.cos(a)).toFixed(1)} ${(32 + r * Math.sin(a)).toFixed(1)}`;
}).join(' ')} Z`;

function Cap({ id, earned }: { id: string; earned: boolean }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 64 64" className="h-16 w-16">
      <path d={CAP} strokeWidth={earned ? 3 : 1.5} strokeLinejoin="round" className={earned ? 'fill-yolk-400 stroke-yolk-400' : 'fill-none stroke-slate-500'} {...(earned ? {} : { strokeDasharray: '3 3' })} />
      {earned && <circle cx={32} cy={32} r={21.5} fill="none" strokeWidth={1.5} className="stroke-ink" />}
      <text x={32} y={33} textAnchor="middle" dominantBaseline="middle" fontSize={(STAMP[id] ?? '').length > 2 ? 14 : 19} fontWeight={700} className={earned ? 'fill-ink' : 'fill-slate-600 dark:fill-slate-400'}>{STAMP[id]}</text>
    </svg>
  );
}

function BadgeTile({ b, fresh }: { b: Badge & { earned?: string }; fresh: boolean }) {
  const [have, need] = b.at;
  return (
    <li className="flex flex-col items-center text-center">
      <Cap id={b.id} earned={b.earned !== undefined} />
      <span className="mt-1 text-sm font-medium leading-tight">{b.name}</span>
      {fresh && <span className="text-xs font-semibold">New</span>}
      <span className={`${muted} leading-tight`}>{b.earned || need === 1 ? b.how : `${b.how}. ${BEST.has(b.id) ? 'Best so far: ' : ''}${have.toLocaleString('en-US')} of ${need.toLocaleString('en-US')}`}</span>
    </li>
  );
}

/** Level, the week, the challenge and the badges. Read again whenever the diary changes. */
export default function RewardsCard({ now, reloadToken = 0 }: { now: Date; reloadToken?: number }) {
  const today = localDayKey(now);
  const [r, setR] = useState<Rewards | null>(null);
  /** Kept from the first look, because looking is what makes them no longer new. */
  const [fresh, setFresh] = useState<string[]>([]);
  useEffect(() => {
    let live = true;
    loadRewards(now).then((x) => {
      if (!live) return;
      setR(x);
      setFresh((f) => [...new Set([...f, ...x.fresh.badges.map((b) => b.id)])]);
      markSeen(x);
    }, () => undefined);
    return () => { live = false; };
  }, [reloadToken, today]); // eslint-disable-line react-hooks/exhaustive-deps
  // Its place is kept while it loads, so the page under it does not jump.
  if (!r) return <div aria-hidden="true" className="h-80 card" />;

  const monday = mondayOf(today);
  const byKey = new Map(r.days.map((d) => [d.key, d]));
  const week = Array.from({ length: 7 }, (_, i) => addDays(monday, i));
  const got = r.badges.filter((b) => b.earned).sort((a, b) => Number(fresh.includes(b.id)) - Number(fresh.includes(a.id)) || (a.earned! < b.earned! ? 1 : -1));
  const ahead = r.badges.filter((b) => !b.earned).sort((a, b) => b.at[0] / b.at[1] - a.at[0] / a.at[1]);
  const c = r.challenge;
  const shown = Math.max(3, got.filter((b) => fresh.includes(b.id)).length);
  return (
    <section aria-labelledby="rewards-h" data-testid="rewards" className="space-y-4 card">
      <div>
        <div className="flex items-baseline justify-between gap-3">
          <h2 id="rewards-h" className="figure text-2xl">{`Level ${r.level.level}`}</h2>
          <p className={muted}>{`${(r.level.size - r.level.into).toLocaleString('en-US')} points to level ${r.level.level + 1}`}</p>
        </div>
        <div aria-hidden="true" className="mt-2 h-2.5 overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800"><div className="h-full rounded-full bg-yolk-400" style={{ width: `${(r.level.into / r.level.size) * 100}%` }} /></div>
      </div>

      <div className="space-y-2">
        <p className="flex items-baseline justify-between gap-3 text-sm">
          <span className="font-medium">{r.streak.now >= GOOD_DAYS ? `${r.streak.now} good days this week` : `${r.streak.now} of ${GOOD_DAYS} good days this week`}</span>
          <span className={`${muted} shrink-0`}>{r.streak.weeks > 1 ? `${r.streak.weeks} good weeks in a row` : ''}</span>
        </p>
        <ol className="grid grid-cols-7 gap-1.5">
          {week.map((k) => {
            const d = byKey.get(k);
            const good = d !== undefined && isGood(d);
            const name = new Date(`${k}T12:00:00`).toLocaleDateString('en-GB', { weekday: 'short' });
            return (
              <li key={k} className="text-center text-xs">
                <span aria-hidden="true" className={`figure flex h-9 items-center justify-center rounded-lg text-sm ${good ? 'bg-yolk-400 text-ink' : k > today ? 'bg-slate-100 dark:bg-slate-800' : 'border border-slate-500'}`}>{d?.score ?? d?.soFar ?? ''}</span>
                <span aria-hidden="true">{name}</span>
                <span className="sr-only">{`${name}: ${d?.soFar !== undefined ? `${d.soFar} so far` : d?.score === undefined ? 'no score' : `${d.score}${good ? ', a good day' : ''}`}`}</span>
              </li>
            );
          })}
        </ol>
      </div>

      {c && (
        <div data-testid="challenge" className="space-y-1.5">
          <p className="text-sm font-medium">{c.won ? 'This week’s challenge is won' : 'This week’s challenge'}</p>
          <p className="flex items-baseline justify-between gap-3 text-sm"><span>{`${PART_CHALLENGE[c.part]} on ${c.need} days`}</span><span className="shrink-0 tabular-nums">{`${Math.min(c.done, c.need)} of ${c.need}`}</span></p>
          <div aria-hidden="true" className="h-2 overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800"><div className="h-full rounded-full bg-sky-700 dark:bg-sky-500" style={{ width: `${Math.min(1, c.done / c.need) * 100}%` }} /></div>
          {!c.won && !LASTING.includes(c.part) && <p className={muted}>A day counts once it is over, and only with about enough eaten.</p>}
        </div>
      )}

      {got.length > 0 && <ul aria-label="Badges you have" className="grid grid-cols-3 gap-x-2 gap-y-4">{got.slice(0, shown).map((b) => <BadgeTile key={b.id} b={b} fresh={fresh.includes(b.id)} />)}</ul>}
      <details>
        <summary className="min-h-11 cursor-pointer py-3 text-sm">{`All badges, ${got.length} of ${r.badges.length}`}</summary>
        <ul aria-label="All badges" className="grid grid-cols-3 gap-x-2 gap-y-4 pb-2">{[...got.slice(shown), ...ahead].map((b) => <BadgeTile key={b.id} b={b} fresh={fresh.includes(b.id)} />)}</ul>
      </details>
      <details>
        <summary className="min-h-11 cursor-pointer py-3 text-sm">How points work</summary>
        <div className="space-y-2 pb-1 text-sm">
          <p>A whole day logged gives 30 points whatever you ate, plus its score out of 100 once the day is over. It counts as whole from half of the calories you use in a day; with less it gives 10, and a challenge won gives 100.</p>
          <p>{`A good day has a food score of ${GOOD_SCORE} or more. ${GOOD_DAYS} of them keep your week, so a bad day or two costs nothing. Eating far less than your target scores lower, not higher.`}</p>
        </div>
      </details>
    </section>
  );
}
