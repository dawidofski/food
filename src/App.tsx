import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { getProfile, isDbBlocked, onDbBlocked } from '@/data/db';
import { lookForUpdateIfDue } from '@/state/appUpdate';
import { backupOnOpen } from '@/state/fileBackup';
import { isApp, onApp } from '@/state/native';
import { isSetupSkipped, skipSetup } from '@/state/setup';
import FirstRun from '@/ui/screens/FirstRun';
import Diary from '@/ui/screens/Diary';
import TrendsTab from '@/ui/screens/TrendsTab';
import Food, { type FoodView } from '@/ui/screens/Food';
import Settings from '@/ui/screens/Settings';
import { localDayKey } from '@/domain/dayBoundary';
import { syncHevyIfDue } from '@/state/hevySync';
import { fillScannedIfDue } from '@/state/scannedFigures';
import type { Outcome, Place } from '@/state/useEntryFlow';
import HealthLinkPrompt from '@/ui/components/HealthLinkPrompt';
import LogOverlay from '@/ui/components/LogOverlay';
import LoggedToast from '@/ui/components/LoggedToast';
import { refreshWidgets } from '@/ui/widgetDay';
import NavIcon, { type NavIconName } from '@/ui/components/NavIcon';

type Tab = 'diary' | 'trends' | 'food' | 'settings';

/** The four destinations, in order. Each name is the control's accessible name; the icon carries none. */
const TABS: { id: Tab; label: string; icon: NavIconName }[] = [
  { id: 'diary', label: 'Diary', icon: 'diary' },
  { id: 'trends', label: 'Goals and trends', icon: 'trends' },
  { id: 'food', label: 'Food', icon: 'food' },
  { id: 'settings', label: 'Settings', icon: 'settings' },
];

/**
 * What a home-screen shortcut asked for: `?do=log` or `?do=scan`. Read once and taken out of the address, so a reload
 * or the back button does not open the sheet again.
 */
function askedFor(): 'log' | 'scan' | null {
  try {
    const url = new URL(window.location.href);
    const what = url.searchParams.get('do');
    if (what === null) return null;
    url.searchParams.delete('do');
    history.replaceState(history.state, '', url);
    return what === 'log' || what === 'scan' ? what : null;
  } catch {
    return null;
  }
}

export default function App() {
  const [tab, setTab] = useState<Tab>('diary');
  /**
   * First run asks for a profile, but only once: it is skippable because the app works on general adult targets
   * without one, and a skip is remembered.
   */
  const blocked = useSyncExternalStore(onDbBlocked, isDbBlocked);
  const [setup, setSetup] = useState<'loading' | 'needed' | 'done'>('loading');
  // Another tab opens at its top, not as far down as the last one was read. So does the diary after the first questions.
  useEffect(() => { document.documentElement.scrollTop = 0; }, [tab, setup]);
  useEffect(() => {
    let live = true;
    void getProfile().then((p) => {
      if (live) setSetup(p !== null || isSetupSkipped() ? 'done' : 'needed');
    });
    return () => {
      live = false;
    };
  }, []);
  /**
   * The automatic backup, once per opening of the app.
   *
   * Here rather than in Settings because it must happen whether or not that screen is ever visited, and it runs
   * once per mount: a browser tab left open for a week backs up when it is opened, not every time the clock passes
   * midnight. It never asks for anything — there is no tap behind an app opening — so a lapsed permission is
   * left for Settings to report and offer a button for. It cannot block the diary, so nothing waits on it and a
   * failure is swallowed here; `backupOnOpen` already records nothing unless the write finished, and Settings
   * reads that stamp to say what really happened.
   */
  useEffect(() => {
    const save = () => void backupOnOpen().catch(() => undefined);
    save();
    void lookForUpdateIfDue();
    // The Android app is closed by going back to the home screen and stays loaded for days, so there opening it is
    // usually coming back. `backupOnOpen` itself sees whether a day has passed.
    if (!isApp()) return;
    const look = () => { if (document.visibilityState === 'visible') { save(); void lookForUpdateIfDue(); } };
    document.addEventListener('visibilitychange', look);
    return () => document.removeEventListener('visibilitychange', look);
  }, []);

  /** Set when a portion is picked from the fridge list, so the log opens with it typed in. The gate still runs. */
  const [draft, setDraft] = useState('');
  const [logOpen, setLogOpen] = useState(false);
  /** Bumped when the log sheet closes, so the diary behind it re-reads rather than showing a stale day. */
  const [loggedAt, setLoggedAt] = useState(0);
  const logButton = useRef<HTMLButtonElement | null>(null);

  /** The day the diary is showing, null for today. The button adds to the day being looked at, and the sheet says which that is. */
  const [diaryDay, setDiaryDay] = useState<string | null>(null);
  const [place, setPlace] = useState<Place | undefined>(undefined);
  const [scanFirst, setScanFirst] = useState(false);
  /** Which part of Food to open on; set by the diary's way in to supplements, and only for that one visit. */
  const [foodView, setFoodView] = useState<FoodView>('batches');
  /** Which tab of Settings to open on, set by a button elsewhere that leads to it. */
  const [settingsView, setSettingsView] = useState<'profile' | 'connections'>('profile');
  /** Bumped when workouts or health figures were brought in from another app. */
  const [broughtIn, setBroughtIn] = useState(0);
  /** Counts the sheets opened, so asking for a new one while an empty one is open starts it over. */
  const [sheet, setSheet] = useState(0);
  /** Something in the log sheet would be lost by starting it over. */
  const typing = useRef(false);
  const [saved, setSaved] = useState<{ outcome: Outcome; n: number } | null>(null);

  const openLog = (text = '', at?: Place, scan = false) => {
    setDraft(text);
    setPlace(at ?? (tab === 'diary' && diaryDay !== null ? { dayKey: diaryDay } : undefined));
    setScanFirst(scan);
    setSheet((n) => n + 1);
    typing.current = false;
    setSaved(null);
    setLogOpen(true);
  };

  // New workouts arrive by themselves on opening the app or coming back to it, when a Hevy key has been given. A phone
  // keeps an installed app alive for days, so opening it is usually coming back. A failure is shown in Settings.
  useEffect(() => {
    if (setup !== 'done') return;
    const look = () => {
      if (document.visibilityState !== 'visible') return;
      void syncHevyIfDue().then((did) => { if (did) setBroughtIn((n) => n + 1); });
      void fillScannedIfDue();
    };
    look();
    document.addEventListener('visibilitychange', look);
    return () => document.removeEventListener('visibilitychange', look);
  }, [setup]);

  /** Bumped when something on the day was changed from the diary itself. */
  const [changed, setChanged] = useState(0);
  // The widgets on an Android home screen repeat the diary: after every change, and once more on leaving the app.
  useEffect(() => {
    if (setup === 'loading') return;
    const send = () => void refreshWidgets().catch(() => undefined);
    send();
    const onHide = () => { if (document.visibilityState === 'hidden') send(); };
    document.addEventListener('visibilitychange', onHide);
    return () => document.removeEventListener('visibilitychange', onHide);
  }, [setup, loggedAt, broughtIn, changed, tab]);

  // A widget's button, or the icon's own menu, pressed while the app is already open. What is being typed is left alone.
  const asked = useRef<'log' | 'scan' | null | undefined>(undefined);
  const fromOutside = useRef<(what: unknown) => void>(() => undefined);
  fromOutside.current = (what) => {
    // Kept until the first questions are answered; the effect below opens it then.
    if (setup !== 'done') { asked.current = what === 'scan' ? 'scan' : 'log'; return; }
    if (logOpen && typing.current) return;
    openLog('', { dayKey: localDayKey(new Date()) }, what === 'scan');
  };
  useEffect(() => onApp('do', (what) => fromOutside.current(what)), []);

  useEffect(() => {
    if (asked.current === undefined) asked.current = askedFor();
    if (setup !== 'done' || asked.current === null) return;
    const what = asked.current;
    asked.current = null;
    openLog('', undefined, what === 'scan');
  }, [setup]); // eslint-disable-line react-hooks/exhaustive-deps

  if (setup === 'loading') return null;
  if (setup === 'needed') {
    return <FirstRun onDone={() => setSetup('done')} onSkip={() => { skipSetup(); setSetup('done'); }} {...(isApp() ? { onBroughtOver: () => { skipSetup(); setSetup('done'); } } : {})} />;
  }

  // Not over Settings: that screen holds erase, export and the profile, and a button offering to add food has no
  // business floating over any of them.
  const showLogButton = tab !== 'settings';

  return (
    <>
      {blocked && (
        <p role="alert" className="mx-auto mt-4 max-w-xl rounded-xl border-2 border-amber-700 dark:border-amber-400 p-4 text-base">
          Food Diary is also open in another tab or window, in an older version. Close that one and your diary opens here. Nothing has been lost.
        </p>
      )}
      <HealthLinkPrompt onStored={() => setBroughtIn((n) => n + 1)} />
      {tab === 'diary' && <Diary reloadToken={loggedAt} healthToken={broughtIn} onHealthRead={() => setBroughtIn((n) => n + 1)} onDayShown={setDiaryDay} onChanged={() => setChanged((n) => n + 1)} onAdd={(at) => openLog('', at)} onCopied={(outcome) => setSaved((was) => ({ outcome, n: (was?.n ?? 0) + 1 }))} onSupplements={() => { setFoodView('supplements'); setTab('food'); }} onRewards={() => setTab('trends')} />}
      {tab === 'trends' && <TrendsTab reloadToken={loggedAt + broughtIn} onConnect={() => { setSettingsView('connections'); setTab('settings'); }} onProfile={() => { setSettingsView('profile'); setTab('settings'); }} />}
      {tab === 'food' && <Food open={foodView} reloadToken={loggedAt} onLogPortion={(text) => openLog(text)} />}
      {tab === 'settings' && (
        <Settings
          open={settingsView}
          onBroughtIn={() => setBroughtIn((n) => n + 1)}
          onErased={() => {
            setDraft('');
            setLogOpen(false);
            setTab('diary');
            setSetup(isSetupSkipped() ? 'done' : 'needed');
          }}
        />
      )}

      {/*
        Room beneath the last thing on the page, so the floating button never sits over a control the person is
        reaching for. A smaller z-index would not do it: the button has to stay above the page to be reachable,
        so the page has to end above the button.
      */}
      {showLogButton && <div aria-hidden="true" className="h-24" />}

      {showLogButton && (
        <button
          ref={logButton}
          type="button"
          aria-label="Log what you ate"
          onClick={() => openLog('')}
          className="fixed bottom-20 right-4 z-30 flex h-14 w-14 items-center justify-center rounded-full bg-yolk-400 text-ink shadow-lg"
        >
          <NavIcon name="log" className="h-7 w-7" />
        </button>
      )}

      {saved && !logOpen && (
        <LoggedToast
          key={saved.n}
          outcome={saved.outcome}
          todayKey={localDayKey(new Date())}
          onUndone={() => setLoggedAt((n) => n + 1)}
          onDone={() => setSaved(null)}
        />
      )}

      <LogOverlay
        open={logOpen}
        initialDraft={draft}
        {...(place ? { place } : {})}
        startScanning={scanFirst}
        sheet={sheet}
        onUnsavedWork={(u) => { typing.current = u; }}
        onLogged={(outcome) => setSaved((was) => ({ outcome, n: (was?.n ?? 0) + 1 }))}
        onClose={() => { setLogOpen(false); setLoggedAt((n) => n + 1); }}
        returnFocusTo={logButton}
      />

      <nav aria-label="Main" className="sticky bottom-0 z-20 flex bg-white px-2 py-1.5 dark:bg-slate-900">
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            aria-label={t.label}
            aria-current={tab === t.id ? 'page' : undefined}
            onClick={() => { setDraft(''); setFoodView('batches'); setSettingsView('profile'); setTab(t.id); }}
            className={`flex min-h-12 flex-1 items-center justify-center rounded-2xl ${tab === t.id ? 'bg-slate-200 text-slate-900 dark:bg-slate-700 dark:text-slate-100' : 'text-slate-600 dark:text-slate-400'}`}
          >
            <NavIcon name={t.icon} />
          </button>
        ))}
      </nav>
    </>
  );
}
