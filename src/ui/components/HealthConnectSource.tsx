import { useState } from 'react';
import { isApp } from '@/state/native';
import AppHealthSource from './AppHealthSource';
import { hasHelper, lastHealthLink, refusedKinds, unpair } from '@/state/healthLink';

const NAME: Record<string, string> = { heart: 'heart rate', energy: 'energy burned', exercise: 'walks and workouts', body: 'body measurements' };

export default function HealthConnectSource({ onChanged = () => undefined }: { onChanged?: () => void }) {
  return isApp() ? <AppHealthSource onChanged={onChanged} /> : <HelperSource />;
}

/** Where Samsung Health stands: what was last read, what may not be read, and connecting it anew. The reading itself happens in the Android app. */
function HelperSource() {
  // Read each time it is drawn: the answer to the question above changes it while this is on screen.
  const connected = hasHelper();
  const [again, setAgain] = useState(false);
  const [failed, setFailed] = useState(false);
  const last = lastHealthLink();
  const refused = refusedKinds().map((k) => NAME[k] ?? k);
  const read = last ? `Last read ${new Date(last).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}. ` : '';
  const reconnect = () => {
    try {
      unpair();
      setAgain(true);
      setFailed(false);
    } catch {
      setFailed(true);
    }
  };
  return (
    <section aria-labelledby="hc-h" className="space-y-3 card">
      <h3 id="hc-h" className="text-base font-semibold">Samsung Health</h3>
      {connected ? (
        <>
          <p className="text-sm">{`Connected. ${read}Each time you open the Food Diary Health app, everything new comes in without a question.`}</p>
          {refused.length > 0 && (
            <p data-testid="refused-kinds" className="text-sm">{`Not allowed yet: ${refused.join(', ')}. To allow it, open Health Connect, App permissions, Food Diary Health.`}</p>
          )}
          <button type="button" onClick={reconnect} className="min-h-12 rounded-xl border border-slate-500 px-4 text-sm">Reconnect</button>
        </>
      ) : (
        <>
          <p role={again ? 'status' : undefined} className="text-sm">
            {again
              ? `Ready to connect again. ${read}What is already here stays.`
              : `Not connected yet. ${read}A web page cannot read Samsung Health by itself, so the Food Diary Health app on your phone passes the figures on.`}
          </p>
          <ol className="list-decimal space-y-1 pl-5 text-sm">
            <li>In Samsung Health, open Settings, then Health Connect, and allow sharing.</li>
            <li>In Health Connect, open App permissions, then Food Diary Health, and allow everything you want here.</li>
            <li>Open the Food Diary Health app and answer Yes to the question that appears here.</li>
          </ol>
        </>
      )}
      {failed && <p role="alert" className="text-sm text-red-800 dark:text-red-300">That could not be changed: this device is not allowing storage.</p>}
    </section>
  );
}
