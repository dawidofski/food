import { hasHelper, lastHealthLink, refusedKinds } from '@/state/healthLink';

const NAME: Record<string, string> = { heart: 'heart rate', energy: 'energy burned', exercise: 'walks and workouts', body: 'body measurements' };

/** Where Samsung Health stands: what was last read and what may not be read. The reading itself happens in the Android app. */
export default function HealthConnectSource() {
  const last = lastHealthLink();
  const refused = refusedKinds().map((k) => NAME[k] ?? k);
  return (
    <section aria-labelledby="hc-h" className="space-y-3 rounded-xl border border-slate-300 dark:border-slate-700 p-3">
      <h3 id="hc-h" className="text-base font-semibold">Samsung Health</h3>
      {hasHelper() ? (
        <>
          <p className="text-sm">
            {`Connected. ${last ? `Last read ${new Date(last).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}. ` : ''}Opening the Food Diary Health app brings everything up to date.`}
          </p>
          {refused.length > 0 && (
            <p data-testid="refused-kinds" className="text-sm">{`Not allowed yet: ${refused.join(', ')}. To allow it, open Health Connect, App permissions, Food Diary Health.`}</p>
          )}
        </>
      ) : (
        <p className="text-sm">
          Not connected yet. A web page cannot read Samsung Health by itself, so the Food Diary Health app on your phone passes the figures on. In Samsung
          Health, allow sharing under Settings, Health Connect; then open the Food Diary Health app once and answer Yes to the question that appears here.
        </p>
      )}
    </section>
  );
}
