import { useEffect, useRef, useState } from 'react';
import { lsKey } from '@/data/db';
import { connectHealth, isConnected, openHealthSettings, readHealth, type HealthRead } from '@/state/healthApp';

const LATER = lsKey('healthApp.later');
const saidLater = (): boolean => {
  try {
    return localStorage.getItem(LATER) === '1';
  } catch {
    return false;
  }
};

export const HEALTH_SAYS = {
  missing: 'Health Connect is not available on this phone, so there is nothing to read.',
  update: 'Health Connect has to be installed or updated first. Open the Play Store, search for Health Connect, then try again.',
  refused: 'Nothing has been allowed yet, so nothing was read. In Health Connect, open App permissions, then Food Diary, and allow what you want here.',
  empty: 'Health Connect had nothing for the last 30 days. In Samsung Health open Settings, then Health Connect, and allow it to share.',
  noProfile: 'Your weight came through but has nowhere to go yet. Fill in your profile in Settings, and it is added the next time.',
  failed: 'Health Connect could not be read just now. What is already here has not changed.',
} as const;

/** What needs saying about a reading, or null when it simply worked. */
export function healthProblem(r: HealthRead): string | null {
  if (r.state === 'stored') return r.empty ? HEALTH_SAYS.empty : r.needsProfile ? HEALTH_SAYS.noProfile : null;
  return r.state === 'skipped' ? null : HEALTH_SAYS[r.state];
}

/**
 * In the Android app: reads Health Connect each time the app is opened or come back to, silently once it works. Until the
 * person has answered, it asks once whether to connect; after "Not now" that waits in Settings.
 */
export default function AppHealthPrompt({ onStored }: { onStored: () => void }) {
  const [ask, setAsk] = useState(() => !isConnected() && !saidLater());
  const [note, setNote] = useState<{ text: string; settings: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const stored = useRef(onStored);
  stored.current = onStored;

  /** One that comes back by itself is not said again until the app is opened anew. */
  const said = useRef(new Set<string>());
  const tell = (r: HealthRead, always: boolean) => {
    if (r.state === 'stored') stored.current();
    const text = healthProblem(r);
    if (text === null || (!always && said.current.has(text))) return;
    said.current.add(text);
    setNote({ text, settings: r.state === 'refused' });
  };

  useEffect(() => {
    const look = () => {
      if (document.visibilityState !== 'visible') return;
      if (isConnected()) setAsk(false);
      readHealth().then((r) => tell(r, false), () => undefined);
    };
    look();
    document.addEventListener('visibilitychange', look);
    return () => document.removeEventListener('visibilitychange', look);
  }, []);

  const connect = async () => {
    setBusy(true);
    try {
      const r = await connectHealth();
      setAsk(false);
      tell(r, true);
    } catch {
      setAsk(false);
      setNote({ text: HEALTH_SAYS.failed, settings: false });
    } finally {
      setBusy(false);
    }
  };

  if (!ask && note === null) return null;
  const btn = 'min-h-12 flex-1 rounded-xl border border-slate-900 dark:border-slate-100 px-4 text-base font-medium disabled:opacity-50';
  return (
    <div className="mx-auto w-full max-w-xl p-4 pb-0">
      <section data-testid="health-app" role="status" className="space-y-3 rounded-xl border-2 border-slate-900 dark:border-slate-100 p-4">
        {ask ? (
          <>
            <p className="text-base font-semibold">Show your Samsung Health figures here?</p>
            <p className="text-sm">Steps, sleep, walks, workouts, energy, heart rate and weight, read through Health Connect each time you open the app. They stay on this phone. Android asks next what you want to allow.</p>
            <div className="flex gap-2">
              <button type="button" disabled={busy} className={`${btn} bg-yolk-400 text-ink`} onClick={() => void connect()}>{busy ? 'Reading…' : 'Connect'}</button>
              <button
                type="button"
                disabled={busy}
                className={btn}
                onClick={() => {
                  try {
                    localStorage.setItem(LATER, '1');
                  } catch {
                    /* asked again next time */
                  }
                  setAsk(false);
                }}
              >
                Not now
              </button>
            </div>
          </>
        ) : (
          <>
            <p className="text-sm">{note!.text}</p>
            <div className="flex gap-2">
              {note!.settings && <button type="button" className={btn} onClick={() => void openHealthSettings().catch(() => undefined)}>Open Health Connect</button>}
              <button type="button" className={btn} onClick={() => setNote(null)}>Close</button>
            </div>
          </>
        )}
      </section>
    </div>
  );
}
