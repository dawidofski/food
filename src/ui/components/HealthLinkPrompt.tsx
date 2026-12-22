import { useEffect, useRef, useState } from 'react';
import { localDayKey } from '@/domain/dayBoundary';
import { applyHealthLink, isPaired, pairWith, takeHealthLink, type HealthLink } from '@/state/healthLink';

type Say = { kind: 'ask'; link: HealthLink } | { kind: 'note'; text: string } | null;

const NOTHING = 'Health Connect had no steps, sleep or weight for the last 30 days. In Samsung Health open Settings, Health Connect, and allow it to share them.';

/**
 * Receives what the helper app sends. Silent once connected and working; it speaks up only to ask the first time, or
 * when nothing arrived or it could not be kept.
 */
export default function HealthLinkPrompt({ onStored }: { onStored: () => void }) {
  const [say, setSay] = useState<Say>(null);
  const stored = useRef(onStored);
  stored.current = onStored;

  const keep = (link: HealthLink) => {
    applyHealthLink(link).then(
      () => {
        setSay(link.days.length === 0 && link.weights.length === 0 ? { kind: 'note', text: NOTHING } : null);
        stored.current();
      },
      () => setSay({ kind: 'note', text: 'What came from Health Connect could not be saved. Nothing else has changed.' }),
    );
  };

  useEffect(() => {
    const look = () => {
      const link = takeHealthLink(localDayKey(new Date()));
      if (!link) return;
      if (isPaired(link.token)) keep(link);
      else setSay({ kind: 'ask', link });
    };
    look();
    // When the app is already open, the helper's address changes only the part after the #.
    window.addEventListener('hashchange', look);
    return () => window.removeEventListener('hashchange', look);
  }, []);

  if (say === null) return null;
  const btn = 'min-h-12 flex-1 rounded-lg border border-slate-900 dark:border-slate-100 px-4 text-base font-medium';
  return (
    <div className="mx-auto w-full max-w-xl p-4 pb-0">
      <section data-testid="health-link" role="status" className="space-y-3 rounded-xl border-2 border-slate-900 dark:border-slate-100 p-4">
        {say.kind === 'ask' ? (
          <>
            <p className="text-base font-semibold">Take in steps, sleep and weight from Health Connect?</p>
            <p className="text-sm">The Food Diary Health helper on this phone sent them. Say yes only if you installed it and just opened it. After this it will not ask again.</p>
            <div className="flex gap-2">
              <button
                type="button"
                className={`${btn} bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900`}
                onClick={() => {
                  try {
                    pairWith(say.link.token);
                  } catch {
                    setSay({ kind: 'note', text: 'That could not be saved: this browser is not allowing local storage.' });
                    return;
                  }
                  keep(say.link);
                }}
              >
                Yes
              </button>
              <button type="button" className={btn} onClick={() => setSay(null)}>No</button>
            </div>
          </>
        ) : (
          <>
            <p className="text-sm">{say.text}</p>
            <button type="button" className={btn} onClick={() => setSay(null)}>Close</button>
          </>
        )}
      </section>
    </div>
  );
}
