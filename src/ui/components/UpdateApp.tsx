import { useEffect, useState } from 'react';
import { installUpdate, lookForUpdate, newerVersion, onLookedForUpdate } from '@/state/appUpdate';
import { appVersion, onApp, updatesUrl } from '@/state/native';

type Step = { at: 'idle' } | { at: 'looking' } | { at: 'newest' } | { at: 'loading'; share: number } | { at: 'asked' } | { at: 'allow' } | { at: 'failed'; why: string };

/** The version, and the button that replaces it with a newer one. `quiet` shows nothing until there is one. */
export default function UpdateApp({ quiet = false }: { quiet?: boolean }) {
  const [newer, setNewer] = useState(newerVersion);
  const [step, setStep] = useState<Step>({ at: 'idle' });
  // The app looks by itself after it opens, so the answer often comes when this is already on the screen.
  useEffect(() => { const show = () => setNewer(newerVersion()); show(); return onLookedForUpdate(show); }, []);
  useEffect(() => onApp('update', (share) => setStep((s) => (s.at === 'loading' ? { at: 'loading', share: Number(share) } : s))), []);

  const why = (e: unknown): string => (e as { message?: string } | null)?.message || 'the phone did not say why';
  const look = () => {
    setStep({ at: 'looking' });
    lookForUpdate().then((v) => { setNewer(v); setStep({ at: v ? 'idle' : 'newest' }); }, (e: unknown) => setStep({ at: 'failed', why: why(e) }));
  };
  const install = () => {
    setStep({ at: 'loading', share: 0 });
    installUpdate().then((r) => setStep({ at: r }), (e: unknown) => setStep({ at: 'failed', why: why(e) }));
  };
  if (quiet && !newer) return null;
  const busy = step.at === 'looking' || step.at === 'loading';
  return (
    <section aria-label="App update" data-testid="update" className="space-y-2 card">
      <div className="flex items-center justify-between gap-4">
        <p className="text-sm">
          <span className="block text-base font-semibold">{newer ? `Version ${newer} is ready` : `Version ${appVersion()}`}</span>
          {newer ? `You have ${appVersion()}. Your diary stays as it is.` : step.at === 'newest' ? 'This is the newest one.' : 'The app looks for a newer one once a day.'}
        </p>
        <button type="button" disabled={busy} onClick={newer ? install : look} className={`min-h-12 shrink-0 rounded-xl px-4 text-sm disabled:opacity-60 ${newer ? 'bg-yolk-400 font-semibold text-ink' : 'border border-slate-500'}`}>
          {newer ? 'Update app' : 'Look now'}
        </button>
      </div>
      {step.at !== 'idle' && step.at !== 'newest' && (
        <p role="status" className={`text-sm ${step.at === 'failed' ? 'text-red-800 dark:text-red-300' : ''}`}>
          {step.at === 'looking' && 'Looking…'}
          {step.at === 'loading' && `Fetching it, ${Math.round(step.share * 100)}%`}
          {step.at === 'asked' && 'Android now asks whether to update. Choose Update there, then open the app again.'}
          {step.at === 'allow' && 'Turn on “Allow from this source” on the page Android opened, come back here and press Update app again. That is only needed once.'}
          {step.at === 'failed' && <>{`That did not work: ${step.why}. `}{updatesUrl() && <a className="underline" href={updatesUrl()} target="_blank" rel="noreferrer noopener">Open the download page</a>}</>}
        </p>
      )}
    </section>
  );
}
