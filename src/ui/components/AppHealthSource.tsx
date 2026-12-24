import { useState } from 'react';
import { connectHealth, disconnectHealth, isConnected, openHealthSettings, readHealth, type HealthRead } from '@/state/healthApp';
import { lastHealthLink, refusedKinds, whyNoSleep } from '@/state/healthLink';
import { HEALTH_SAYS, healthProblem } from './AppHealthPrompt';
import NoSleep from './NoSleep';

const NAME: Record<string, string> = { heart: 'heart rate', energy: 'energy burned', exercise: 'walks and workouts', body: 'body measurements' };
const btn = 'min-h-12 rounded-xl border border-slate-500 px-4 text-sm disabled:opacity-50';

/** Samsung Health in the Android app's Settings: what was last read, reading now, and connecting again. */
export default function AppHealthSource({ onChanged }: { onChanged: () => void }) {
  const [busy, setBusy] = useState(false);
  const [say, setSay] = useState<{ ok: boolean; text: string } | null>(null);
  const connected = isConnected();
  const last = lastHealthLink();
  const refused = refusedKinds().map((k) => NAME[k] ?? k);
  const read = last ? `Last read ${new Date(last).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}. ` : '';

  const run = async (what: () => Promise<HealthRead>) => {
    setBusy(true);
    setSay(null);
    try {
      const r = await what();
      const problem = healthProblem(r);
      setSay(problem === null ? { ok: true, text: 'Read just now.' } : { ok: false, text: problem });
      if (r.state === 'stored') onChanged();
    } catch {
      setSay({ ok: false, text: HEALTH_SAYS.failed });
    } finally {
      setBusy(false);
    }
  };

  return (
    <section aria-labelledby="hc-h" className="space-y-3 card">
      <h3 id="hc-h" className="text-base font-semibold">Samsung Health</h3>
      {connected ? (
        <>
          <p className="text-sm">{`Connected. ${read}What is new comes in each time you open the app.`}</p>
          {refused.length > 0 && <p data-testid="refused-kinds" className="text-sm">{`Not allowed yet: ${refused.join(', ')}.`}</p>}
          {whyNoSleep() === 'none' && <NoSleep onRead={onChanged} />}
          <div className="flex flex-wrap gap-2">
            <button type="button" disabled={busy} className={btn} onClick={() => void run(() => readHealth(true))}>{busy ? 'Reading…' : 'Read now'}</button>
            <button type="button" disabled={busy} className={btn} onClick={() => void run(connectHealth)}>Reconnect</button>
            <button type="button" className={btn} onClick={() => void openHealthSettings().catch(() => setSay({ ok: false, text: HEALTH_SAYS.missing }))}>Choose what to share</button>
            <button type="button" disabled={busy} className={btn} onClick={() => { disconnectHealth(); setSay({ ok: true, text: 'Stopped. What is already here stays.' }); }}>Stop reading</button>
          </div>
        </>
      ) : (
        <>
          <p className="text-sm">{`Not connected. ${read}Samsung Health passes its figures on through Health Connect, which is part of the phone or an app of its own.`}</p>
          <ol className="list-decimal space-y-1 pl-5 text-sm">
            <li>In Samsung Health, open Settings, then Health Connect, and allow sharing.</li>
            <li>Press Connect here and allow what you want to see.</li>
          </ol>
          <button type="button" disabled={busy} className={`${btn} bg-yolk-400 font-semibold text-ink`} onClick={() => void run(connectHealth)}>{busy ? 'Reading…' : 'Connect'}</button>
        </>
      )}
      {say && <p role={say.ok ? 'status' : 'alert'} className="text-sm">{say.text}</p>}
    </section>
  );
}
