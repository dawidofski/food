import 'fake-indexeddb/auto';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import App from '@/App';
import { addEntry, allEntriesIncludingTombstones, eraseEverything, getFileHandle, getHealthDay, getProfile, putProfile } from '@/data/db';
import { exportAll } from '@/data/exportImport';
import { localDayKey } from '@/domain/dayBoundary';
import { backupNow, backupStatus, chooseBackupFile } from '@/state/fileBackup';
import { connectHealth, isConnected, readHealth } from '@/state/healthApp';
import { askApp, isApp } from '@/state/native';
import { widgetDay } from '@/ui/widgetDay';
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
  answers = { 'health.read': () => ({ state: 'read', readings: readings() }), 'health.allow': () => 'allowed', 'file.may': () => true, 'widget.pin': () => true };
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
  test('readings it cannot understand change nothing', async () => {
    answers['health.read'] = () => ({ state: 'read', readings: { v: 1, days: 'many' } });
    await expect(connectHealth()).rejects.toThrow();
    expect(await getHealthDay(localDayKey(new Date()))).toBeUndefined();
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
  test('a file that is gone is said, and never counted as saved', async () => {
    await chooseBackupFile();
    const before = (await getFileHandle('autoBackup'))!.lastWrittenAt;
    answers['file.write'] = () => refuse('NotFoundError', 'that file is not there any more');
    expect((await backupNow()).state).not.toBe('written');
    expect((await getFileHandle('autoBackup'))!.lastWrittenAt).toBe(before);
    answers['file.may'] = () => false;
    expect(await backupStatus()).toMatchObject({ kind: 'blocked' });
  });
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
  }, 20000);
});
