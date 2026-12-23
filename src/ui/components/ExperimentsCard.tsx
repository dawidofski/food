import { useId, useState } from 'react';
import { lastNDayKeys, localDayKey } from '@/domain/dayBoundary';
import { dayNumber } from '@/domain/dayTable';
import { BEFORE_DAYS, beforeOf, EXPERIMENT_DAYS, lagOf, MIN_SIDE, progressOf, resultOf, RULES, watchable, type Experiment, type Rule } from '@/domain/experiments';
import { THINGS, type Thing } from '@/domain/findings';
import { addDays } from '@/domain/rewards';
import type { Days } from '@/state/days';
import { getExperiments, saveExperiments } from '@/state/experiments';
import { sayValue } from '@/ui/findingText';
import { fmtDay } from '@/ui/format';

const muted = 'text-xs text-slate-600 dark:text-slate-400';
const field = 'min-h-12 w-full rounded-xl border border-slate-500 bg-white px-3 dark:bg-slate-950';
const ruleOf = (e: Experiment): Rule => RULES.find((r) => r.id === e.rule)!;
const thingOf = (id: string): Thing => THINGS.find((t) => t.id === id)!;
const day = (key: string): string => fmtDay(`${key}T12:00:00`);
const cap = (s: string): string => `${s[0]!.toUpperCase()}${s.slice(1)}`;

/** "hunger the day after": when the thing watched is read. */
const watched = (r: Rule, id: string): string => `${thingOf(id).name}${lagOf(r, id) === 0 ? '' : thingOf(id).group === 'night' ? ' that night' : ' the day after'}`;

/** Kept most days without trying, so there would be nothing to compare. */
const already = (b: { kept: number; known: number }): boolean => b.known >= MIN_SIDE && b.kept / b.known >= 0.7;

function Outcome({ e, days, today }: { e: Experiment; days: Days; today: string }) {
  const r = resultOf(e, days.all);
  const y = thingOf(e.watch);
  const name = <p className="font-medium">{`${ruleOf(e).name}, from ${day(e.start)}`}</p>;
  if (r.kind === 'too-few') {
    const { unknown } = progressOf(e, days.all, today);
    return <li data-testid="experiment-result" className="space-y-1 py-3">{name}<p className="text-sm">{`Too few days to judge. Each side needs ${MIN_SIDE} with ${y.name} known: there were ${r.during} where you kept to it and ${r.before} before.${unknown > 0 ? ` For ${unknown} of the ${EXPERIMENT_DAYS} days it is not known whether you kept to it.` : ''}`}</p></li>;
  }
  const after = lagOf(ruleOf(e), e.watch) === 1;
  const unit = after && y.group === 'night' ? 'nights' : 'days';
  return (
    <li data-testid="experiment-result" className="space-y-1 py-3">
      {name}
      <p className="text-sm">{`${cap(y.name)}: ${sayValue(r.during, y.unit)} ${after ? `on the ${r.duringDays} ${unit} after a day you kept to it` : `on the ${r.duringDays} days you kept to it`}, ${sayValue(r.before, y.unit)} on ${r.beforeDays} ${unit} before the experiment.`}</p>
      <p className="text-sm">{r.drifting ? `${cap(y.name)} was already changing in the weeks before you began, so this cannot tell what your change did.` : r.clear ? 'That is more than chance usually gives. Your change may be the reason, or something else that changed in the same weeks.' : 'That could easily be chance, so it shows no clear difference.'}</p>
    </li>
  );
}

/** One change, kept for two weeks, then compared with the weeks before it. */
export default function ExperimentsCard({ days, now }: { days: Days; now: Date }) {
  const id = useId();
  const today = localDayKey(now);
  const [list, setList] = useState<Experiment[]>(getExperiments);
  /** The first one that would change something. */
  const [start] = useState(() => RULES.find((r) => !already(beforeOf(r, r.first, days.rows, today))) ?? RULES[0]!);
  const [ruleId, setRuleId] = useState(start.id);
  const [watch, setWatch] = useState(start.first);
  const [note, setNote] = useState<string | null>(null);
  const rule = RULES.find((r) => r.id === ruleId)!;

  const save = (next: Experiment[]): void => {
    try { saveExperiments(next); setList(next); setNote(null); } catch { setNote('The experiment could not be saved. Free some space on the phone and try again.'); }
  };
  const running = list.find((e) => !e.stoppedOn && !progressOf(e, days.rows, today).over);
  const done = list.filter((e) => !e.stoppedOn && e !== running).reverse();
  const before = beforeOf(rule, watch, days.rows, today);

  return (
    <section aria-labelledby={`${id}-h`} data-testid="experiments" className="space-y-3 card">
      <h2 id={`${id}-h`} className="text-base font-semibold">{running ? 'Your experiment' : 'Test it yourself'}</h2>
      {running ? <Running e={running} days={days} today={today} onStop={() => save(list.map((x) => (x === running ? { ...x, stoppedOn: today } : x)))} /> : (
        <form className="space-y-3" onSubmit={(ev) => { ev.preventDefault(); save([...list, { id: crypto.randomUUID(), rule: rule.id, watch, start: addDays(today, 1) }]); }}>
          <p className="text-sm">{`Change one thing for ${EXPERIMENT_DAYS} days and see what it does. What you log and what your watch records show whether you kept to it.`}</p>
          <label className="block space-y-1 text-sm"><span>What you change</span>
            <select className={field} value={ruleId} onChange={(e) => { const r = RULES.find((x) => x.id === e.target.value)!; setRuleId(r.id); setWatch(r.first); }}>
              {RULES.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
            </select>
          </label>
          <label className="block space-y-1 text-sm"><span>What you watch</span>
            <select className={field} value={watch} onChange={(e) => setWatch(e.target.value)}>
              {watchable(rule).map((t) => <option key={t.id} value={t.id}>{cap(watched(rule, t.id))}</option>)}
            </select>
          </label>
          {before.known < MIN_SIDE && <p className="text-sm">{`${cap(thingOf(rule.x).name)} was known on only ${before.known} of the last ${BEFORE_DAYS} days. Without it there is no telling whether you keep to this, and the experiment ends without a result.`}</p>}
          {before.watched < MIN_SIDE && <p className="text-sm">{`There ${before.watched === 1 ? 'is' : 'are'} only ${before.watched} of the last ${BEFORE_DAYS} days with ${thingOf(watch).name} known, and ${MIN_SIDE} are needed to compare with. You can start, but it may not be possible to judge.`}</p>}
          {already(before) && <p className="text-sm">{`You already did this on ${before.kept} of ${before.known} days, so little would change. Another one tells you more.`}</p>}
          <button type="submit" className="min-h-12 w-full rounded-xl bg-yolk-400 px-4 text-ink">Start tomorrow</button>
        </form>
      )}
      {note && <p role="alert" className="text-sm text-red-800 dark:text-red-300">{note}</p>}
      {done.length > 0 && <ul aria-label="Finished experiments" className="divide-y divide-slate-200 border-t border-slate-200 dark:divide-slate-800 dark:border-slate-800">{done.map((e) => <Outcome key={e.id} e={e} days={days} today={today} />)}</ul>}
    </section>
  );
}

function Running({ e, days, today, onStop }: { e: Experiment; days: Days; today: string; onStop: () => void }) {
  const [sure, setSure] = useState(false);
  const p = progressOf(e, days.rows, today);
  const from = dayNumber(e.start);
  const kept = ruleOf(e).kept;
  const value = new Map(days.rows.map((r) => [r.day, r.v[ruleOf(e).x]]));
  const cells = lastNDayKeys(new Date(`${addDays(e.start, EXPERIMENT_DAYS - 1)}T12:00:00`), EXPERIMENT_DAYS);
  return (
    <div className="space-y-3">
      <p className="text-lg font-semibold leading-snug">{ruleOf(e).name}</p>
      <div aria-hidden="true" className="grid grid-cols-[repeat(14,minmax(0,1fr))] gap-1">
        {cells.map((k, i) => {
          const v = k < today ? value.get(from + i) : undefined;
          return <span key={k} className={`h-6 rounded ${v === undefined ? (k < today ? 'border border-dashed border-slate-500' : 'bg-slate-200 dark:bg-slate-800') : kept(v) ? 'bg-sky-700 dark:bg-sky-500' : 'border-2 border-slate-500'}`} />;
        })}
      </div>
      <p className="text-sm">
        {today < e.start ? `Starts on ${day(e.start)}.`
          : p.gone === 0 ? `Today is the first of ${EXPERIMENT_DAYS} days.`
            : `${p.gone} of ${EXPERIMENT_DAYS} days gone. You kept to it on ${p.kept}${p.unknown > 0 ? `; ${p.unknown} ${p.unknown === 1 ? 'is' : 'are'} not known` : ''}.`}
        {` It watches ${watched(ruleOf(e), e.watch)}, and the result comes on ${day(addDays(e.start, EXPERIMENT_DAYS + 1))}.`}
      </p>
      {sure ? (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span>Stop without a result?</span>
          <button type="button" onClick={onStop} className="min-h-11 rounded-xl border border-slate-500 px-4">Stop it</button>
          <button type="button" onClick={() => setSure(false)} className="min-h-11 px-3 underline">Keep going</button>
        </div>
      ) : <button type="button" onClick={() => setSure(true)} className={`min-h-11 underline ${muted}`}>Stop this experiment</button>}
    </div>
  );
}
