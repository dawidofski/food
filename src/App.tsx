import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { getProfile, isDbBlocked, onDbBlocked } from '@/data/db';
import { backupOnOpen } from '@/state/fileBackup';
import { isSetupSkipped, skipSetup } from '@/state/setup';
import FirstRun from '@/ui/screens/FirstRun';
import Diary from '@/ui/screens/Diary';
import Goals from '@/ui/screens/Goals';
import TrendsTab from '@/ui/screens/TrendsTab';
import Food, { type FoodView } from '@/ui/screens/Food';
import Settings from '@/ui/screens/Settings';
import { localDayKey } from '@/domain/dayBoundary';
import { syncHevyIfDue } from '@/state/hevySync';
import type { Outcome, Place } from '@/state/useEntryFlow';
import HealthLinkPrompt from '@/ui/components/HealthLinkPrompt';
import LogOverlay from '@/ui/components/LogOverlay';
import LoggedToast from '@/ui/components/LoggedToast';
import NavIcon, { type NavIconName } from '@/ui/components/NavIcon';

type Tab = 'diary' | 'goals' | 'trends' | 'food' | 'settings';

/** The five destinations, in order. Each name is the control's accessible name; the icon carries none. */
const TABS: { id: Tab; label: string; icon: NavIconName }[] = [
  { id: 'diary', label: 'Diary', icon: 'diary' },
  { id: 'goals', label: 'Goals', icon: 'goals' },
  { id: 'trends', label: 'Trends', icon: 'trends' },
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
   * once per mount: a tab left open for a week backs up when it is opened, not every time the clock passes
   * midnight. It never asks for anything — there is no tap behind an app opening — so a lapsed permission is
   * left for Settings to report and offer a button for. It cannot block the diary, so nothing waits on it and a
   * failure is swallowed here; `backupOnOpen` already records nothing unless the write finished, and Settings
   * reads that stamp to say what really happened.
   */
  useEffect(() => {
    void backupOnOpen().catch(() => undefined);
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
  /** Bumped when workouts or health figures were brought in from another app. */
  const [broughtIn, setBroughtIn] = useState(0);
  const [saved, setSaved] = useState<{ outcome: Outcome; n: number } | null>(null);

  const openLog = (text = '', at?: Place, scan = false) => {
    setDraft(text);
    setPlace(at ?? (tab === 'diary' && diaryDay !== null ? { dayKey: diaryDay } : undefined));
    setScanFirst(scan);
    setSaved(null);
    setLogOpen(true);
  };

  // New workouts arrive by themselves on opening the app or coming back to it, when a Hevy key has been given. A phone
  // keeps an installed app alive for days, so opening it is usually coming back. A failure is shown on Goals.
  useEffect(() => {
    if (setup !== 'done') return;
    const look = () => {
      if (document.visibilityState === 'visible') void syncHevyIfDue().then((did) => { if (did) setBroughtIn((n) => n + 1); });
    };
    look();
    document.addEventListener('visibilitychange', look);
    return () => document.removeEventListener('visibilitychange', look);
  }, [setup]);

  const asked = useRef<'log' | 'scan' | null | undefined>(undefined);
  useEffect(() => {
    if (asked.current === undefined) asked.current = askedFor();
    if (setup !== 'done' || asked.current === null) return;
    const what = asked.current;
    asked.current = null;
    openLog('', undefined, what === 'scan');
  }, [setup]); // eslint-disable-line react-hooks/exhaustive-deps

  if (setup === 'loading') return null;
  if (setup === 'needed') {
    return <FirstRun onDone={() => setSetup('done')} onSkip={() => { skipSetup(); setSetup('done'); }} />;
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
      {tab === 'diary' && <Diary reloadToken={loggedAt} healthToken={broughtIn} onDayShown={setDiaryDay} onAdd={(at) => openLog('', at)} onSupplements={() => { setFoodView('supplements'); setTab('food'); }} />}
      {tab === 'goals' && <Goals reloadToken={loggedAt + broughtIn} onBroughtIn={() => setBroughtIn((n) => n + 1)} />}
      {tab === 'trends' && <TrendsTab reloadToken={loggedAt + broughtIn} />}
      {tab === 'food' && <Food open={foodView} reloadToken={loggedAt} onLogPortion={(text) => openLog(text)} />}
      {tab === 'settings' && (
        <Settings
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
          className="fixed bottom-20 right-4 z-30 flex h-14 w-14 items-center justify-center rounded-full border border-slate-900 dark:border-slate-100 bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 shadow-lg"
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
        onLogged={(outcome) => setSaved((was) => ({ outcome, n: (was?.n ?? 0) + 1 }))}
        onClose={() => { setLogOpen(false); setLoggedAt((n) => n + 1); }}
        returnFocusTo={logButton}
      />

      <nav aria-label="Main" className="sticky bottom-0 z-20 flex border-t border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950">
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            aria-label={t.label}
            aria-current={tab === t.id ? 'page' : undefined}
            onClick={() => { setDraft(''); setFoodView('batches'); setTab(t.id); }}
            className={`min-h-14 flex-1 flex items-center justify-center ${tab === t.id ? 'text-slate-900 dark:text-slate-100' : 'text-slate-500 dark:text-slate-400'}`}
          >
            <NavIcon name={t.icon} />
          </button>
        ))}
      </nav>
    </>
  );
}
