import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, expect, test } from 'vitest';
import { addEntry, allEntriesIncludingTombstones, eraseEverything, putProfile } from '@/data/db';
import { loadFoods, resetFoodRepository } from '@/data/foodRepository';
import { localDayKey } from '@/domain/dayBoundary';
import { NO_FLAGS } from '@/domain/customFoods';
import { sameTags } from '@/domain/entryDetails';
import { defaultDeps, type FlowDeps, type Outcome } from '@/state/useEntryFlow';
import type { DiaryEntry } from '@/types/diary';
import LoggedToast from '@/ui/components/LoggedToast';
import Diary from '@/ui/screens/Diary';
import { ownerProfile } from '../fixtures/profile';

const fromDisk = (async (url: string) => {
  const rel = String(url).replace(import.meta.env.BASE_URL, '');
  return { ok: true, status: 200, text: async () => readFileSync(resolve(__dirname, '../../public', rel), 'utf8') } as Response;
}) as typeof fetch;
/** A Wednesday, just after noon. */
const NOW = new Date(2026, 5, 17, 12, 30);
const { ai: _off, ...noAi } = defaultDeps;
const deps: FlowDeps = { ...noAi, now: () => NOW, loadData: () => loadFoods(fromDisk) };
const at = (back: number, h: number) => new Date(2026, 5, 17 - back, h);
const day = (back: number) => localDayKey(at(back, 12));

beforeAll(async () => { resetFoodRepository(); await loadFoods(fromDisk); }, 60_000);
beforeEach(async () => { await eraseEverything(); await putProfile(ownerProfile); });
afterEach(cleanup);

/** An entry of real foods from the list, by the words that find them. */
async function ate(words: string, grams: number, when: Date, over: Partial<DiaryEntry> = {}): Promise<DiaryEntry> {
  const food = deps.lookup.search(words, 1)[0]!.food;
  const e: DiaryEntry = {
    id: globalThis.crypto.randomUUID(), at: when.toISOString(), loggedAt: when.toISOString(), eatenAt: when.toISOString(), rawText: words, meal: 'dinner', resolution: 'local',
    items: [{ source: 'dataset', foodId: food.id, grams, classification: NO_FLAGS }],
    nutrients: { energyKcal: 100 }, coverage: { energyKcal: 'known' }, classification: NO_FLAGS, warningsShown: [], userAction: 'added', state: 'active', ...over,
  };
  await addEntry(e);
  return e;
}
const live = async (dayKey: string) => (await allEntriesIncludingTombstones()).filter((e) => e.state === 'active' && e.userAction !== 'cancelled' && localDayKey(e.at) === dayKey);
const click = async (name: RegExp | string) => { const b = await screen.findByRole('button', { name }); await act(async () => { fireEvent.click(b); }); };
const goToDay = async (key: string) => { await act(async () => { fireEvent.change(await screen.findByLabelText('Go to a day'), { target: { value: key } }); }); };

test('yesterday’s dinner is copied to today, entry by entry, and one Undo takes it all back', async () => {
  const first = await ate('apple raw', 150, at(1, 20), { tags: ['delivery'] });
  await ate('banana raw', 120, at(1, 21));
  await ate('orange raw', 130, at(1, 8), { meal: 'breakfast' });
  const told: Outcome[] = [];
  render(<Diary deps={deps} onCopied={(o) => told.push(o)} />);
  await goToDay(day(1));
  await click('Copy dinner to another day');
  await click('Copy to today, dinner');
  await waitFor(() => expect(told).toHaveLength(1));

  const copies = await live(day(0));
  expect(copies.map((e) => e.rawText).sort()).toEqual(['apple raw', 'banana raw']);
  const apple = copies.find((e) => e.rawText === 'apple raw')!;
  expect(apple).toMatchObject({ meal: 'dinner', eatenAt: NOW.toISOString(), loggedAt: NOW.toISOString(), tags: ['delivery'] });
  expect(apple.id).not.toBe(first.id);
  expect(apple.items.map((i) => [i.foodId, i.grams])).toEqual([[first.items[0]!.foodId, 150]]);
  expect(await live(day(1))).toHaveLength(3);
  expect(screen.queryByRole('region', { name: 'Copy this meal' })).toBeNull();

  expect(told[0]!.lines).toHaveLength(2);
  render(<LoggedToast outcome={told[0]!} todayKey={day(0)} onUndone={() => undefined} onDone={() => undefined} />);
  expect(screen.getByText('Copied to today, dinner')).toBeInTheDocument();
  await click('Undo');
  await screen.findByText('Taken back out.');
  expect(await live(day(0))).toHaveLength(0);
  expect(await live(day(1))).toHaveLength(3);
});

test('it can go to another earlier day and another meal, and the time is then not known', async () => {
  await ate('apple raw', 150, at(3, 20));
  render(<Diary deps={deps} />);
  await goToDay(day(3));
  await click('Copy dinner to another day');
  const panel = screen.getByRole('region', { name: 'Copy this meal' });
  fireEvent.click(within(panel).getByRole('button', { name: 'Lunch' }));
  fireEvent.change(within(panel).getByLabelText('Another day'), { target: { value: day(2) } });
  await act(async () => { fireEvent.click(within(panel).getByRole('button', { name: /^Copy to .*, lunch$/ })); });
  await waitFor(async () => expect(await live(day(2))).toHaveLength(1));
  const [e] = await live(day(2));
  expect(e).toMatchObject({ meal: 'lunch', timeUnknown: true });
  expect(e).not.toHaveProperty('eatenAt');
});

test('from today the copy goes to yesterday unless another day is chosen, never to a day to come', async () => {
  await ate('apple raw', 150, at(0, 9), { meal: 'breakfast' });
  render(<Diary deps={deps} />);
  await click('Copy breakfast to another day');
  expect(screen.getByRole('button', { name: 'Copy to yesterday, breakfast' })).toBeInTheDocument();
  expect(within(screen.getByRole('region', { name: 'Copy this meal' })).getByLabelText('Another day')).toHaveAttribute('max', day(0));
});

test('an empty meal has nothing to copy', async () => {
  await ate('apple raw', 150, at(0, 9), { meal: 'breakfast' });
  render(<Diary deps={deps} />);
  await screen.findByRole('button', { name: 'Copy breakfast to another day' });
  expect(screen.queryByRole('button', { name: 'Copy lunch to another day' })).toBeNull();
});

test('a warning still comes up; leaving that one out copies the rest', async () => {
  await ate('soy sauce', 100, at(1, 20));
  await ate('apple raw', 150, at(1, 21));
  const told: Outcome[] = [];
  render(<Diary deps={deps} onCopied={(o) => told.push(o)} />);
  await goToDay(day(1));
  await click('Copy dinner to another day');
  await click('Copy to today, dinner');
  await screen.findByTestId('warning-gate');
  expect(await live(day(0))).toHaveLength(0);
  await click('Leave this one out');
  await waitFor(() => expect(told).toHaveLength(1));
  expect((await live(day(0))).map((e) => e.rawText)).toEqual(['apple raw']);
});

test('stopping at a warning keeps what was already copied and says so', async () => {
  await ate('apple raw', 150, at(1, 20));
  await ate('soy sauce', 100, at(1, 21));
  await ate('banana raw', 120, at(1, 22));
  const told: Outcome[] = [];
  render(<Diary deps={deps} onCopied={(o) => told.push(o)} />);
  await goToDay(day(1));
  await click('Copy dinner to another day');
  await click('Copy to today, dinner');
  await screen.findByTestId('warning-gate');
  await click('Stop copying');
  await waitFor(() => expect(told).toHaveLength(1));
  expect((await live(day(0))).map((e) => e.rawText)).toEqual(['apple raw']);
  expect(screen.queryByTestId('warning-gate')).toBeNull();
});

test('an entry whose food is gone is named, and the rest is copied', async () => {
  await ate('apple raw', 150, at(1, 20), { rawText: 'zzqx stew', items: [{ source: 'custom', foodId: 'gone', grams: 100, classification: NO_FLAGS }] });
  await ate('banana raw', 120, at(1, 21));
  render(<Diary deps={deps} />);
  await goToDay(day(1));
  await click('Copy dinner to another day');
  await click('Copy to today, dinner');
  expect(await screen.findByText(/Not copied.*zzqx stew/)).toBeInTheDocument();
  expect((await live(day(0))).map((e) => e.rawText)).toEqual(['banana raw']);
});

test('figures corrected by hand are copied as they were set', async () => {
  await ate('apple raw', 150, at(1, 20), { nutrients: { energyKcal: 123 }, correctedKeys: ['energyKcal'] });
  render(<Diary deps={deps} />);
  await goToDay(day(1));
  await click('Copy dinner to another day');
  await click('Copy to today, dinner');
  await waitFor(async () => expect(await live(day(0))).toHaveLength(1));
  expect((await live(day(0)))[0]).toMatchObject({ nutrients: { energyKcal: 123 }, correctedKeys: ['energyKcal'] });
});

test('a copy has the same tags; whether it is a snack goes with the meal', () => {
  const e = { meal: 'snack' as const, tags: ['snack' as const, 'sweet' as const], tagsGuessed: ['snack' as const] };
  expect(sameTags(e, 'snack')).toEqual({ sweet: true, delivery: false, 'eating out': false, 'home cooked': false });
  expect(sameTags({ ...e, tagsGuessed: [] }, 'lunch')).not.toHaveProperty('snack');
  expect(sameTags({ meal: 'lunch' }, 'lunch')).toEqual({});
});
