import { useEffect, useRef, useState } from 'react';
import { localDayKey } from '@/domain/dayBoundary';
import { isApp } from '@/state/native';
import { applyHealthLink, hasHelper, isPaired, pairWith, takeHealthLink, type HealthLink } from '@/state/healthLink';

import AppHealthPrompt from './AppHealthPrompt';

type Say = { kind: 'ask'; link: HealthLink } | { kind: 'note'; text: string } | null;

const NO_PROFILE = 'Your weight came through but has nowhere to go yet. Fill in your profile in Settings, and it is added the next time.';
const NOTHING = 'Health Connect had nothing for the last 30 days. In Samsung Health open Settings, Health Connect, and allow it to share them.';

/** The figures from Samsung Health: read by the app itself on Android, received from the helper in a browser. */
export default function HealthLinkPrompt(p: { onStored: () => void }) {
  return isApp() ? <AppHealthPrompt {...p} /> : <LinkPrompt {...p} />;
}

/**
 * Receives what the helper app sends. Silent once connected and working; it speaks up only to ask the first time, or
 * when something did not arrive or could not be kept.
 */
function LinkPrompt({ onStored }: { onStored: () => void }) {
  const [say, setSay] = useState<Say>(null);
  const stored = useRef(onStored);
  stored.current = onStored;

  const keep = (link: HealthLink) => {
    applyHealthLink(link).then(
      ({ needsProfile }) => {
        const empty = link.days.length === 0 && link.weights.length === 0 && link.activities.length === 0;
        setSay(empty ? { kind: 'note', text: NOTHING } : needsProfile ? { kind: 'note', text: NO_PROFILE } : null);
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
  const btn = 'min-h-12 flex-1 rounded-xl border border-slate-900 dark:border-slate-100 px-4 text-base font-medium';
  return (
    <div className="mx-auto w-full max-w-xl p-4 pb-0">
      <section data-testid="health-link" role="status" className="space-y-3 rounded-xl border-2 border-slate-900 dark:border-slate-100 p-4">
        {say.kind === 'ask' ? (
          <>
            <p className="text-base font-semibold">Show your Samsung Health figures here?</p>
            <p className="text-sm">{`This link says it is from the Food Diary Health app${hasHelper() ? ', but not the one connected before. That is normal after installing it again' : ''}. Say yes only if you just opened that app yourself. It will not be asked again for this one.`}</p>
            <div className="flex gap-2">
              <button
                type="button"
                className={`${btn} bg-yolk-400 text-ink`}
                onClick={() => {
                  try {
                    pairWith(say.link.token);
                  } catch {
                    setSay({ kind: 'note', text: 'That could not be saved: this device is not allowing storage.' });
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
