import { useToday } from '@/ui/useToday';
import { useEffect, useMemo, useRef, useState } from 'react';
import { countActiveEntries, getProfile } from '@/data/db';
import { loadReportedEnergy } from '@/data/reportedEnergy';
import { last7DayKeys, localDayKey, localDayRange } from '@/domain/dayBoundary';
import type { ReportedExpenditure } from '@/domain/expenditure';
import { isKnownValue } from '@/domain/nutrients';
import { computeTargets, currentWeightKg } from '@/domain/targets';
import { dayTotals, mealTotals, MEAL_GROUPS, type MealGroup } from '@/domain/totals';
import { scoreDay } from '@/domain/score';
import { loadDayHealth, type DayHealth } from '@/state/dayHealth';
import { loadRewards, type Rewards } from '@/state/rewards';
import { requestPersistenceOnce } from '@/state/persistentStorage';
import { defaultDeps, type FlowDeps } from '@/state/useEntryFlow';
import type { Outcome, Place } from '@/state/useEntryFlow';
import type { DiaryEntry } from '@/types/diary';
import type { Profile } from '@/types/profile';
import DayFigures from '@/ui/components/DayFigures';
import DayIntake from '@/ui/components/DayIntake';
import AllNutrients from '@/ui/components/AllNutrients';
import SleepCard from '@/ui/components/SleepCard';
import ScoreLine from '@/ui/components/ScoreLine';
import DayTiles from '@/ui/components/DayTiles';
import DayWorkouts from '@/ui/components/DayWorkouts';
import CopyMeal from '@/ui/components/CopyMeal';
import MealSection from '@/ui/components/MealSection';
import BuildPrompt from '@/ui/components/BuildPrompt';
import UpdateApp from '@/ui/components/UpdateApp';
import BackupNudge from '@/ui/components/BackupNudge';
import CompleteDay from '@/ui/components/CompleteDay';
import CorrectedBadge from '@/ui/components/CorrectedBadge';
import { fmtAmount } from '@/ui/components/NutrientBar';
import OpenFoodFactsBadge from '@/ui/components/OpenFoodFactsBadge';
import EstimateBadge from '@/ui/components/EstimateBadge';
import SelfReportedBadge from '@/ui/components/SelfReportedBadge';
import { MEAL_COLOR } from '@/ui/mealColor';
import { useDayIntake } from '@/ui/useDayIntake';
import EntryDetail from './EntryDetail';

const timeOf = (at: string): string => {
  const d = new Date(at);
  return Number.isFinite(d.getTime()) ? d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) : '';
};

function dayLabel(key: string): string {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y ?? 1970, (m ?? 1) - 1, d ?? 1).toLocaleDateString('en-GB', { weekday: 'short' });
}

const shiftDay = (key: string, days: number): string => {
  const d = new Date(`${key}T12:00:00`);
  d.setDate(d.getDate() + days);
  return localDayKey(d);
};

/** Which meals of a day have something in them, each in its own colour. */
function MealDots({ entries, dayKey }: { entries: DiaryEntry[]; dayKey: string }) {
  const by = mealTotals(entries, dayKey);
  const meals = MEAL_GROUPS.filter((g) => by[g].entryCount > 0);
  const n = meals.reduce((sum, g) => sum + by[g].entryCount, 0);
  return (
    <span className="mt-1 flex h-1.5 gap-0.5">
      {meals.map((g) => <span key={g} aria-hidden="true" className="h-1.5 w-1.5 rounded-full" style={{ background: MEAL_COLOR[g] }} />)}
      <span className="sr-only">{n === 0 ? 'nothing logged' : `${n} logged`}</span>
    </span>
  );
}

export default function Diary({
  deps = defaultDeps,
  reloadToken = 0,
  healthToken = 0,
  onDayShown,
  onChanged,
  onAdd,
  onCopied,
  onSupplements,
  onRewards,
  onHealthRead,
}: {
  deps?: FlowDeps;
  /**
   * Bumped by the app whenever something may have been logged elsewhere — today, when the log overlay closes.
   *
   * Logging used to be a tab, so coming back to the diary remounted it and it re-read the store. As an overlay
   * it closes over a diary that never unmounted, so without this the person logs a meal, closes the sheet, and
   * reads "Nothing logged on this day" about food that is already saved.
   */
  reloadToken?: number;
  /** Health figures were read from here, so `healthToken` has to go up. */
  onHealthRead?: () => void;
  /** Bumped when health figures or workouts were brought in. */
  healthToken?: number;
  /** Told which day is on screen, so the log button adds to that day. Null for today, whichever day that is by then. */
  onDayShown?: (dayKey: string | null) => void;
  /** Told when an entry was changed here. */
  onChanged?: () => void;
  /** Opens the log sheet for one meal of the day on screen. */
  onAdd?: (place: Place) => void;
  /** Told what was copied to another day or meal, to say so and offer Undo. */
  onCopied?: (outcome: Outcome) => void;
  /** Opens the page where supplements are added. */
  onSupplements?: () => void;
  /** Opens the page with the level and the badges. */
  onRewards?: () => void;
}) {
  const now = deps.now();
  // When the day turns while the diary is up, whoever was looking at today goes on looking at today.
  const todayKey = useToday(deps.now, (was, is) => {
    setDayKey((k) => (k === was ? is : k));
    setWeekEnd((k) => (k === was ? is : k));
  });
  /** The last day of the week on the strip. */
  const [weekEnd, setWeekEnd] = useState(todayKey);
  const keys = useMemo(() => last7DayKeys(new Date(`${weekEnd}T12:00:00`)), [weekEnd]);
  const [dayKey, setDayKey] = useState(todayKey);
  const shownRef = useRef(onDayShown);
  shownRef.current = onDayShown;
  useEffect(() => { shownRef.current?.(dayKey === todayKey ? null : dayKey); }, [dayKey, todayKey]);

  /** Moves to a day, bringing the strip along when the day is not on it. Never past today. */
  const goTo = (key: string) => {
    const to = key > todayKey ? todayKey : key;
    setDayKey(to);
    if (!keys.includes(to)) setWeekEnd(to > shiftDay(todayKey, -7) ? todayKey : shiftDay(to, 3));
  };
  const moveWeek = (days: number) => {
    const end = shiftDay(weekEnd, days);
    const next = end > todayKey ? todayKey : end;
    setWeekEnd(next);
    setDayKey(shiftDay(next, keys.indexOf(dayKey) - 6));
  };
  const [entries, setEntries] = useState<DiaryEntry[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [reload, setReload] = useState(0);
  /** The meal whose copy panel is open. It belongs to one day, so moving to another closes it. */
  const [copying, setCopying] = useState<{ group: MealGroup; dayKey: string } | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);

  const [reported, setReported] = useState<ReportedExpenditure | undefined>(undefined);

  useEffect(() => {
    let live = true;
    getProfile().then((p) => { if (live) setProfile(p); }, () => undefined);
    return () => { live = false; };
  }, [healthToken]);

  // The same guarded path the missing screen and the warning engine use, so the three cannot disagree about the
  // figure behind the targets. It cannot reject: an unreadable store means the formula is used.
  useEffect(() => {
    let live = true;
    void loadReportedEnergy(deps.now(), deps.store.healthDaysBetween).then((r) => { if (live) setReported(r); });
    return () => { live = false; };
  }, [deps, reload, reloadToken, healthToken]);

  /**
   * Ask the browser once to keep this app's data. Here rather than at start-up because the diary is a resting
   * screen: in the browsers that prompt for this, a prompt must not land on someone part-way through logging.
   * It cannot throw and its answer is not acted on; Settings reports what the browser actually says.
   */
  useEffect(() => {
    void requestPersistenceOnce(deps.now());
  }, [deps]);

  useEffect(() => {
    let live = true;
    deps.store
      .entriesBetween(localDayRange(keys[0]!).fromISO, localDayRange(keys[6]!).toISO)
      .then((rows) => {
        if (!live) return;
        setEntries(rows);
        setLoadError(false);
        setLoaded(true);
      })
      .catch(() => {
        if (!live) return;
        setLoadError(true);
        setLoaded(true);
      });
    return () => {
      live = false;
    };
  }, [deps, keys, reload, reloadToken]);

  const [rewards, setRewards] = useState<Rewards | null>(null);
  useEffect(() => {
    let live = true;
    loadRewards(deps.now()).then((r) => { if (live) setRewards(r); }, () => undefined);
    return () => { live = false; };
  }, [deps, reload, reloadToken, healthToken, todayKey]);

  const [measured, setMeasured] = useState<DayHealth | null>(null);
  useEffect(() => {
    let live = true;
    loadDayHealth(dayKey).then((h) => { if (live) setMeasured(h); }, () => undefined);
    return () => { live = false; };
  }, [dayKey, healthToken, reloadToken]);
  /** Never another day's, while the one on screen is being read. */
  const health = measured?.key === dayKey ? measured : null;

  const targets = computeTargets(profile, now, reported?.kcal);
  const intake = useDayIntake({ entries, dayKey, profile, targets, now, reloadToken, ...(onChanged ? { onTaken: onChanged } : {}) });

  const opened = openId === null ? undefined : entries.find((e) => e.id === openId);
  if (opened) {
    return (
      <main className="mx-auto min-h-screen w-full max-w-xl p-4">
        {/* keyed by id: EntryDetail's form state is captured at mount, so another entry must remount it */}
        <EntryDetail key={opened.id} entry={opened} deps={deps} onClose={() => setOpenId(null)} onChanged={(nextId) => { if (nextId !== undefined) setOpenId(nextId); setReload((n) => n + 1); onChanged?.(); }} />
      </main>
    );
  }

  const totals = dayTotals(entries, dayKey);
  const dayEntries = entries.filter((e) => dayTotals([e], dayKey).entryCount > 0);
  const byMeal = mealTotals(entries, dayKey);
  const scored = dayKey < todayKey ? rewards?.days.find((d) => d.key === dayKey)?.score : undefined;
  const news = rewards && [
    ...(rewards.fresh.level !== undefined ? [`reached level ${rewards.fresh.level}`] : []),
    ...(rewards.fresh.badges.length === 1 ? [`earned the badge ${rewards.fresh.badges[0]!.name}`] : rewards.fresh.badges.length > 1 ? [`earned ${rewards.fresh.badges.length} badges`] : []),
  ].join(' and ');
  const weightKg = profile ? currentWeightKg(profile) : undefined;

  const row = (e: DiaryEntry) => (
    <li key={e.id} className="pl-[1.125rem]">
      <button type="button" onClick={() => setOpenId(e.id)} className="min-h-12 w-full py-1.5 text-left">
        <span className="block text-[0.9375rem] leading-snug">{e.rawText}</span>
        <span className="block text-xs text-slate-600 dark:text-slate-400">
          {[
            ...(e.timeUnknown ? [] : [timeOf(e.at)]),
            ...(isKnownValue(e.nutrients.energyKcal) ? [`${fmtAmount(e.nutrients.energyKcal)} kcal`] : []),
          ].join(', ')}
          {e.items.some((i) => i.source === 'custom' || i.selfReported) && <SelfReportedBadge />}
          {e.items.some((i) => i.source === 'ai' || i.estimated) && <EstimateBadge part={!e.items.every((i) => i.source === 'ai')} />}
          {e.items.some((i) => i.source === 'off' || i.scanned) && <OpenFoodFactsBadge part={!e.items.some((i) => i.source === 'off')} />}
          <CorrectedBadge keys={e.correctedKeys} />
        </span>
      </button>
    </li>
  );

  return (
    <main className="mx-auto min-h-screen w-full max-w-xl space-y-4 p-4">
      <div className="flex items-center justify-between gap-2">
        {/* The way back to today takes the title's place, so nothing else on the line moves. */}
        <h1 className={dayKey === todayKey ? undefined : 'sr-only'}>Diary</h1>
        {dayKey !== todayKey && (
          <button type="button" onClick={() => goTo(todayKey)} className="min-h-11 shrink-0 rounded-full bg-slate-200 px-4 text-sm font-medium dark:bg-slate-800">Today</button>
        )}
        <div className="flex shrink-0 items-center gap-1">
          <button type="button" aria-label="A week earlier" onClick={() => moveWeek(-7)} className="min-h-11 min-w-11 text-xl">‹</button>
          <label htmlFor="diary-day" className="sr-only">Go to a day</label>
          <input
            id="diary-day"
            type="date"
            value={dayKey}
            max={todayKey}
            onChange={(e) => { if (/^\d{4}-\d{2}-\d{2}$/.test(e.target.value)) goTo(e.target.value); }}
            className="min-h-11 rounded-xl border border-slate-500 bg-white dark:bg-slate-950 px-2 text-sm"
          />
          <button type="button" aria-label="A week later" disabled={weekEnd >= todayKey} onClick={() => moveWeek(7)} className="min-h-11 min-w-11 text-xl disabled:opacity-30">›</button>
        </div>
      </div>

      <nav aria-label="Days" className="grid grid-cols-7 gap-1">
        {keys.map((k) => (
          <button
            key={k}
            type="button"
            aria-current={k === dayKey ? 'date' : undefined}
            onClick={() => setDayKey(k)}
            className={`flex min-h-[4.25rem] flex-col items-center justify-center rounded-2xl text-xs ${k === dayKey ? 'on-ink bg-ink text-white dark:bg-slate-100 dark:text-ink' : 'text-slate-700 dark:text-slate-300'}`}
          >
            <span>{dayLabel(k)}</span>{' '}
            <span className="figure text-lg leading-tight">{Number(k.slice(8))}</span>{' '}
            <MealDots entries={entries} dayKey={k} />
          </button>
        ))}
      </nav>

      <BackupNudge now={deps.now} countEntries={deps.store.countActiveEntries ?? countActiveEntries} />

      {dayKey === todayKey && <UpdateApp quiet />}
      {profile && dayKey === todayKey && <BuildPrompt profile={profile} now={now} {...(reported ? { reportedKcal: reported.kcal } : {})} onSaved={(p) => { setProfile(p); onChanged?.(); }} />}

      {news && onRewards && (
        <button type="button" onClick={onRewards} className="flex min-h-12 w-full items-center justify-between gap-3 rounded-2xl bg-yolk-400 px-4 py-2 text-left text-sm font-medium text-ink">
          <span>{`You ${news}`}</span><span className="shrink-0 underline">See</span>
        </button>
      )}

      {loadError && <p role="alert" className="text-sm text-slate-900 dark:text-slate-100">The diary could not be read, so nothing is shown. Nothing has been lost.</p>}

      {loaded && !loadError && (
        <DayFigures
          byMeal={byMeal}
          totals={totals}
          targets={targets}
          {...(profile?.activityLevel ? { activityLevel: profile.activityLevel } : {})}
          {...(reported?.days !== undefined ? { reportedDays: reported.days } : {})}
          score={<ScoreLine key={dayKey} score={scoreDay(totals, dayEntries, targets)} finished={dayKey < todayKey} health={health} {...(scored !== undefined ? { given: scored } : {})} />}
          all={<AllNutrients totals={totals} targets={targets} intake={typeof intake === 'object' ? intake : undefined} allergens={profile?.flaggedAllergens ?? []} />}
          emptyText="Nothing logged on this day."
        />
      )}

      {loaded && !loadError && <div className="divide-y divide-slate-200 py-2 card dark:divide-slate-800">{MEAL_GROUPS.map((g) => {
        const slot = byMeal[g];
        // "Earlier" holds entries logged before slots existed; it is not a time of day, so it appears only when
        // it has something in it.
        if (g === 'earlier' && slot.entryCount === 0) return null;
        const inIt = dayEntries.filter((e) => (g === 'earlier' ? mealTotals([e], dayKey).earlier.entryCount > 0 : e.meal === g));
        const open = copying?.group === g && copying.dayKey === dayKey;
        return (
          <MealSection key={g} group={g} totals={slot} copying={open} onCopy={() => setCopying(open ? null : { group: g, dayKey })} {...(onAdd && g !== 'earlier' ? { onAdd: () => onAdd({ dayKey: dayKey === todayKey ? localDayKey(deps.now()) : dayKey, meal: g }) } : {})}>
            {open && (
              <CopyMeal
                key={dayKey} entries={inIt} dayKey={dayKey} todayKey={todayKey} deps={deps} {...(g !== 'earlier' ? { meal: g } : {})}
                onCopied={(o) => { onCopied?.(o); setReload((n) => n + 1); onChanged?.(); }}
                onClose={() => setCopying(null)}
              />
            )}
            <ul>{inIt.map(row)}</ul>
          </MealSection>
        );
      })}</div>}
      {loaded && !loadError && <CompleteDay dayKey={dayKey} isToday={dayKey === todayKey} empty={dayEntries.length === 0} {...(onChanged ? { onChanged } : {})} />}

      {loaded && !loadError && intake === 'unreadable' && <p role="alert" className="text-sm">Your supplements could not be read. Nothing has been lost.</p>}
      {loaded && !loadError && typeof intake === 'object' && <DayIntake day={intake} {...(onSupplements ? { onSetUp: onSupplements } : {})} />}

      {health && (
        <div className="space-y-2 card">
          <DayTiles health={health} todayKey={todayKey} targets={targets} />
          <DayWorkouts health={health} {...(weightKg !== undefined ? { weightKg } : {})} />
        </div>
      )}
      {health && <SleepCard health={health} {...(dayKey === todayKey && onHealthRead ? { onRead: onHealthRead } : {})} />}
    </main>
  );
}
