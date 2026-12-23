import { useEffect, useState } from 'react';
import { MIN_DAYS, type Finding, type Findings } from '@/domain/findings';
import { loadDays, LOOK_BACK_DAYS, type Days } from '@/state/days';
import { workOutFindings } from '@/state/findings';
import { useToday } from '@/ui/useToday';
import ExperimentsCard from '@/ui/components/ExperimentsCard';
import { inOrder, outcome, pairName, sayValue, sentence, sideText, toldFromHigh } from '@/ui/findingText';

const muted = 'text-xs text-slate-600 dark:text-slate-400';
const fold = 'min-h-11 cursor-pointer py-3 text-sm';
const MAYBE_SHOWN = 8;

/** Links with the same cause at the same moment are one story: short nights, and everything that goes with them. */
function stories(found: readonly Finding[]): Finding[][] {
  const by = new Map<string, Finding[]>();
  for (const f of found) {
    const k = `${f.x.id}>${f.lag}`;
    by.set(k, [...(by.get(k) ?? []), f]);
  }
  return [...by.values()].map(inOrder);
}

/** The two sides of a link as bars from the same zero, the side the sentence is about first. */
function Compare({ f }: { f: Finding }) {
  const first = toldFromHigh(f) ? 'high' : 'low';
  const most = Math.max(Math.abs(f.low.mean), Math.abs(f.high.mean)) || 1;
  // A clock time or a weight change has no zero worth drawing a length from.
  const drawn = f.y.unit !== 'clock' && f.y.unit !== 'kg';
  return (
    <div className="space-y-1.5">
      <p className="text-sm font-medium">{`You ${outcome(f)}`}</p>
      {([first, first === 'high' ? 'low' : 'high'] as const).map((side, i) => (
        <div key={side}>
          <p className="flex items-baseline justify-between gap-3 text-sm">
            <span className={muted}>{sideText(f, side)}</span>
            <span className="shrink-0 font-semibold tabular-nums">{sayValue(f[side].mean, f.y.unit)}</span>
          </p>
          {drawn && (
            <div aria-hidden="true" className="mt-0.5 h-2 rounded bg-slate-200 dark:bg-slate-800">
              <div className={`h-full rounded ${i === 0 ? 'bg-sky-700 dark:bg-sky-500' : 'bg-slate-400 dark:bg-slate-500'}`} style={{ width: `${(Math.abs(f[side].mean) / most) * 100}%` }} />
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

function Story({ fs }: { fs: Finding[] }) {
  return (
    <article data-testid="finding" className="space-y-3 card">
      <h3 className="text-lg font-semibold leading-snug">{sentence(fs)}</h3>
      <Compare f={fs[0]!} />
      {fs.length > 1 && (
        <details>
          <summary className={fold}>{fs.length === 2 ? 'See the other figure' : `See the other ${fs.length - 1} figures`}</summary>
          <div className="space-y-4 pb-1">{fs.slice(1).map((f) => <Compare key={f.id} f={f} />)}</div>
        </details>
      )}
    </article>
  );
}

/** What in the person's own days goes together, how sure that is, and a way to test it. */
export default function Patterns({ now = () => new Date(), reloadToken = 0 }: { now?: () => Date; reloadToken?: number }) {
  const [days, setDays] = useState<Days | null>(null);
  const [found, setFound] = useState<Findings | null>(null);
  const [failed, setFailed] = useState(false);
  const today = useToday(now, () => undefined);

  useEffect(() => {
    let live = true;
    void (async () => {
      try {
        const d = await loadDays(now());
        if (live) setDays(d);
        const f = await workOutFindings(d);
        if (live) { setFound(f); setFailed(false); }
      } catch {
        if (live) { setFailed(true); setFound(null); }
      }
    })();
    return () => { live = false; };
  }, [reloadToken, today]); // eslint-disable-line react-hooks/exhaustive-deps

  const passed = found?.found.filter((f) => f.verdict === 'holds') ?? [];
  const holds = passed.filter((f) => !f.mayBe);
  const explained = passed.filter((f) => f.mayBe);
  const unsure = (found?.found.filter((f) => f.verdict === 'maybe') ?? []).sort((a, b) => Number(b.core) - Number(a.core));
  const maybe = unsure.slice(0, MAYBE_SHOWN);
  const none = found?.found.filter((f) => f.verdict === 'none' && f.core) ?? [];
  const waiting = [...(found?.waiting ?? [])].sort((a, b) => b.have / b.need - a.have / a.need);

  return (
    <main className="mx-auto min-h-screen w-full max-w-xl space-y-4 p-4">
      <h1>Patterns</h1>
      {failed && <p role="alert" className="text-sm">Your days could not be read, so no patterns are shown. Nothing has been lost. Close the app and open it again.</p>}
      {!failed && !found && <p role="status" className="text-sm text-slate-600 dark:text-slate-400">Comparing your days&hellip;</p>}

      {found && holds.length === 0 && (
        <section className="space-y-2 card">
          <h2 className="text-base font-semibold">{found.tried === 0 ? 'Not enough days yet' : 'Nothing holds up yet'}</h2>
          <p className="text-sm">
            {found.tried === 0
              ? `A comparison starts at ${MIN_DAYS} days with both sides known, for example your sleep and a whole day of food. Keep logging and it fills in by itself.`
              : `${found.tried} pairs were compared and none passed every check. More days make a real link easier to see.`}
          </p>
        </section>
      )}
      {holds.length > 0 && (
        <section aria-labelledby="holds-h" className="space-y-3">
          <div>
            <h2 id="holds-h" className="text-base font-semibold">These hold up</h2>
            <p className={muted}>They go together in your own days. That does not say one causes the other.</p>
          </div>
          {stories(holds).map((fs) => <Story key={fs[0]!.id} fs={fs} />)}
        </section>
      )}

      {/* After the findings are in, so its buttons do not move under a thumb. */}
      {days && (found || failed) && <ExperimentsCard days={days} now={now()} />}

      {found && (explained.length > 0 || maybe.length > 0 || none.length > 0 || waiting.length > 0) && (
        <section aria-label="Everything else that was looked at" className="divide-y divide-slate-200 py-1 card dark:divide-slate-800">
          {explained.length > 0 && (
            <details>
              <summary className={fold}>Probably the same thing</summary>
              <p className={`${muted} pb-2`}>These pass the checks too, but little of them is left once a stronger link is counted in.</p>
              <ul className="space-y-2 pb-3 text-sm">{stories(explained).map((fs) => <li key={fs[0]!.id}>{`${sentence(fs)} This may really be ${[...new Set(fs.map((f) => f.mayBe!.name))].join(' or ')}.`}</li>)}</ul>
            </details>
          )}
          {maybe.length > 0 && (
            <details>
              <summary className={fold}>Maybe, needs more days</summary>
              <p className={`${muted} pb-2`}>{`Do not act on these yet.${unsure.length > maybe.length ? ` These are ${maybe.length} of ${unsure.length}.` : ''} ${found.tried} pairs were compared, and luck alone makes about ${Math.max(1, Math.round(found.tried * 0.05))} of that many look linked.`}</p>
              <ul className="space-y-2 pb-3 text-sm">{maybe.map((f) => <li key={f.id}>{`${sentence([f]).slice(0, -1)}: ${sayValue(f[toldFromHigh(f) ? 'high' : 'low'].mean, f.y.unit)} against ${sayValue(f[toldFromHigh(f) ? 'low' : 'high'].mean, f.y.unit)}.`}</li>)}</ul>
            </details>
          )}
          {none.length > 0 && (
            <details>
              <summary className={fold}>Checked, no link seen</summary>
              <p className={`${muted} pb-2`}>Your days so far do not show these going together. A small link could still be hidden.</p>
              <ul className="space-y-1.5 pb-3 text-sm">{none.map((f) => <li key={f.id}>{`${pairName(f)}, ${f.days} ${f.lag === 'week' ? 'weeks' : 'days'}`}</li>)}</ul>
            </details>
          )}
          {waiting.length > 0 && (
            <details>
              <summary className={fold}>Waiting for more days</summary>
              <ul className="space-y-1.5 py-1 pb-3 text-sm">{waiting.map((w) => (
                <li key={`${w.x.id}>${w.y.id}>${w.lag}`} className="flex justify-between gap-3"><span>{pairName(w)}</span><span className={`${muted} shrink-0`}>{w.lopsided ? 'too few days one way' : `${w.have} of ${w.need} ${w.lag === 'week' ? 'weeks' : 'days'}`}</span></li>
              ))}</ul>
            </details>
          )}
        </section>
      )}

      <details className="card">
        <summary className="min-h-11 cursor-pointer py-2 text-sm">How a pattern is checked</summary>
        <div className="space-y-2 pb-1 text-sm">
          <p>{`Your phone compares every pair that makes sense in time over your last ${LOOK_BACK_DAYS} days: a night with the day after it, a day’s food with the night after it. Days logged by half are left out. Nothing is sent anywhere.`}</p>
          <p>To hold up, a link has to pass three checks. It is stronger than luck would give, counting how many pairs were tried and taking out what weekends and slow changes over time explain. It points the same way in the first and the second half of your days. And a small learning model that saw four fifths of your days guesses the others better when it knows about it.</p>
          <p>The check was tried on made-up diaries. Where nothing was linked, about 1 in 7 still showed a false link, so test one before you change your life for it. With 60 days it found nearly every strong link, half of the medium ones and one in six of the weak ones. With 180 days it found nearly all the medium ones and more than half of the weak ones.</p>
        </div>
      </details>
    </main>
  );
}
