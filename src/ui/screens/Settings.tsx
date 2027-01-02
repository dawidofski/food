import { useEffect, useState, type FormEvent } from 'react';
import { loadDatasetMeta, type DatasetMeta } from '@/data/foodRepository';
import { clearApiKey, getApiKey, isAiSwitchedOn, isLabelPhotoSwitchedOn, maskKey, setAiSwitch, setApiKey, setLabelPhotoSwitch } from '@/state/aiSettings';
import { backupStatus } from '@/state/fileBackup';
import { isApp } from '@/state/native';
import HealthConnectSource from '@/ui/components/HealthConnectSource';
import HevySource from '@/ui/components/HevySource';
import WidgetSettings from '@/ui/components/WidgetSettings';
import SamsungSource from '@/ui/components/SamsungSource';
import UpdateApp from '@/ui/components/UpdateApp';
import { BackupSettings, EraseSettings, StorageSettings } from './DataSettings';
import ProfileSettings from './ProfileSettings';
import ThemeSettings from './ThemeSettings';

type Tab = 'profile' | 'connections' | 'backup' | 'display';
const TABS: { id: Tab; label: string }[] = [
  { id: 'profile', label: 'Profile' },
  { id: 'connections', label: 'Connections' },
  { id: 'backup', label: 'Backup' },
  { id: 'display', label: 'Display' },
];

/**
 * Settings in four tabs: body and targets; the services figures and help come from; backup and erase; widgets and
 * appearance. The DeepSeek fallback is off until a key is entered and the person turns it on, and what it sends is stated
 * above the control that enables it.
 */
export default function Settings({ onErased, onBroughtIn, open = 'profile' }: { onErased?: () => void; /** Told when workouts or health figures were brought in here. */ onBroughtIn?: () => void; open?: Tab }) {
  const [tab, setTab] = useState<Tab>(open);
  /** Bumped after an import or an erase, so every section re-reads what is now stored. */
  const [version, setVersion] = useState(0);
  const refresh = () => setVersion((v) => v + 1);
  /** The automatic backup needs the person. Said on every tab, since they may never open the one it is on. */
  const [stopped, setStopped] = useState(false);
  useEffect(() => {
    let live = true;
    void backupStatus().then((b) => { if (live) setStopped(b.kind === 'blocked'); }).catch(() => undefined);
    return () => { live = false; };
  }, [version, tab]);
  return (
    <main className="mx-auto min-h-screen w-full max-w-xl space-y-4 p-4">
      <h1>Settings</h1>
      <div role="group" aria-label="Settings views" className="segments [grid-auto-columns:auto]">
        {TABS.map((t) => <button key={t.id} type="button" aria-pressed={tab === t.id} onClick={() => setTab(t.id)}>{t.label}</button>)}
      </div>
      {stopped && tab !== 'backup' && (
        <p role="status" className="text-sm text-red-800 dark:text-red-300">The automatic backup is not running. <button type="button" onClick={() => setTab('backup')} className="min-h-11 underline">Open Backup</button></p>
      )}
      {tab === 'profile' && <ProfileSettings key={`profile-${version}`} />}
      {tab === 'connections' && (
        <>
          <HealthConnectSource onChanged={() => onBroughtIn?.()} />
          <HevySource onChanged={() => onBroughtIn?.()} />
          <SamsungSource onChanged={() => onBroughtIn?.()} />
          <AiSettings key={`ai-${version}`} />
          {isApp() && <OtherApps />}
          <Credits />
        </>
      )}
      {tab === 'backup' && (
        <>
          <BackupSettings onImported={refresh} />
          <StorageSettings />
          <EraseSettings onErased={() => { refresh(); onErased?.(); }} />
        </>
      )}
      {tab === 'display' && (
        <>
          {isApp() && <><h2 className="px-1 text-base font-semibold">Widgets on your home screen</h2><WidgetSettings /></>}
          <ThemeSettings key={`theme-${version}`} />
        </>
      )}
      {isApp() && <UpdateApp />}
    </main>
  );
}

/** Android holds the permission, so there is nothing to switch here: only what it covers, and how to take it back. */
function OtherApps() {
  return (
    <section aria-labelledby="others-heading" className="space-y-3 card">
      <h2 id="others-heading" className="text-lg font-semibold">Other apps on this phone</h2>
      <p className="text-sm">
        An app of yours can read your diary here: everything you logged with its words, times, tags and nutrients, deleted entries too, your supplements,
        food totals, targets, weight, sleep, steps, heart, workouts, scores and streaks. It never gets your allergies or your keys, and it cannot change anything.
      </p>
      <p className="text-sm">
        It has to ask first, and Android shows you its own window to allow it. To take that back, open the phone&rsquo;s settings, then Apps, that app,
        and Permissions.
      </p>
    </section>
  );
}

function AiSettings() {
  const [key, setKey] = useState<string | null>(() => getApiKey());
  const [on, setOn] = useState<boolean>(() => isAiSwitchedOn());
  const [labelOn, setLabelOn] = useState<boolean>(() => isLabelPhotoSwitchedOn());
  const [draft, setDraft] = useState('');
  const [replacing, setReplacing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = (e: FormEvent) => {
    e.preventDefault();
    try {
      setApiKey(draft);
      if (getApiKey() === null) return;
      // Saving is the consent: the disclosure above this button says exactly what will be sent.
      setAiSwitch(true);
      setKey(getApiKey());
      setOn(true);
      setDraft('');
      setReplacing(false);
      setError(null);
    } catch {
      setError('The key could not be saved: this device is not allowing storage.');
    }
  };

  const toggle = (next: boolean) => {
    try {
      setAiSwitch(next);
      setOn(next);
      setError(null);
    } catch {
      setError('That could not be saved: this device is not allowing storage.');
    }
  };

  const remove = () => {
    clearApiKey();
    setKey(null);
    setOn(false);
    setDraft('');
    setReplacing(false);
  };

  const showForm = key === null || replacing;

  return (
    <>
      <section aria-labelledby="ai-heading" className="space-y-3 card">
        <h2 id="ai-heading" className="text-lg font-semibold">Foods the app doesn&rsquo;t know</h2>
        <p className="text-sm">
          Optional, and off by default. When you type or say a food the database does not have, DeepSeek, an AI service, estimates everything in
          it, vitamins and minerals included, and it is logged straight away.
        </p>
        <ul className="list-disc space-y-1 pl-5 text-sm">
          <li>
            The figures are an estimate; nobody measured them. They are marked &ldquo;AI estimate&rdquo;, and the food is kept under My foods,
            where you can correct it. Foods the database has keep the database&rsquo;s figures.
          </li>
          <li>
            Your words for that food and how much of it are sent to DeepSeek, a third party outside your device, and are handled under
            DeepSeek&rsquo;s own data policy. If no food can be made out at all, the whole line is sent instead. Either is cut to its first 300 characters.
          </li>
          <li>
            When you scan a barcode, whatever Open Food Facts does not have for that product, such as fibre or vitamins, is estimated the same way.
            The product&rsquo;s name, its brand and the figures it does have are sent. Figures from the packet are never replaced. Products you
            scanned before, and batches with one in them, are completed when you open the app; meals already in the diary keep the figures they had.
          </li>
          <li>Ingredients of a batch that the database does not have are sent and estimated the same way.</li>
          <li>Reading a recipe on the batches screen sends the text you pasted there, up to 2,000 characters, when you tap the button.</li>
          <li>Your diary, your profile, your targets and your totals are never sent.</li>
          <li>Your key stays on this device only. It is not part of the app&rsquo;s code and is removed if you erase everything.</li>
        </ul>

        {/*
          The disclosure comes BEFORE the control, and the control is its own, because agreeing to send a word
          is not agreeing to send a photograph. A picture can carry a kitchen, a face, a hand, an address on a
          letter behind the packet — things a food word cannot.
        */}
        {key !== null && on && (
        <div data-testid="label-photo-setting" className="space-y-2 rounded-xl border border-slate-300 dark:border-slate-700 p-3">
          <h3 className="text-base font-semibold">Reading a nutrition label from a photo</h3>
          <p className="text-sm">
            With this on, you can photograph the nutrition table on a packet and the app will fill in a food
            from it. <strong>The photograph itself is sent to DeepSeek</strong>, a third party outside your
            device, and is handled under their data policy. A photograph can show more than you intend: what
            is behind the packet, your hand, your kitchen. Point it at the label and nothing else.
            Adding a supplement offers the same button, and reads the amounts per dose.
          </p>
          <p className="text-sm">
            From a food packet it reads only the per 100 g or per 100 ml column, never a per-serving one, because mixing the two
            would be wrong by the serving ratio. A figure the label does not print is left blank, never zero.
            Every figure is shown to you to check, and the food is saved as one of your own, marked
            self-reported, exactly as if you had typed it in.
          </p>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={labelOn}
              onChange={(e) => {
                setLabelOn(e.target.checked);
                setLabelPhotoSwitch(e.target.checked);
              }}
              className="h-5 w-5"
            />
            Let me photograph a nutrition label
          </label>
        </div>
        )}

        {key !== null && (
          <div className="space-y-2">
            <p className="text-sm">
              Key saved: <code data-testid="masked-key" className="rounded bg-slate-100 dark:bg-slate-800 px-1">{maskKey(key)}</code>
            </p>
            <label className="flex min-h-11 items-center gap-2 text-base">
              <input
                type="checkbox"
                checked={on}
                onChange={(e) => toggle(e.target.checked)}
                className="size-6"
              />
              Let DeepSeek work out foods the app doesn&rsquo;t know
            </label>
            <div className="flex flex-wrap gap-2">
              {!replacing && (
                <button type="button" onClick={() => setReplacing(true)} className="min-h-11 rounded-xl border border-slate-500 px-4">
                  Replace key
                </button>
              )}
              <button type="button" onClick={remove} className="min-h-11 rounded-xl border border-slate-500 px-4">
                Clear key
              </button>
            </div>
          </div>
        )}

        {showForm && (
          <form onSubmit={save} className="space-y-2">
            <label htmlFor="deepseek-key" className="block text-sm font-medium">DeepSeek API key</label>
            <input
              id="deepseek-key"
              type="password"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              autoComplete="off"
              spellCheck={false}
              className="min-h-12 w-full rounded-xl border border-slate-500 px-3"
            />
            <div className="flex flex-wrap gap-2">
              <button type="submit" disabled={draft.trim() === ''} className="min-h-12 rounded-xl bg-yolk-400 px-4 text-ink disabled:opacity-50">
                Save key and turn on DeepSeek
              </button>
              {replacing && (
                <button type="button" onClick={() => { setReplacing(false); setDraft(''); }} className="min-h-12 rounded-xl border border-slate-500 px-4">
                  Keep the current key
                </button>
              )}
            </div>
          </form>
        )}

        {error && <p role="alert" className="text-sm text-red-800 dark:text-red-300">{error}</p>}
      </section>
    </>
  );
}

/** The credit both food databases ask for, and what a scan sends. */
function Credits() {
  const [meta, setMeta] = useState<DatasetMeta | null>(null);
  useEffect(() => {
    let live = true;
    void loadDatasetMeta().then((m) => { if (live) setMeta(m); });
    return () => { live = false; };
  }, []);
  const link = (href: string, text: string) => <a className="underline" href={href} target="_blank" rel="noreferrer noopener">{text}</a>;
  return (
    <p data-testid="credits" className="px-1 text-xs text-slate-600 dark:text-slate-400">
      {meta ? `Food figures: ${meta.citation} ` : ''}
      Scanned products: {link('https://world.openfoodfacts.org/', 'Open Food Facts')}, under the {link('https://opendatacommons.org/licenses/odbl/1-0/', 'ODbL 1.0')} and
      the {link('https://opendatacommons.org/licenses/dbcl/1-0/', 'Database Contents License 1.0')}. A scan sends the barcode and nothing about you.
    </p>
  );
}
