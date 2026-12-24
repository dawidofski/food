import { useState } from 'react';
import { connectHealth, openHealthSettings, readHealth } from '@/state/healthApp';
import { refusedKinds, whyNoSleep } from '@/state/healthLink';
import { HEALTH_SAYS, healthProblem } from './AppHealthPrompt';

const btn = 'min-h-12 rounded-xl border border-slate-500 px-4 text-sm disabled:opacity-50';

/** In the Android app, when a night is missing: which of the three reasons it is, and what to do about it. */
export default function NoSleep({ onRead }: { onRead: () => void }) {
  const [busy, setBusy] = useState(false);
  const [say, setSay] = useState<string | null>(null);
  const why = whyNoSleep();
  if (why === null) return null;

  const run = async (what: () => Promise<string | null>) => {
    setBusy(true);
    setSay(null);
    try {
      setSay(await what());
      onRead();
    } catch {
      setSay(HEALTH_SAYS.failed);
    } finally {
      setBusy(false);
    }
  };
  const allow = () => run(async () => {
    const r = await connectHealth();
    // Android stops showing its question after two times no. Its own page is then the only way.
    if (r.state === 'refused' || (r.state === 'stored' && refusedKinds().includes('sleep'))) {
      await openHealthSettings();
      return 'Switch on Sleep for Food Diary there, come back, then press Check again.';
    }
    return healthProblem(r);
  });
  const again = () => run(async () => {
    const r = await readHealth(true);
    return healthProblem(r) ?? 'Read again just now.';
  });

  return (
    <div data-testid="no-sleep" className="space-y-3 text-sm">
      {why === 'refused' && <p>Food Diary is not allowed to read your sleep yet.</p>}
      {why === 'none' && (
        <>
          <p>Food Diary may read your sleep, but Health Connect holds none for the last 30 days. Samsung Health has to pass it on first:</p>
          <ol className="list-decimal space-y-1 pl-5">
            <li>In Samsung Health open Settings, Health Connect, App permissions, Samsung Health.</li>
            <li>Switch on Sleep, both reading and writing.</li>
            <li>Go back to the first page of Samsung Health and pull it down to refresh.</li>
            <li>Come back here and press Check again.</li>
          </ol>
        </>
      )}
      {why === 'earlier' && <p>This night has not come through yet. Open Samsung Health, pull its first page down to refresh, then check again.</p>}
      <div className="flex flex-wrap gap-2">
        {why === 'refused' && <button type="button" disabled={busy} className={`${btn} bg-yolk-400 font-semibold text-ink`} onClick={() => void allow()}>Allow sleep</button>}
        <button type="button" disabled={busy} className={btn} onClick={() => void again()}>{busy ? 'Reading…' : 'Check again'}</button>
      </div>
      {say && <p role="status">{say}</p>}
    </div>
  );
}
