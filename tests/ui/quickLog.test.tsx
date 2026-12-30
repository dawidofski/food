import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import { addEntry, allEntriesIncludingTombstones, eraseEverything, putBatch, getBatch } from '@/data/db';
import { getFoodByName, loadFoods, resetFoodRepository } from '@/data/foodRepository';
import { localDayKey } from '@/domain/dayBoundary';
import { mealHint } from '@/domain/parseEntry';
import { lastFragment, suggestFoods, eatenFoods, recentAtMeal, lastSameMeal } from '@/state/suggest';
import { defaultDeps, undoLogged, type FlowDeps, type Outcome } from '@/state/useEntryFlow';
import type { DiaryEntry, FoodRef, MealSlot } from '@/types/diary';
import Log from '@/ui/screens/Log';

const fromDisk = (async (url: string) => {
  const body = readFileSync(resolve(__dirname, '../../public', String(url).replace(import.meta.env.BASE_URL, '')), 'utf8');
  return { ok: true, status: 200, text: async () => body } as Response;
}) as typeof fetch;

const NOW = new Date(2026, 11, 16, 9, 0);
const deps: FlowDeps = { ...defaultDeps, loadData: () => loadFoods(fromDisk), now: () => NOW };

beforeAll(async () => { resetFoodRepository(); await loadFoods(fromDisk); }, 60_000);
beforeEach(eraseEverything);
afterEach(cleanup);

const flags = {
  processedMeat: false, redMeat: false, sweetDrink: false, alcohol: false, novaGroup: 1 as const,
  refinedGrain: false, vegetable: false, fruit: false, legume: false, oilyFish: false,
};
const ref = (name: string, grams: number): FoodRef => ({ source: 'dataset', foodId: getFoodByName(name)!.id, grams, classification: flags });
let n = 0;
const entry = (day: number, meal: MealSlot, refs: FoodRef[], over: Partial<DiaryEntry> = {}): DiaryEntry => ({
  id: `e${n++}`, at: new Date(2026, 11, day, 8, 30).toISOString(), meal, rawText: 'x', resolution: 'local', items: refs,
  nutrients: { energyKcal: 100 }, coverage: { energyKcal: 'known' }, classification: flags, warningsShown: [], userAction: 'added', state: 'active', ...over,
});
const box = () => screen.getByRole('textbox', { name: 'What you ate' });
const type = (value: string) => fireEvent.change(box(), { target: { value } });
const press = async (name: string | RegExp) => {
  const b = await screen.findByRole('button', { name });
  await act(async () => { fireEvent.click(b); });
};
const stored = async (count = 1) => {
  await waitFor(async () => expect(await allEntriesIncludingTombstones()).toHaveLength(count), { timeout: 8000 });
  return allEntriesIncludingTombstones();
};

describe('picking instead of typing', () => {
  test('a few letters offer the food, a tap puts it on the plate, and the amount is one tap', async () => {
    render(<Log deps={deps} />);
    type('plata');
    await press(/^Platano/);
    expect(box()).toHaveValue('');
    const row = screen.getByTestId('plate-item');
    expect(within(row).getByRole('button', { name: '1 of Platano' })).toHaveAttribute('aria-pressed', 'true');
    await press('2 of Platano');
    await press(/^log$/i);
    const [e] = await stored();
    expect(e!.items).toEqual([expect.objectContaining({ foodId: getFoodByName('Banana, raw')!.id, grams: 252 })]);
    expect(e!.rawText).toBe('252 g banana');
  });

  test('picked and typed food go in as one entry, and nothing typed is dropped', async () => {
    render(<Log deps={deps} />);
    type('banana');
    await press(/^Banana.*126 g/);
    type('coffee');
    await press(/^log$/i);
    const [e] = await stored();
    expect(e!.items.map((i) => i.grams)).toEqual([126, 200]);
    // Added over each food once: 126 g of banana and 200 g of coffee.
    const kcal = (name: string, g: number) => (getFoodByName(name)!.per100g.energyKcal! * g) / 100;
    expect(e!.nutrients.energyKcal).toBeCloseTo(kcal('Banana, raw', 126) + kcal('Coffee, brewed', 200), 5);
    expect(e!.coverage.energyKcal).toBe('known');
  });

  test('a word it does not know keeps the plate and saves nothing', async () => {
    render(<Log deps={deps} />);
    type('banana');
    await press(/^Banana.*126 g/);
    type('zzqqxx');
    await press(/^log$/i);
    expect(await screen.findByText(/I don’t know “zzqqxx” yet/)).toBeInTheDocument();
    expect(screen.getByTestId('plate-item')).toBeInTheDocument();
    expect(await allEntriesIncludingTombstones()).toEqual([]);
  });

  test('a typed weight is used exactly, and a nonsense one changes nothing', async () => {
    render(<Log deps={deps} />);
    type('banana');
    await press(/^Banana.*126 g/);
    const grams = screen.getByRole('textbox', { name: 'Grams of Banana' });
    fireEvent.change(grams, { target: { value: '90,5' } });
    fireEvent.change(grams, { target: { value: '' } });
    fireEvent.blur(grams);
    expect(grams).toHaveValue('90.5');
    await press(/^log$/i);
    expect((await stored())[0]!.items[0]!.grams).toBe(90.5);
  });

  test('an amount typed before the food is kept', () => {
    const s = suggestFoods('200 g poll', deps.lookup, new Map())[0]!;
    expect(s.name).toMatch(/pollo/i);
    expect(s.grams).toBe(200);
    expect(suggestFoods('2 plata', deps.lookup, new Map())[0]!.grams).toBe(252);
  });

  test('only the piece being typed is looked up', () => {
    expect(lastFragment('toast, 2 eg')).toEqual({ before: 'toast, ', fragment: '2 eg' });
    expect(lastFragment('pan y tom')).toEqual({ before: 'pan y ', fragment: 'tom' });
    expect(lastFragment('1,5 kg pat')).toEqual({ before: '', fragment: '1,5 kg pat' });
  });

  test('a food logged before comes first, at the weight it was last logged at', () => {
    const eaten = eatenFoods([entry(10, 'lunch', [ref('Banana, raw', 100)]), entry(12, 'lunch', [ref('Banana, raw', 80)])]);
    const [first] = suggestFoods('bana', deps.lookup, eaten);
    expect(first).toMatchObject({ why: 'eaten', grams: 80, name: 'Banana' });
  });
});

describe('quick add, and the same as last time', () => {
  test('a meal lists what was logged as that meal, newest first, each thing once', () => {
    const toast = [ref('Bread, white, toasted', 27)];
    const banana = [ref('Banana, raw', 100)];
    const rows = [entry(10, 'breakfast', toast), entry(11, 'breakfast', banana), entry(13, 'breakfast', toast), entry(14, 'lunch', [ref('Ham', 40)]), entry(12, 'breakfast', [])];
    expect(recentAtMeal(rows, 'breakfast').map((r) => [r.entry.items[0]!.foodId, localDayKey(r.entry.at), r.days])).toEqual([[toast[0]!.foodId, '2026-12-13', 2], [banana[0]!.foodId, '2026-12-11', 1]]);
    expect(recentAtMeal(rows, 'dinner')).toEqual([]);
  });

  test('choosing a meal shows its own list, and one tap logs it again as that meal', async () => {
    await addEntry(entry(14, 'breakfast', [ref('Banana, raw', 100)], { rawText: '100 g banana' }));
    await addEntry(entry(14, 'lunch', [ref('Ham', 40)], { rawText: '40 g ham' }));
    render(<Log deps={deps} />);
    await press('Lunch');
    const card = await screen.findByTestId('quick-add');
    expect(card).toHaveTextContent('Quick add for lunch');
    expect(within(card).getByRole('button', { name: 'Add 40 g ham' })).toBeInTheDocument();
    expect(within(card).queryByRole('button', { name: 'Add 100 g banana' })).toBeNull();
    await press('Dinner');
    expect(await screen.findByText(/What you log as dinner shows up here/)).toBeInTheDocument();
    await press('Breakfast');
    await press('Add 100 g banana');
    const added = (await stored(3)).find((e) => localDayKey(e.at) === '2026-12-16')!;
    expect(added).toMatchObject({ meal: 'breakfast', items: [expect.objectContaining({ grams: 100 })] });
  });

  test('the same meal is the most recent earlier day that had it, whole, within a week', () => {
    const rows = [entry(14, 'breakfast', [ref('Honey', 20)]), entry(15, 'breakfast', [ref('Banana, raw', 100)]), entry(15, 'breakfast', [ref('Coffee, brewed', 200)]), entry(15, 'lunch', [ref('Ham', 40)])];
    expect(lastSameMeal(rows, 'breakfast', '2026-12-16', deps.lookup)).toMatchObject({ dayKey: '2026-12-15', label: 'Banana, coffee' });
    expect(lastSameMeal(rows, 'dinner', '2026-12-16', deps.lookup)).toBeUndefined();
    expect(lastSameMeal(rows, 'breakfast', '2026-12-30', deps.lookup)).toBeUndefined();
  });

  test('one tap logs yesterday’s breakfast again', async () => {
    await addEntry(entry(15, 'breakfast', [ref('Banana, raw', 100), ref('Coffee, brewed', 200)]));
    render(<Log deps={deps} />);
    await press(/Same breakfast as yesterday/);
    const rows = await stored(2);
    const added = rows.find((e) => localDayKey(e.at) === '2026-12-16')!;
    expect(added.meal).toBe('breakfast');
    expect(added.items.map((i) => i.grams)).toEqual([100, 200]);
  });
});

describe('any day, any meal', () => {
  test('goes to the chosen day and meal, with no invented time shown as real', async () => {
    render(<Log deps={deps} />);
    await press('Yesterday');
    await press('Dinner');
    type('banana');
    await press(/^log$/i);
    const [e] = await stored();
    expect(localDayKey(e!.at)).toBe('2026-12-15');
    expect(e).toMatchObject({ meal: 'dinner', timeUnknown: true });
  });

  test('today keeps the real time', async () => {
    render(<Log deps={deps} />);
    type('banana');
    await press(/^log$/i);
    const [e] = await stored();
    expect(e!.at).toBe(NOW.toISOString());
    expect(e!.timeUnknown).toBeUndefined();
    expect(e!.meal).toBe('breakfast');
  });

  test('the meal can be said, and wins over the button', async () => {
    render(<Log deps={deps} />);
    type('a banana for lunch');
    await press(/^log$/i);
    const [e] = await stored();
    expect(e).toMatchObject({ meal: 'lunch', rawText: 'a banana for lunch' });
    expect(e!.items).toHaveLength(1);
  });

  test.each([
    ['2 eggs for breakfast', 'breakfast', '2 eggs'],
    ['para cenar, pollo con arroz', 'dinner', 'pollo con arroz'],
    ['tostadas para el desayuno', undefined, 'tostadas para el desayuno'],
    ['breakfast sausage', undefined, 'breakfast sausage'],
    ['tarta de queso', undefined, 'tarta de queso'],
    ['pollo de la cena', 'dinner', 'pollo'],
  ])('mealHint(%s)', (text, meal, rest) => {
    const h = mealHint(text);
    expect([h.meal, h.text]).toEqual([meal, rest]);
  });
});

describe('undo and log again', () => {
  test('undo removes the entry from the day and puts a batch portion back', async () => {
    const batch = {
      id: 'b1', name: 'Stew', ingredients: [], portionCount: 4, nutrientsPerPortion: { energyKcal: 300 }, coverage: { energyKcal: 'known' as const },
      classification: flags, portionsRemaining: 2, cookedAt: NOW.toISOString(),
    };
    await putBatch(batch);
    await addEntry(entry(16, 'lunch', [ref('Ham', 40)], { id: 'gone' }));
    await undoLogged({ entryId: 'gone', dayKey: '2026-12-16', portionsTaken: [{ batchId: 'b1', n: 1 }] });
    expect((await allEntriesIncludingTombstones())[0]!.state).toBe('deleted');
    expect((await getBatch('b1'))!.portionsRemaining).toBe(3);
    await undoLogged({ entryId: 'gone', dayKey: '2026-12-16', portionsTaken: [{ batchId: 'b1', n: 9 }] });
    expect((await getBatch('b1'))!.portionsRemaining).toBe(4);
  });

  test('undo tried again after a failure further on puts the portions back once', async () => {
    await putBatch({
      id: 'b1', name: 'Stew', ingredients: [], portionCount: 4, nutrientsPerPortion: { energyKcal: 300 }, coverage: { energyKcal: 'known' as const },
      classification: flags, portionsRemaining: 1, cookedAt: NOW.toISOString(),
    });
    await addEntry(entry(16, 'lunch', [ref('Ham', 40)], { id: 'one' }));
    const copied = { entryId: 'one', dayKey: '2026-12-16', portionsTaken: [{ batchId: 'b1', n: 1 }], also: [{ entryId: 'two', dayKey: '2026-12-16', portionsTaken: [] }] };
    await expect(undoLogged(copied)).rejects.toThrow();
    await addEntry(entry(16, 'lunch', [ref('Ham', 40)], { id: 'two' }));
    await undoLogged(copied);
    expect((await getBatch('b1'))!.portionsRemaining).toBe(2);
    expect((await allEntriesIncludingTombstones()).map((e) => e.state)).toEqual(['deleted', 'deleted']);
  });

  test('log again takes the foods, not the words, so a name with commas stays one food', async () => {
    await addEntry(entry(16, 'breakfast', [ref('Bread, white, toasted', 54)], { rawText: '54 g Pan de molde, blanco + integral and more' }));
    render(<Log deps={deps} />);
    await press(/^Log 54 g Pan.*again$/);
    const rows = await stored(2);
    expect(rows.map((e) => e.items.map((i) => i.grams))).toEqual([[54], [54]]);
  });

  test('log again keeps figures corrected by hand', async () => {
    await addEntry(entry(16, 'breakfast', [ref('Banana, raw', 100)], { nutrients: { energyKcal: 77 }, correctedKeys: ['energyKcal'] }));
    render(<Log deps={deps} />);
    await press(/^Log x again$/);
    const rows = await stored(2);
    expect(rows.map((e) => [e.nutrients.energyKcal, e.correctedKeys])).toEqual([[77, ['energyKcal']], [77, ['energyKcal']]]);
  });

  test('says what was saved, with what is needed to undo it', async () => {
    const seen: Outcome[] = [];
    render(<Log deps={deps} onLogged={(o) => seen.push(o)} />);
    type('banana');
    await press(/^log$/i);
    await waitFor(() => expect(seen).toHaveLength(1), { timeout: 8000 });
    const [e] = await stored();
    expect(seen[0]!.logged).toEqual({ entryId: e!.id, dayKey: '2026-12-16', meal: 'breakfast', portionsTaken: [] });
    expect(seen[0]!.lines[0]).toMatchObject({ name: 'Banana, raw', grams: 126 });
  });
});

describe('speaking an entry', () => {
  type Rec = { lang: string; onresult: (e: unknown) => void; onerror: (e: unknown) => void; onend: () => void; start: () => void; stop: () => void; abort: () => void };
  let last: Rec | undefined;
  beforeEach(() => {
    last = undefined;
    class Fake { lang = ''; start = vi.fn(); stop = vi.fn(); abort = vi.fn(); constructor() { last = this as unknown as Rec; } }
    (globalThis as Record<string, unknown>).webkitSpeechRecognition = Fake;
  });
  afterEach(() => { delete (globalThis as Record<string, unknown>).webkitSpeechRecognition; });

  test('fills the box and logs nothing', async () => {
    render(<Log deps={deps} />);
    await press('Say it');
    act(() => { last!.onresult({ results: [Object.assign([{ transcript: 'two bananas' }], { isFinal: true })] }); last!.onend(); });
    expect(box()).toHaveValue('two bananas');
    expect(await allEntriesIncludingTombstones()).toEqual([]);
    expect(screen.getByText(/speech service turns the sound into words/i)).toBeInTheDocument();
  });

  test('says why it failed, and can listen in Spanish', async () => {
    render(<Log deps={deps} />);
    await press(/Change to Spanish/);
    await press('Say it');
    expect(last!.lang).toBe('es-ES');
    act(() => { last!.onerror({ error: 'network' }); last!.onend(); });
    expect(await screen.findByRole('alert')).toHaveTextContent(/needs a connection/i);
  });
});

describe('when, how and how much', () => {
  test('without a tap it was eaten now, and the glass of it is counted', async () => {
    render(<Log deps={deps} />);
    type('coffee');
    await press(/^log$/i);
    const [e] = await stored();
    expect(e).toMatchObject({ at: NOW.toISOString(), eatenAt: NOW.toISOString(), loggedAt: NOW.toISOString(), waterMl: 200, tags: [] });
    expect(e).not.toHaveProperty('alcoholG');
    expect(e).not.toHaveProperty('timeUnknown');
  });
  test('a time given today is when it was eaten, and one still to come is refused', async () => {
    render(<Log deps={deps} />);
    type('banana');
    const time = () => screen.getByLabelText('or at');
    fireEvent.change(time(), { target: { value: '23:00' } });
    expect(await screen.findByText(/has not come yet/)).toBeTruthy();
    fireEvent.change(time(), { target: { value: '07:10' } });
    expect(screen.queryByText(/has not come yet/)).toBeNull();
    await press(/^log$/i);
    const [e] = await stored();
    expect(e).toMatchObject({ eatenAt: new Date(2026, 11, 16, 7, 10).toISOString(), loggedAt: NOW.toISOString() });
    expect(e!.at).toBe(e!.eatenAt);
    expect(e).not.toHaveProperty('waterMl');
  });
  test('an earlier day asks for a rough time and may stay unknown', async () => {
    render(<Log deps={deps} />);
    await press('Yesterday');
    expect(screen.getByRole('button', { name: 'Time not known' })).toHaveAttribute('aria-pressed', 'true');
    type('banana');
    await press(/^log$/i);
    const [e] = await stored();
    expect(e).toMatchObject({ timeUnknown: true, loggedAt: NOW.toISOString() });
    expect(e).not.toHaveProperty('eatenAt');
    cleanup();
    render(<Log deps={deps} />);
    await press('Yesterday');
    fireEvent.change(screen.getByLabelText('or about'), { target: { value: '21:00' } });
    type('banana');
    await press(/^log$/i);
    const later = (await stored(2)).find((x) => x.id !== e!.id)!;
    expect(later.eatenAt).toBe(new Date(2026, 11, 15, 21, 0).toISOString());
    expect(later).not.toHaveProperty('timeUnknown');
  });
  test('a tag is suggested, can be tapped away, and another added', async () => {
    render(<Log deps={deps} />);
    expect(screen.queryByRole('group', { name: 'Tags' })).toBeNull();
    await press('Snack');
    type('banana');
    const tags = within(screen.getByRole('group', { name: 'Tags' }));
    expect(tags.getByRole('button', { name: 'As a snack' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(tags.getByRole('button', { name: 'As a snack' }));
    fireEvent.click(tags.getByRole('button', { name: 'Eating out' }));
    await press(/^log$/i);
    const [e] = await stored();
    expect(e!.tags).toEqual(['eating out']);
    expect(e).not.toHaveProperty('tagsGuessed');
  });
});
