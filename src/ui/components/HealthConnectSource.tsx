import { HELPER_LINK, hasHelper, helperDownload, lastHealthLink, refusedKinds } from '@/state/healthLink';

const btn = 'inline-flex min-h-12 items-center rounded-lg border border-slate-400 dark:border-slate-500 px-4 text-sm font-semibold';

/** Steps, sleep and weight from Samsung Health, by way of Health Connect and the helper app. */
export default function HealthConnectSource() {
  const last = lastHealthLink();
  const get = helperDownload();
  const refused = refusedKinds();
  return (
    <section aria-labelledby="hc-h" className="space-y-3 rounded-xl border border-slate-300 dark:border-slate-700 p-3">
      <h3 id="hc-h" className="text-base font-semibold">Samsung Health, through Health Connect</h3>
      {hasHelper() ? (
        <>
          <p className="text-sm">
            {`Connected. ${last ? `Last read ${new Date(last).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}. ` : ''}Open Food Diary with the helper’s icon, and ${refused.length > 0 ? 'what it may read is' : 'steps, sleep and weight are'} brought up to date every time.`}
          </p>
          {refused.length > 0 && (
            <p data-testid="refused-kinds" className="text-sm">{`Not allowed yet: ${refused.join(' and ')}. To allow it, open Health Connect, App permissions, Food Diary Health.`}</p>
          )}
          <a href={HELPER_LINK} className={btn}>Update now</a>
          {get && <p className="text-sm">Nothing happens? The helper may not be on this phone. <a href={get} className="inline-block py-2 underline">Download it</a></p>}
        </>
      ) : (
        <>
          <p className="text-sm">A web app cannot read Health Connect itself, so a small helper app does it. It reads steps, sleep and weight, passes them to Food Diary on this phone, and sends nothing anywhere else.</p>
          <ol className="list-decimal space-y-1 pl-5 text-sm">
            <li>In Samsung Health: Settings, Health Connect, and allow it to share steps, sleep and weight.</li>
            <li>Install the helper. Android will ask whether Chrome may install apps, because it does not come from the Play Store.</li>
            <li>Open it and allow the three permissions. It then opens Food Diary, which asks once whether to take them in.</li>
          </ol>
          {get && <a href={get} className={btn}>Download the helper</a>}
        </>
      )}
    </section>
  );
}
