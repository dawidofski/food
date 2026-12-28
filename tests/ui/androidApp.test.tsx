import 'fake-indexeddb/auto';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import App from '@/App';
import { eraseEverything as erase, addEntry, allEntriesIncludingTombstones, deleteEntry, eraseEverything, getFileHandle, getHealthDay, getProfile, putFileHandle, putActivities, putHealthDay, putProfile, saveWorkouts } from '@/data/db';
import { exportAll, importAll } from '@/data/exportImport';
import { localDayKey } from '@/domain/dayBoundary';
import { backupNow, backupOnOpen, backupStatus, chooseBackupFile } from '@/state/fileBackup';
import { connectHealth, disconnectHealth, isConnected, readHealth, saidLater } from '@/state/healthApp';
import { keepInApp } from '@/state/keep';
import { askApp, isApp } from '@/state/native';
import { lookForUpdateIfDue } from '@/state/appUpdate';
import UpdateApp from '@/ui/components/UpdateApp';
import { refreshWidgets, widgetDay } from '@/ui/widgetDay';
import { sharedStats, SHARED_DAYS } from '@/state/shareStats';
import type { ClassificationFlags } from '@/types/nutrients';
import { ownerProfile } from '../fixtures/profile';

/** The Android app around the page, as `android/` answers it. `asked` holds every request; `answers` what each gets. */
type W = Window & { FoodDiaryAndroid?: unknown; fdNative?: (r: unknown) => void };
const w = window as W;
let asked: { what: string; data: any }[] = [];
let answers: Record<string, (data: any) => unknown> = {};
const refuse = (name: string, message: string) => { throw Object.assign(new Error(message), { name }); };
const say = (event: string, value: unknown) => act(() => { w.fdNative!({ event, value }); });
const of = (what: string) => asked.filter((a) => a.what === what);

const flags: ClassificationFlags = { processedMeat: false, redMeat: false, sweetDrink: false, alcohol: false, novaGroup: 1, refinedGrain: false, vegetable: false, fruit: false, legume: false, oilyFish: false };
const eaten = (id: string, energyKcal: number, more = {}) => ({
  id, at: new Date().toISOString(), rawText: id, resolution: 'local' as const, items: [{ source: 'dataset' as const, foodId: 'f1', grams: 100, classification: flags }],
  nutrients: { energyKcal, proteinG: 10, carbG: 20, fatG: 5 }, coverage: { energyKcal: 'known' as const, proteinG: 'known' as const, carbG: 'known' as const, fatG: 'known' as const },
  classification: flags, warningsShown: [], userAction: 'added' as const, state: 'active' as const, ...more,
});
const readings = () => ({ v: 2, days: [{ date: localDayKey(new Date()), steps: 8000 }], weights: [], activities: [] });

beforeEach(async () => {
  await eraseEverything();
  asked = [];
  answers = { 'health.read': () => ({ state: 'read', readings: readings() }), 'health.allow': () => 'allowed', 'file.may': () => true, 'widget.pin': () => true, 'history.have': () => ({}) };
  w.FoodDiaryAndroid = {
    post: (m: string) => {
      const { id, what, data } = JSON.parse(m);
      asked.push({ what, data });
      queueMicrotask(() => {
        try {
          w.fdNative?.({ id, value: answers[what]?.(data) ?? null });
        } catch (e) {
          w.fdNative?.({ id, error: { name: (e as Error).name, message: (e as Error).message } });
        }
      });
    },
    dark: () => false, version: () => '1.7', updates: () => 'https://example.com/new',
    kept: () => '', keepAll: () => undefined, keep: () => undefined, forget: () => undefined,
  };
});
afterEach(() => { cleanup(); vi.useRealTimers(); delete w.FoodDiaryAndroid; });

describe('the way between the page and the app', () => {
  test('an answer goes to the one who asked, and a failure keeps its name', async () => {
    answers.a = () => 1;
    answers.b = () => refuse('NotFoundError', 'gone');
    await expect(askApp('a')).resolves.toBe(1);
    await expect(askApp('b')).rejects.toMatchObject({ name: 'NotFoundError', message: 'gone' });
  });
  test('in a browser there is no app', async () => {
    delete w.FoodDiaryAndroid;
    expect(isApp()).toBe(false);
    await expect(askApp('a')).rejects.toMatchObject({ name: 'NotSupportedError' });
  });
});

describe('the first time it is opened', () => {
  test('a backup file brings the whole diary, and the questions are over', async () => {
    await putProfile(ownerProfile);
    await addEntry(eaten('from chrome', 300));
    const file = new File([await (await exportAll()).text()], 'food-diary-backup.json');
    await eraseEverything();
    const { container } = render(<App />);
    await screen.findByText('Do you already have a diary?');
    fireEvent.change(container.querySelector('input[type=file]')!, { target: { files: [file] } });
    expect(await screen.findByRole('button', { name: 'Diary' }, { timeout: 8000 })).toBeTruthy();
    expect((await allEntriesIncludingTombstones()).map((e) => e.id)).toEqual(['from chrome']);
    expect(await getProfile()).toMatchObject({ weightLog: ownerProfile.weightLog });
  }, 20000);
  test('a wrong file is refused in words and nothing is stored', async () => {
    const { container } = render(<App />);
    await screen.findByText('Do you already have a diary?');
    fireEvent.change(container.querySelector('input[type=file]')!, { target: { files: [new File(['{}'], 'other.json')] } });
    expect((await screen.findByRole('alert')).textContent).toMatch(/not a Food Diary export.*Nothing was changed/);
    expect(await allEntriesIncludingTombstones()).toEqual([]);
  });
});

describe('Samsung Health', () => {
  beforeEach(() => putProfile(ownerProfile));

  test('asks once, connects, and the figures are stored', async () => {
    render(<App />);
    fireEvent.click(await screen.findByRole('button', { name: 'Connect' }, { timeout: 8000 }));
    await waitFor(async () => expect((await getHealthDay(localDayKey(new Date())))?.steps).toBe(8000));
    expect(isConnected()).toBe(true);
    await waitFor(() => expect(screen.queryByText('Show your Samsung Health figures here?')).toBeNull());
  }, 20000);
  test('"Not now" is remembered, and nothing is read before a yes', async () => {
    const { unmount } = render(<App />);
    fireEvent.click(await screen.findByRole('button', { name: 'Not now' }, { timeout: 8000 }));
    unmount();
    render(<App />);
    await screen.findByRole('button', { name: 'Diary' }, { timeout: 8000 });
    expect(screen.queryByText('Show your Samsung Health figures here?')).toBeNull();
    expect(of('health.read')).toEqual([]);
  }, 20000);
  test('a phone that allowed nothing is not called connected', async () => {
    answers['health.allow'] = () => 'refused';
    expect(await connectHealth()).toEqual({ state: 'refused' });
    expect(isConnected()).toBe(false);
  });
  test('coming back within a minute does not read again, and the button does', async () => {
    await connectHealth();
    expect(await readHealth()).toEqual({ state: 'skipped' });
    expect(of('health.read')).toHaveLength(1);
    expect(await readHealth(true)).toMatchObject({ state: 'stored', empty: false });
    expect(of('health.read')).toHaveLength(2);
  });
  test('an answer that arrives after an erase, or after stopping, is thrown away', async () => {
    for (const stop of [erase, async () => disconnectHealth()]) {
      await putProfile(ownerProfile);
      await connectHealth();
      await erase();
      localStorage.setItem('fd.healthLink.paired', 'android-app');
      let answer: () => void = () => undefined;
      const { FoodDiaryAndroid: h } = w as unknown as { FoodDiaryAndroid: { post: (m: string) => void } };
      const post = h.post;
      h.post = (m) => { if (JSON.parse(m).what === 'health.read') answer = () => post(m); else post(m); };
      const reading = readHealth(true);
      await stop();
      answer();
      expect(await reading).toEqual({ state: 'skipped' });
      h.post = post;
      expect(await getHealthDay(localDayKey(new Date()))).toBeUndefined();
      expect(localStorage.getItem('fd.healthLink.last')).toBeNull();
    }
  });
  test('a night that is missing says why, and the button that fixes it works', async () => {
    const day = (date: string, more = {}) => ({ date, steps: 8000, ...more });
    const today = localDayKey(new Date());
    const gives = (r: object) => { answers['health.read'] = () => ({ state: 'read', readings: { ...readings(), ...r } }); };
    gives({ days: [day(today)], no: ['sleep'] });
    await connectHealth();
    render(<App />);
    const card = await screen.findByTestId('no-sleep', {}, { timeout: 8000 });
    expect(card.textContent).toMatch(/Food Diary is not allowed to read your sleep yet/);
    expect(screen.queryByText(/Samsung Health had shared no sleep/)).toBeNull();
    // Android no longer asks: its own page opens, and that is said.
    fireEvent.click(screen.getByRole('button', { name: 'Allow sleep' }));
    await screen.findByText(/Switch on Sleep for Food Diary there/);
    expect(of('health.settings')).toHaveLength(1);
    // Allowed, but Samsung Health passed no sleep on.
    gives({ days: [day(today)] });
    fireEvent.click(screen.getByRole('button', { name: 'Check again' }));
    await screen.findByText(/Health Connect holds none for the last 30 days/);
    expect(screen.queryByRole('button', { name: 'Allow sleep' })).toBeNull();
    // Nights before this one.
    gives({ days: [day('2026-01-02', { sleepMinutes: 400 }), day(today)] });
    fireEvent.click(screen.getByRole('button', { name: 'Check again' }));
    await screen.findByText(/This night has not come through yet/);
    gives({ days: [day(today, { sleepMinutes: 450 })] });
    fireEvent.click(screen.getByRole('button', { name: 'Check again' }));
    await waitFor(() => expect(screen.getByTestId('sleep').textContent).toMatch(/7 h 30 min/));
    expect(screen.queryByTestId('no-sleep')).toBeNull();
  }, 20000);
  test('stopping is an answer: the question does not come back', () => {
    disconnectHealth();
    expect(saidLater()).toBe(true);
  });
  test('readings it cannot understand change nothing', async () => {
    answers['health.read'] = () => ({ state: 'read', readings: { v: 1, days: 'many' } });
    await expect(connectHealth()).rejects.toThrow();
    expect(await getHealthDay(localDayKey(new Date()))).toBeUndefined();
  });
});

describe('settings kept by the app as well', () => {
  /** The app's own copy, which outlives a web view that was closed before it wrote its own. */
  let held: Record<string, string> | null;
  let stop = () => {};
  const start = () => { stop(); stop = keepInApp(); };
  beforeEach(() => {
    held = null;
    Object.assign(w.FoodDiaryAndroid as object, {
      kept: () => (held === null ? '' : JSON.stringify(held)),
      keepAll: (s: string) => { held = JSON.parse(s); },
      keep: (k: string, v: string) => { held![k] = v; },
      forget: (k: string) => { delete held![k]; },
    });
  });
  afterEach(() => { stop(); stop = () => {}; });

  test('what the web view lost comes back, and what was removed stays removed', async () => {
    localStorage.setItem('fd.theme', 'dark');
    localStorage.setItem('other', '1');
    start();
    expect(held).toEqual({ 'fd.theme': 'dark' });
    await putProfile(ownerProfile);
    localStorage.removeItem('fd.theme');
    stop();
    // The web view closes before it wrote any of that.
    localStorage.clear();
    localStorage.setItem('fd.theme', 'dark');
    localStorage.setItem('other', '1');
    start();
    expect(await getProfile()).toEqual(ownerProfile);
    expect(localStorage.getItem('fd.theme')).toBeNull();
    expect(localStorage.getItem('other')).toBe('1');
    localStorage.clear();
  });
  test('erasing everything erases the app’s copy too', async () => {
    start();
    await putProfile(ownerProfile);
    expect(Object.keys(held!)).toContain('fd.profile');
    await erase();
    expect(held).toEqual({});
  });
});

describe('the backup file', () => {
  beforeEach(async () => {
    await putProfile(ownerProfile);
    answers['file.pick'] = () => ({ uri: 'content://files/1', name: 'food-diary-backup (1).json' });
  });

  test('is picked in the phone’s window, written whole, and called by the name it got', async () => {
    await addEntry(eaten('oats', 300));
    expect(await chooseBackupFile()).toMatchObject({ state: 'written', name: 'food-diary-backup (1).json' });
    const [write] = of('file.write');
    expect(write!.data.uri).toBe('content://files/1');
    expect(JSON.parse(write!.data.text).entries).toHaveLength(1);
    expect(await getFileHandle('autoBackup')).toMatchObject({ handle: { app: true, uri: 'content://files/1' } });
  });
  test('a closed window leaves everything as it was', async () => {
    answers['file.pick'] = () => null;
    expect(await chooseBackupFile()).toBeUndefined();
    expect(await getFileHandle('autoBackup')).toBeUndefined();
  });
  test('a write that was cut short is said, and is tried again', async () => {
    await chooseBackupFile();
    answers['file.write'] = () => refuse('OperationError', 'the write did not finish');
    expect(await backupNow()).toMatchObject({ state: 'failed' });
    expect(await backupStatus()).toMatchObject({ kind: 'ready', unfinished: true, lastWrittenAt: null });
    answers['file.write'] = () => null;
    expect(await backupOnOpen()).toMatchObject({ state: 'written' });
    expect(await backupStatus()).not.toHaveProperty('unfinished');
  });
  test('coming back to an app that stayed open saves when a day has passed', async () => {
    await chooseBackupFile();
    await putFileHandle({ ...(await getFileHandle('autoBackup'))!, lastWrittenAt: '2026-01-01T00:00:00.000Z' });
    render(<App />);
    await screen.findByRole('button', { name: 'Diary' }, { timeout: 8000 });
    await waitFor(() => expect(of('file.write')).toHaveLength(2));
    await waitFor(async () => expect((await getFileHandle('autoBackup'))!.lastWrittenAt! > '2026-02').toBe(true));
    await putFileHandle({ ...(await getFileHandle('autoBackup'))!, lastWrittenAt: '2026-01-01T00:00:00.000Z' });
    act(() => { document.dispatchEvent(new Event('visibilitychange')); });
    await waitFor(() => expect(of('file.write')).toHaveLength(3));
  }, 20000);
  test('choosing another file while the old one is being written keeps the new one', async () => {
    await chooseBackupFile();
    let finish: () => void = () => undefined;
    const wait = new Promise<void>((r) => { finish = r; });
    const { FoodDiaryAndroid: h } = w as unknown as { FoodDiaryAndroid: { post: (m: string) => void } };
    const post = h.post;
    h.post = (m) => { const r = JSON.parse(m); if (r.what === 'file.write' && r.data.uri.endsWith('/1')) void wait.then(() => post(m)); else post(m); };
    const old = backupNow();
    answers['file.pick'] = () => ({ uri: 'content://files/2', name: 'new.json' });
    const chosen = chooseBackupFile(new Date(Date.now() + 1000));
    await new Promise((r) => setTimeout(r, 50));
    finish();
    await old;
    expect(await chosen).toMatchObject({ state: 'written', name: 'new.json' });
    expect(await getFileHandle('autoBackup')).toMatchObject({ name: 'new.json', lastWrittenAt: expect.any(String) });
    expect(of('file.write').at(-1)!.data.uri).toBe('content://files/2');
  });
  test('a file that is gone is said, and never counted as saved', async () => {
    await chooseBackupFile();
    const before = (await getFileHandle('autoBackup'))!.lastWrittenAt;
    answers['file.write'] = () => refuse('NotFoundError', 'that file is not there any more');
    expect(before).toBeDefined();
    expect(await backupNow()).toMatchObject({ state: 'failed', reason: expect.stringMatching(/not there|moved|deleted|gone|found/) });
    expect((await getFileHandle('autoBackup'))!.lastWrittenAt).toBeUndefined();
    answers['file.may'] = () => false;
    expect(await backupStatus()).toMatchObject({ kind: 'blocked' });
  });
});

describe('bringing a diary into an app that is already in use', () => {
  test('joins the health days, the weigh-ins and the allergens, and this phone wins where both have one', async () => {
    await putProfile({ ...ownerProfile, weightLog: [{ date: '2026-01-01', kg: 80 }], flaggedAllergens: ['peanuts'], goal: { kind: 'lose' } });
    await putHealthDay({ date: '2026-12-01', sleepScore: 81, steps: 100 });
    const file = new File([await (await exportAll()).text()], 'b.json');
    await erase();
    const { goal: _goal, ...noGoal } = { ...ownerProfile, goal: undefined };
    await putProfile({ ...noGoal, weightLog: [{ date: '2026-12-01', kg: 78 }], flaggedAllergens: ['milk'] });
    localStorage.setItem('fd.healthLink.paired', 'android-app');
    answers['health.read'] = () => ({ state: 'read', readings: { ...readings(), days: [{ date: '2026-12-01', steps: 9000, avgHr: 60 }] } });
    await readHealth(true);
    expect((await importAll(file, 'merge')).added).toBe(1);
    expect(await getHealthDay('2026-12-01')).toMatchObject({ sleepScore: 81, avgHr: 60 });
    expect(await getProfile()).toMatchObject({ weightLog: [{ date: '2026-01-01', kg: 80 }, { date: '2026-12-01', kg: 78 }], goal: { kind: 'lose' } });
    expect((await getProfile())!.flaggedAllergens.sort()).toEqual(['milk', 'peanuts']);
  });
  test('when a copy was last made, and "Not now", stay with the phone they are about', async () => {
    disconnectHealth();
    localStorage.setItem('fd.lastExportAt', '2026-12-01T00:00:00.000Z');
    const { settings } = JSON.parse(await (await exportAll()).text());
    expect(Object.keys(settings)).not.toEqual(expect.arrayContaining(['fd.lastExportAt']));
    expect(Object.keys(settings)).not.toEqual(expect.arrayContaining(['fd.healthApp.later']));
  });
});

describe('the phone’s back button', () => {
  test('closes an opened entry, and leaves the app only when nothing is open', async () => {
    await putProfile(ownerProfile);
    await addEntry(eaten('porridge', 300, { meal: 'breakfast' }));
    render(<App />);
    fireEvent.click(await screen.findByRole('button', { name: /^porridge/ }, { timeout: 8000 }));
    await screen.findByText('Back to the diary');
    const back = () => { let did = false; act(() => { did = (w as unknown as { fdBack: () => boolean }).fdBack(); }); return did; };
    expect(back()).toBe(true);
    expect(screen.queryByText('Back to the diary')).toBeNull();
    expect(back()).toBe(false);
  }, 20000);
});

describe('the widgets', () => {
  beforeEach(() => putProfile(ownerProfile));

  test('are told today, and what a new day starts with', async () => {
    await addEntry(eaten('oats', 300, { meal: 'breakfast' }));
    const d = await widgetDay(new Date());
    expect(d.date).toBe(localDayKey(new Date()));
    expect(d.now.parts).toHaveLength(1);
    expect(d.now.parts[0]).toMatchObject({ meal: 'breakfast' });
    expect(d.now.word).toBe('kcal left');
    expect(d.now).toMatchObject({ protein: '10', carbs: '20', fat: '5' });
    expect(d.fresh).toMatchObject({ parts: [], protein: '0', proteinShare: 0 });
    expect(d.fresh.score).toBeUndefined();
  });
  test('a figure that is not known is never shown as nothing', async () => {
    await addEntry(eaten('mystery', 300, { nutrients: { energyKcal: 300 }, coverage: { energyKcal: 'known', proteinG: 'unknown', carbG: 'unknown', fatG: 'unknown' } }));
    expect((await widgetDay(new Date())).now).toMatchObject({ protein: '?', carbs: '?', fat: '?' });
  });
  test('past the goal, the meals fill the dial and the goal is marked on it', async () => {
    await addEntry(eaten('feast', 9000));
    const { now } = await widgetDay(new Date());
    expect(now.parts.reduce((n, p) => n + p.share, 0)).toBeCloseTo(1);
    expect(now.goalAt).toBeGreaterThan(0);
    expect(now.goalAt).toBeLessThan(1);
  });
  test('are told when the app opens, and their button opens adding food', async () => {
    render(<App />);
    await screen.findByRole('button', { name: 'Diary' }, { timeout: 8000 });
    await waitFor(() => expect(of('widget.set').length).toBeGreaterThan(0));
    say('do', 'log');
    expect(await screen.findByRole('dialog')).toBeTruthy();
    // Asked again with nothing typed it starts over; with something typed it leaves that alone.
    fireEvent.change(document.querySelector('#entry-text')!, { target: { value: '2 eggs' } });
    say('do', 'log');
    expect(document.querySelector<HTMLTextAreaElement>('#entry-text')!.value).toBe('2 eggs');
  }, 20000);
  test('follow a deleted entry', async () => {
    await addEntry(eaten('oats', 300));
    render(<App />);
    await screen.findByRole('button', { name: 'Diary' }, { timeout: 8000 });
    await waitFor(() => expect(of('widget.set').at(-1)?.data.now.parts).toHaveLength(1));
    await deleteEntry('oats');
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
    act(() => { document.dispatchEvent(new Event('visibilitychange')); });
    delete (document as { visibilityState?: unknown }).visibilityState;
    await waitFor(() => expect(of('widget.set').at(-1)?.data.now.parts).toHaveLength(0));
  }, 20000);
  test('a tap before the first questions are answered is kept until they are', async () => {
    await erase();
    render(<App />);
    await screen.findByText('Do you already have a diary?');
    say('do', 'log');
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /skip/i }));
    expect(await screen.findByRole('dialog')).toBeTruthy();
  }, 20000);
});

describe('the figures other apps may read', () => {
  const ago = (days: number, h = 12) => { const d = new Date(); d.setDate(d.getDate() - days); d.setHours(h, 0, 0, 0); return d; };

  test('are the last thirty days, with what is not known left out', async () => {
    await putProfile({ ...ownerProfile, weightLog: [{ date: localDayKey(ago(1)), kg: 70 }], flaggedAllergens: ['peanut'] });
    await addEntry(eaten('oats', 300, { meal: 'breakfast' }));
    await addEntry(eaten('mystery', 200, { nutrients: { energyKcal: 200 }, coverage: { energyKcal: 'known', proteinG: 'unknown', carbG: 'unknown', fatG: 'unknown' } }));
    await putHealthDay({ date: localDayKey(ago(1)), steps: 8000, sleepMinutes: 450, bedAt: 690, wakeAt: 440, typed: ['steps'] });
    const s = await sharedStats(new Date());
    expect(s).toMatchObject({ v: 1, date: localDayKey(new Date()), weight: { kg: 70 } });
    expect(s.days).toHaveLength(SHARED_DAYS);
    const [was, now] = s.days.slice(-2);
    expect(now!.food).toMatchObject({ entries: 2, nutrients: { energyKcal: 500, proteinG: 10 }, mealsKcal: { breakfast: 300, other: 200 } });
    expect(now!.food).toHaveProperty('atLeast', expect.arrayContaining(['proteinG', 'carbG', 'fatG']));
    expect(now!.food).not.toHaveProperty('nutrients.zincMg');
    expect(was!.food).toEqual({ entries: 0 });
    expect(was!.health).toEqual({ steps: 8000, sleepMinutes: 450, bedAt: '23:30', wakeAt: '07:20', weightKg: 70 });
    // The first day nothing at all is known about says so by saying nothing.
    expect(s.days[0]).toMatchObject({ health: {}, workouts: [], activities: [] });
    for (const secret of ['oats', 'mystery', 'peanut', ownerProfile.dob!]) expect(JSON.stringify(s)).not.toContain(secret);
  });
  test('a workout the watch saw too is there once', async () => {
    await putProfile(ownerProfile);
    const [startAt, endAt] = [ago(1, 10).toISOString(), ago(1, 11).toISOString()];
    await saveWorkouts([{ id: 'hevy:1', title: 'Push', startAt, endAt, exercises: [{ title: 'Bench press', sets: [{ type: 'normal', weightKg: 50, reps: 10 }] }] }]);
    await putActivities([{ id: 'a', type: 70, startAt, endAt, kcal: 320, avgHr: 118 }, { id: 'b', type: 79, startAt: ago(1, 17).toISOString(), endAt: ago(1, 18).toISOString(), distanceM: 2400 }]);
    const day = (await sharedStats(new Date())).days.at(-2)!;
    expect(day.workouts).toEqual([{ title: 'Push', startAt, minutes: 60, volumeKg: 500, exercises: 1, records: 0, kcal: 320, kcalIsEstimate: false, avgHr: 118 }]);
    expect(day.activities).toEqual([expect.objectContaining({ title: 'Walk', minutes: 60, distanceM: 2400 })]);
  });
  test('follow what is logged, and are empty after erasing', async () => {
    await putProfile(ownerProfile);
    await addEntry(eaten('oats', 300));
    await refreshWidgets();
    expect(of('stats.set').at(-1)!.data.days.at(-1).food.entries).toBe(1);
    await eraseEverything();
    await refreshWidgets();
    expect(of('stats.set').at(-1)!.data).toMatchObject({ rewards: { points: 0 }, targets: { isGeneric: true } });
    expect(of('stats.set').at(-1)!.data.days.at(-1).food.entries).toBe(0);
  });
});

describe('a newer version of the app', () => {
  const press = async (name: string) => { const b = await screen.findByRole('button', { name }); await act(async () => { fireEvent.click(b); }); };

  test('is looked for once a day, offered on the first page, and handed to Android', async () => {
    await putProfile(ownerProfile);
    answers['update.check'] = () => 8;
    let done: (v: string) => void = () => undefined;
    answers['update.install'] = () => 'asked';
    render(<App />);
    expect(await screen.findByText('Version 1.8 is ready')).toBeInTheDocument();
    await lookForUpdateIfDue();
    expect(of('update.check')).toHaveLength(1);
    await lookForUpdateIfDue(new Date(Date.now() + 86_400_000));
    expect(of('update.check')).toHaveLength(2);
    // The download, as it goes along.
    const { FoodDiaryAndroid: h } = w as unknown as { FoodDiaryAndroid: { post: (m: string) => void } };
    const post = h.post;
    h.post = (m) => { const r = JSON.parse(m); if (r.what === 'update.install') done = (value) => w.fdNative!({ id: r.id, value }); else post(m); };
    await press('Update app');
    say('update', 0.42);
    expect(screen.getByText('Fetching it, 42%')).toBeInTheDocument();
    act(() => done('asked'));
    expect(await screen.findByText(/Android now asks whether to update/)).toBeInTheDocument();
  });

  test('the news shows as soon as it comes, on a page that was already open', async () => {
    await putProfile(ownerProfile);
    let answer: (v: unknown) => void = () => undefined;
    const { FoodDiaryAndroid: h } = w as unknown as { FoodDiaryAndroid: { post: (m: string) => void } };
    const post = h.post;
    h.post = (m) => { const r = JSON.parse(m); if (r.what === 'update.check') answer = (value) => w.fdNative!({ id: r.id, value }); else post(m); };
    render(<App />);
    await screen.findByRole('heading', { name: 'Diary' });
    await waitFor(() => expect(screen.getByTestId('day-score')).toBeInTheDocument());
    expect(screen.queryByTestId('update')).toBeNull();
    await act(async () => { answer(8); });
    expect(await screen.findByText('Version 1.8 is ready')).toBeInTheDocument();
  });

  test('the diary opens at its top after the first questions', async () => {
    render(<App />);
    await screen.findByLabelText(/date of birth/i);
    document.documentElement.scrollTop = 400;
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /skip for now/i })); });
    await screen.findByRole('heading', { name: 'Diary' });
    expect(document.documentElement.scrollTop).toBe(0);
  });

  test('without leave to install it says where to give it, and the button stays', async () => {
    localStorage.setItem('fd.update', JSON.stringify({ latest: 8, at: new Date().toISOString() }));
    answers['update.install'] = () => 'allow';
    render(<UpdateApp />);
    await press('Update app');
    expect(await screen.findByText(/Allow from this source/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Update app' })).toBeEnabled();
  });

  test('none newer, or no connection, is said when asked and is silent on the first page', async () => {
    answers['update.check'] = () => 7;
    const { unmount } = render(<UpdateApp />);
    await press('Look now');
    expect(await screen.findByText('This is the newest one.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Update app' })).toBeNull();
    answers['update.check'] = () => refuse('AbortError', 'the download page could not be reached');
    await press('Look now');
    expect(await screen.findByText(/the download page could not be reached/)).toBeInTheDocument();
    unmount();
    const { container } = render(<UpdateApp quiet />);
    expect(container).toBeEmptyDOMElement();
  });

  test('once updated, the news is over', () => {
    localStorage.setItem('fd.update', JSON.stringify({ latest: 7, at: new Date().toISOString() }));
    const { container } = render(<UpdateApp quiet />);
    expect(container).toBeEmptyDOMElement();
  });
});
