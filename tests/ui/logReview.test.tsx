import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import { addEntry, allEntriesIncludingTombstones, eraseEverything, putBatch, putSavedMeal, reviseEntry } from '@/data/db';
import { getFoodByName, loadFoods, resetFoodRepository } from '@/data/foodRepository';
import { refreshBatches } from '@/domain/batches';
import { parseEntry } from '@/domain/parseEntry';
import { resolveItems } from '@/domain/resolveItems';
import { eatenFoods, suggestFoods } from '@/state/suggest';
import { defaultDeps, undoLogged, type FlowDeps } from '@/state/useEntryFlow';
import type { DiaryEntry, FoodRef, MealSlot } from '@/types/diary';
import type { OffProduct } from '@/types/food';
import Diary from '@/ui/screens/Diary';
import EntryDetail from '@/ui/screens/EntryDetail';
import Log from '@/ui/screens/Log';
import type { ScanDeps } from '@/ui/screens/ScanBarcode';

const fromDisk = (async (url: string) => {
  const body = readFileSync(resolve(__dirname, '../../public', String(url).replace(import.meta.env.BASE_URL, '')), 'utf8');
  return { ok: true, status: 200, text: async () => body } as Response;
}) as typeof fetch;

let clock = new Date(2026, 11, 16, 9, 0);
const deps: FlowDeps = { ...defaultDeps, loadData: () => loadFoods(fromDisk), now: () => clock };

beforeAll(async () => { resetFoodRepository(); await loadFoods(fromDisk); }, 60_000);
beforeEach(async () => { clock = new Date(2026, 11, 16, 9, 0); await eraseEverything(); await refreshBatches(); });
afterEach(cleanup);

const flags = {
  processedMeat: false, redMeat: false, sweetDrink: false, alcohol: false, novaGroup: 1 as const,
  refinedGrain: false, vegetable: false, fruit: false, legume: false, oilyFish: false,
};
const ref = (name: string, grams: number): FoodRef => ({ source: 'dataset', foodId: getFoodByName(name)!.id, grams, classification: flags });
let n = 0;
const entry = (day: number, meal: MealSlot, refs: FoodRef[], over: Partial<DiaryEntry> = {}): DiaryEntry => ({
  id: `r${n++}`, at: new Date(2026, 11, day, 8, 30).toISOString(), meal, rawText: 'x', resolution: 'local', items: refs,
  nutrients: { energyKcal: 100 }, coverage: { energyKcal: 'known' }, classification: flags, warningsShown: [], userAction: 'added', state: 'active', ...over,
});
const type = (value: string) => fireEvent.change(screen.getByRole('textbox', { name: 'What you ate' }), { target: { value } });
const press = async (name: string | RegExp) => {
  const b = await screen.findByRole('button', { name });
  await act(async () => { fireEvent.click(b); });
};
const stored = async (count = 1) => {
  await waitFor(async () => expect(await allEntriesIncludingTombstones()).toHaveLength(count), { timeout: 8000 });
  return allEntriesIncludingTombstones();
};
const stew = {
  id: 'b1', name: 'Stew', ingredients: [], portionCount: 4, nutrientsPerPortion: { energyKcal: 300 }, coverage: { energyKcal: 'known' as const },
  classification: flags, portionsRemaining: 4, cookedAt: new Date(2026, 11, 15).toISOString(),
};

describe('food already on the plate is never dropped', () => {
  test('log again joins it', async () => {
    await addEntry(entry(15, 'breakfast', [ref('Bread, white, toasted', 54)]));
    render(<Log deps={deps} />);
    type('banana');
    await press(/^Banana.*126 g/);
    await press(/^Log x again$/);
    expect(screen.getAllByTestId('plate-item')).toHaveLength(2);
    await press(/^log$/i);
    // Food with a nutrition card still goes through the ordinary check.
    await press('Add anyway');
    const rows = await stored(2);
    expect(rows.find((e) => e.items.length === 2)!.items.map((i) => i.grams).sort()).toEqual([126, 54]);
  });

  test('a saved meal joins it, and typed words stay in the box', async () => {
    await putSavedMeal({ id: 'm1', name: 'Desayuno', savedAt: clock.toISOString(), refs: [ref('Bread, white, toasted', 54)] });
    render(<Log deps={deps} />);
    type('coffee');
    await press('Log Desayuno');
    expect(screen.getAllByTestId('plate-item')).toHaveLength(1);
    expect(screen.getByRole('textbox', { name: 'What you ate' })).toHaveValue('coffee');
    expect(await allEntriesIncludingTombstones()).toEqual([]);
  });

  test('a scanned product joins it', async () => {
    const product: OffProduct = {
      barcode: '5449000054227', name: 'Cola', per100g: { energyKcal: 42 }, coverage: { energyKcal: 'known' }, gaps: [], allergens: [], fetchedAt: clock.toISOString(), classification: flags,
    } as unknown as OffProduct;
    const scan: ScanDeps = {
      find: async () => ({ kind: 'found', product, fromCache: false }), availability: () => ({ kind: 'no-api', reason: 'none' }),
      openCamera: async () => ({ ok: false, reason: 'none' }), getDetector: () => undefined, stopCamera: () => undefined,
    };
    render(<Log deps={deps} scan={scan} />);
    type('banana');
    await press(/^Banana.*126 g/);
    await press(/scan a barcode/i);
    fireEvent.change(screen.getByLabelText(/barcode digits/i), { target: { value: product.barcode } });
    await press(/look it up/i);
    await press(/check this and log it/i);
    expect(screen.getAllByTestId('plate-item').map((r) => r.textContent)).toEqual([expect.stringContaining('Banana'), expect.stringContaining('Cola')]);
    expect(await allEntriesIncludingTombstones()).toEqual([]);
  });
});

describe('which day and which meal', () => {
  test('a diary left open overnight moves to the new day, and + adds to it', async () => {
    const onAdd = vi.fn();
    const shown = vi.fn();
    render(<Diary deps={deps} onAdd={onAdd} onDayShown={shown} />);
    await screen.findByTestId('meal-breakfast');
    clock = new Date(2026, 11, 17, 8, 0);
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    expect(shown).toHaveBeenLastCalledWith(null);
    fireEvent.click(within(screen.getByTestId('meal-breakfast')).getByRole('button'));
    expect(onAdd).toHaveBeenLastCalledWith({ dayKey: '2026-12-17', meal: 'breakfast' });
  });

  test('a diary showing an earlier day stays on it', async () => {
    const shown = vi.fn();
    render(<Diary deps={deps} onDayShown={shown} />);
    await screen.findByTestId('meal-breakfast');
    await press('A week earlier');
    clock = new Date(2026, 11, 17, 8, 0);
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    expect(shown).toHaveBeenLastCalledWith('2026-12-09');
  });

  test('log again uses the meal picked now, not the one in the old words', async () => {
    await addEntry(entry(15, 'breakfast', [ref('Banana, raw', 126)], { rawText: 'banana for breakfast' }));
    render(<Log deps={deps} place={{ dayKey: '2026-12-16', meal: 'dinner' }} />);
    await press(/^Log banana for breakfast again$/);
    const rows = await stored(2);
    expect(rows.map((e) => e.meal).sort()).toEqual(['breakfast', 'dinner']);
  });
});

describe('changing an entry', () => {
  const open = async (e: DiaryEntry) => {
    await addEntry(e);
    render(<EntryDetail entry={e} deps={deps} onClose={() => undefined} onChanged={() => undefined} />);
  };
  const live = async () => (await stored(2)).find((e) => e.state === 'active')!;

  test('a new amount is worked out again and keeps the day, the meal and the old version', async () => {
    const e = entry(15, 'lunch', [ref('Banana, raw', 126)], { rawText: 'banana' });
    await open(e);
    await press(/change amounts/i);
    fireEvent.change(screen.getByRole('textbox', { name: /banana/i }), { target: { value: '50,5' } });
    await press(/^save/i);
    const now = await live();
    expect(now).toMatchObject({ meal: 'lunch', at: e.at });
    expect(now.items[0]!.grams).toBe(50.5);
    expect(now.nutrients.energyKcal).toBeCloseTo((getFoodByName('Banana, raw')!.per100g.energyKcal! * 50.5) / 100, 5);
  });

  test('words that name another meal move it there', async () => {
    await open(entry(15, 'lunch', [ref('Banana, raw', 126)], { rawText: 'banana' }));
    await press(/change (what|the text)|edit/i);
    fireEvent.change(screen.getByDisplayValue('banana'), { target: { value: 'banana for dinner' } });
    await press(/^(save|check)/i);
    expect((await live()).meal).toBe('dinner');
  });
});

describe('amounts', () => {
  const grams = (text: string) => resolveItems(parseEntry(text).items, defaultDeps.lookup).refs.map((r) => r.grams);
  test.each([
    ['strawberries', 150], ['1 strawberry', 15], ['a strawberry', 15], ['2 strawberries', 30], ['una fresa', 15],
    ['almonds', 30], ['1 almond', 1.2], ['chorizo', 30], ['1 chorizo', 30], ['banana', 126], ['1 banana', 126],
  ])('%s is %s g', (text, g) => { expect(grams(text)).toEqual([g]); });

  test('a batch nobody weighed is counted in portions and never in grams', async () => {
    await putBatch(stew);
    await refreshBatches();
    render(<Log deps={deps} />);
    type('stew');
    const row = await screen.findByRole('button', { name: /^Stew.*portion/ });
    expect(row).toHaveTextContent('1 portion');
    expect(row).not.toHaveTextContent(/\d g/);
    fireEvent.click(row);
    const item = await screen.findByTestId('plate-item');
    expect(item).toHaveTextContent('1 portion');
    expect(item).not.toHaveTextContent('100 g');
    await press('2 of Stew');
    await press(/^log$/i);
    const [e] = await stored();
    expect(e!.rawText).toMatch(/^2 portions of stew$/i);
  });

  test('a suggestion for a weighed batch still says its grams', async () => {
    await putBatch({ ...stew, totalCookedGrams: 1200 });
    await refreshBatches();
    expect(suggestFoods('stew', defaultDeps.lookup, eatenFoods([]))[0]).toMatchObject({ grams: 300 });
    expect(suggestFoods('stew', defaultDeps.lookup, eatenFoods([]))[0]!.unweighed).toBeUndefined();
  });
});

describe('undo and double taps', () => {
  test('undo follows an entry that was changed since', async () => {
    await addEntry(entry(16, 'lunch', [ref('Ham', 40)], { id: 'first' }));
    const { id: _id, ...fields } = entry(16, 'dinner', [ref('Ham', 80)]);
    await reviseEntry('first', fields);
    await undoLogged({ entryId: 'first', dayKey: '2026-12-16', portionsTaken: [] });
    expect((await allEntriesIncludingTombstones()).map((e) => e.state).sort()).toEqual(['deleted', 'superseded']);
  });

  test('undo that finds nothing says so instead of claiming it worked', async () => {
    await expect(undoLogged({ entryId: 'nope', dayKey: '2026-12-16', portionsTaken: [] })).rejects.toThrow();
  });

  test('two quick presses of Log store one entry', async () => {
    render(<Log deps={deps} />);
    type('banana');
    const b = screen.getByRole('button', { name: /^log$/i });
    await act(async () => { fireEvent.click(b); fireEvent.click(b); });
    await stored(1);
    await new Promise((r) => setTimeout(r, 300));
    expect(await allEntriesIncludingTombstones()).toHaveLength(1);
  });

  test('a sheet closed while it was still loading stores nothing', async () => {
    let ready: () => void = () => undefined;
    const slow: FlowDeps = { ...deps, loadData: () => new Promise<void>((r) => { ready = r; }) };
    const { unmount } = render(<Log deps={slow} />);
    type('banana');
    await press(/^log$/i);
    unmount();
    ready();
    await new Promise((r) => setTimeout(r, 300));
    expect(await allEntriesIncludingTombstones()).toEqual([]);
  });

  test('an entry with no known time shows none in the recent list', async () => {
    await addEntry(entry(15, 'lunch', [ref('Ham', 40)], { rawText: 'ham', timeUnknown: true }));
    render(<Log deps={deps} />);
    const again = await screen.findByRole('button', { name: 'Log ham again' });
    expect(again.closest('li')!.textContent).not.toMatch(/\d\d:\d\d/);
  });
});
