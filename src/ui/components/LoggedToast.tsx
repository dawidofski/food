import { useEffect, useRef, useState } from 'react';
import { undoLogged, type Outcome } from '@/state/useEntryFlow';
import { CheckNotes } from '@/ui/screens/WarningGate';
import { fmtGrams } from '@/ui/format';
import { dayName, MEAL_NAME } from './PlacePicker';

/** Long enough to read a few foods and reach for Undo. This app's own choice. */
export const TOAST_MS = 12_000;

/**
 * What was just saved, with one tap to take it back.
 *
 * The sheet closes itself, so this is the person's check on what their words became: every food by its full name, with
 * its weight, never just "Saved". A check that could not run stays on screen until it is dismissed.
 */
export default function LoggedToast({ outcome, todayKey, onUndone, onDone }: {
  outcome: Outcome;
  todayKey: string;
  onUndone: () => void;
  onDone: () => void;
}) {
  const [state, setState] = useState<'saved' | 'undoing' | 'undone' | 'failed'>('saved');
  const done = useRef(onDone);
  done.current = onDone;
  const mustRead = outcome.failures.length > 0 || state === 'failed';
  useEffect(() => {
    if (mustRead || state === 'undoing') return undefined;
    const t = setTimeout(() => done.current(), state === 'undone' ? 3000 : TOAST_MS);
    return () => clearTimeout(t);
  }, [mustRead, state]);

  const logged = outcome.logged;
  const undo = () => {
    if (!logged) return;
    setState('undoing');
    undoLogged(logged).then(() => { setState('undone'); onUndone(); }, () => setState('failed'));
  };
  const where = logged
    ? ` to ${logged.dayKey === todayKey && !outcome.copied ? '' : `${dayName(logged.dayKey, todayKey)}, `}${logged.meal ? MEAL_NAME[logged.meal].toLowerCase() : 'the diary'}`
    : '';

  return (
    <div className="fixed inset-x-0 bottom-20 z-30 px-3 pr-20">
      <div role="status" data-testid="logged-toast" className="mx-auto max-w-xl rounded-xl bg-yolk-400 p-3 text-ink shadow-lg">
        {state === 'undone' ? (
          <p className="text-base">Taken back out.</p>
        ) : (
          <>
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="text-sm font-semibold">{`${outcome.copied ? 'Copied' : 'Added'}${where}`}</p>
                <ul className="text-sm">
                  {outcome.lines.map((l, i) => (
                    <li key={`${l.name}-${i}`}>{l.weightUnknown ? `${l.name}, ${l.count ?? 1} portion${(l.count ?? 1) === 1 ? '' : 's'}` : `${l.name}, ${fmtGrams(l.grams)}`}{l.source === 'ai' && `${l.kcal === undefined ? '' : `, ${Math.round(l.kcal)} kcal`}, AI estimate`}</li>
                  ))}
                </ul>
              </div>
              <div className="flex shrink-0 flex-col items-end">
                {logged && (
                  <button type="button" disabled={state === 'undoing'} onClick={undo} className="min-h-11 px-2 text-base font-semibold underline disabled:opacity-50">Undo</button>
                )}
                <button type="button" onClick={onDone} className="min-h-11 px-2 text-sm">Close</button>
              </div>
            </div>
            {state === 'failed' && <p role="alert" className="text-sm">That could not be undone. Open the entry in the diary to delete it.</p>}
            {outcome.failures.length > 0 && <div className="mt-2"><CheckNotes failures={outcome.failures} /></div>}
          </>
        )}
      </div>
    </div>
  );
}
