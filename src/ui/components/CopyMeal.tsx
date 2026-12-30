import { useEffect, useRef, useState } from 'react';
import { localDayKey } from '@/domain/dayBoundary';
import { sameTags } from '@/domain/entryDetails';
import { mealFromClock } from '@/domain/meals';
import { useHoldUpdates } from '@/state/updates';
import { oneOutcome, useEntryFlow, type FlowDeps, type Outcome } from '@/state/useEntryFlow';
import type { DiaryEntry, MealSlot } from '@/types/diary';
import WarningGate from '@/ui/screens/WarningGate';
import { useAppBack } from '@/ui/useAppBack';
import PlacePicker, { dayName, MEAL_NAME } from './PlacePicker';

/**
 * Logs everything in one meal again on another day, or as another meal.
 *
 * Each entry stays an entry of its own and goes through the same checks as anything else logged, one after the other, so
 * a warning about that day still comes up. Mounted only while the panel is open.
 */
export default function CopyMeal({ entries, dayKey, todayKey, meal: from, deps, onCopied, onClose }: {
  entries: readonly DiaryEntry[];
  /** The day being copied from. */
  dayKey: string;
  todayKey: string;
  /** Absent for entries that were never put in a meal. */
  meal?: MealSlot;
  deps: FlowDeps;
  /** Told what reached the diary, as one outcome, so one Undo takes all of it back. */
  onCopied: (outcome: Outcome) => void;
  onClose: () => void;
}) {
  const [day, setDay] = useState(() => (dayKey === todayKey ? localDayKey(new Date(new Date(`${todayKey}T12:00:00`).getTime() - 24 * 3600 * 1000)) : todayKey));
  const [meal, setMeal] = useState<MealSlot>(() => from ?? mealFromClock(deps.now()));
  const [time, setTime] = useState<string | undefined>(undefined);
  /** What is being copied, fixed when it starts, and how far it has got. */
  const [run, setRun] = useState<{ list: readonly DiaryEntry[]; at: number } | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const current = run?.list[run.at];
  const flow = useEntryFlow(deps, { dayKey: day, meal, ...(time !== undefined ? { time } : {}), ...(current ? { tags: sameTags(current, meal) } : {}) });
  useHoldUpdates(run !== null);

  const added = useRef<Outcome[]>([]);
  const missed = useRef<string[]>([]);
  const seen = useRef<Outcome | null>(null);
  const tell = useRef(onCopied);
  tell.current = onCopied;
  const report = () => {
    const all = oneOutcome(added.current);
    added.current = [];
    if (all) tell.current(all);
  };
  // Left half-way, for another day or another tab: what was already copied is still said, with its Undo.
  useEffect(() => () => report(), []);

  const end = (problem?: string) => {
    const notes = [
      ...(problem !== undefined ? [problem] : []),
      ...(missed.current.length > 0 ? [`Not copied, because a food in it is not among your foods any more: ${missed.current.join(', ')}.`] : []),
    ];
    missed.current = [];
    setRun(null);
    report();
    if (notes.length > 0) setNote(notes.join(' '));
    else onClose();
  };
  const next = () => {
    if (run && run.at + 1 < run.list.length) setRun({ ...run, at: run.at + 1 });
    else end();
  };
  const stop = () => { flow.edit(); end(); };
  useAppBack(() => { if (run) stop(); else onClose(); });

  useEffect(() => {
    if (current) void flow.relog(current).catch(() => end('The rest could not be copied. Nothing else was saved.'));
  }, [run]); // eslint-disable-line react-hooks/exhaustive-deps

  const gateOpen = flow.stage === 'gate' || flow.stage === 'questions';
  useEffect(() => {
    if (!run) return;
    if (flow.outcome && flow.outcome !== seen.current) {
      seen.current = flow.outcome;
      if (flow.outcome.action === 'added') added.current.push(flow.outcome);
      next();
    } else if (flow.stage === 'needsHelp' && flow.dataMissing) {
      flow.edit();
      end('The food database could not be loaded, so the rest was not copied.');
    } else if (flow.stage === 'needsHelp') {
      missed.current.push(current?.rawText ?? '');
      flow.edit();
      next();
    } else if (flow.error && !gateOpen) {
      const why = flow.error;
      flow.edit();
      end(why);
    }
  }, [flow.outcome, flow.stage, flow.error]); // eslint-disable-line react-hooks/exhaustive-deps

  const where = `${dayName(day, todayKey)}, ${MEAL_NAME[meal].toLowerCase()}`;
  return (
    <section aria-label="Copy this meal" className="my-2 space-y-3 rounded-2xl bg-slate-100 p-3 dark:bg-slate-800">
      <PlacePicker
        id="copy" dayKey={day} meal={meal} time={time} todayKey={todayKey} now={deps.now}
        onDay={(d) => { if (d !== day) setTime(undefined); setDay(d); }} onMeal={setMeal} onTime={setTime}
      />
      {note !== null && <p role="alert" className="text-sm">{note}</p>}
      {run && !gateOpen && <p role="status" className="text-sm">{flow.asking ? 'DeepSeek is working out what is in it…' : 'Copying…'}</p>}
      <div className="flex gap-2">
        <button type="button" disabled={run !== null || entries.length === 0} onClick={() => { setNote(null); setRun({ list: entries, at: 0 }); }} className="min-h-12 flex-1 rounded-xl bg-yolk-400 px-4 text-base text-ink disabled:opacity-50">
          {`Copy to ${where}`}
        </button>
        <button type="button" onClick={() => { if (run) stop(); else onClose(); }} className="min-h-12 rounded-xl border border-slate-500 px-4 text-base">{run ? 'Stop' : 'Close'}</button>
      </div>
      {run && gateOpen && <WarningGate flow={flow} onStop={stop} />}
    </section>
  );
}
