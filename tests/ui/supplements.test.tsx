import 'fake-indexeddb/auto';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { addEntry, allDoses, allSupplements, deleteSupplement, eraseEverything, lsKey, putProfile, putSupplement, setDose } from '@/data/db';
import * as repo from '@/data/foodRepository';
import { lastNDayKeys, localDayKey } from '@/domain/dayBoundary';
import { computeTargets } from '@/domain/targets';
import { dayTotals } from '@/domain/totals';
import type { DiaryEntry } from '@/types/diary';
import type { NutrientSet } from '@/types/nutrients';
import type { Supplement } from '@/types/supplement';
import AllNutrients from '@/ui/components/AllNutrients';
import DayIntake from '@/ui/components/DayIntake';
import { useDayIntake } from '@/ui/useDayIntake';
import Supplements from '@/ui/screens/Supplements';
import type { ScanDeps } from '@/ui/screens/ScanBarcode';
import Overview from '@/ui/screens/Overview';
import { ownerProfile } from '../fixtures/profile';

const flags = { processedMeat: false, redMeat: false, sweetDrink: false, alcohol: false, novaGroup: 1 as const, refinedGrain: false, vegetable: false, fruit: false, legume: false, oilyFish: false };
const keys = lastNDayKeys(new Date(), 40);
const back = (n: number) => keys[keys.length - 1 - n]!;
const meal = (day: string, nutrients: NutrientSet, over: Partial<DiaryEntry> = {}): DiaryEntry => ({
  id: globalThis.crypto.randomUUID(), at: new Date(`${day}T12:00:00`).toISOString(), rawText: 'a meal', resolution: 'local', items: [],
  nutrients, coverage: Object.fromEntries(Object.keys(nutrients).map((k) => [k, 'known'])), classification: flags, warningsShown: [], userAction: 'added', state: 'active', ...over,
});
const supp = (over: Partial<Supplement> = {}): Supplement => ({ id: 's1', name: 'Zinc', unit: 'tablet', amounts: { zincMg: 10 }, usual: 1, active: true, addedAt: '2026-12-01T00:00:00.000Z', ...over });
/** The two places of the diary that show a day's vitamins and supplements, fed the way the diary feeds them. */
function Both({ entries }: { entries: DiaryEntry[] }) {
  const targets = computeTargets(ownerProfile, new Date());
  const day = useDayIntake({ entries, dayKey: back(0), profile: ownerProfile, targets, now: new Date() });
  if (day === undefined || day === 'unreadable') return null;
  return <><DayIntake day={day} /><AllNutrients totals={dayTotals(entries, back(0))} targets={targets} intake={day} allergens={[]} /></>;
}
const press = async (name: string | RegExp) => { await act(async () => { fireEvent.click(screen.getByRole('button', { name })); }); };

beforeEach(async () => {
  await eraseEverything();
  localStorage.clear();
  vi.spyOn(repo, 'loadFoods').mockRejectedValue(new Error('not here'));
  await putProfile(ownerProfile);
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('supplements on the diary', () => {
  const show = async (entries: DiaryEntry[] = []) => {
    localStorage.setItem(lsKey('allNutrients.open'), '1');
    render(<Both entries={entries} />);
    await screen.findByTestId('day-intake');
  };
  test('one tap takes the usual dose, and the figure says what came from food and what from it', async () => {
    await putSupplement(supp());
    await show([meal(back(0), { energyKcal: 800, zincMg: 4 })]);
    expect(screen.getByTestId('intake-zincMg')).toHaveTextContent('4 of');
    await press(/^Zinc/);
    await waitFor(() => expect(screen.getByTestId('intake-zincMg')).toHaveTextContent('4 food + 10 supplements'));
    expect(await allDoses()).toHaveLength(1);
    await press(/✓|^Zinc/);
    await waitFor(async () => expect(await allDoses()).toEqual([]));
  });
  test('all of them at once, but not one that is not due', async () => {
    await putSupplement(supp());
    await putSupplement(supp({ id: 's2', name: 'Magnesium', amounts: { magnesiumMg: 100 }, usual: 2 }));
    const d3 = supp({ id: 's3', name: 'D3', amounts: { vitaminDUg: 1250 }, everyDays: 14 });
    await putSupplement(d3);
    await setDose(back(3), d3, 1);
    await show();
    expect(screen.getByText(/Not due: taken/)).toBeInTheDocument();
    await press('Took all 2');
    await waitFor(async () => expect((await allDoses()).filter((d) => d.date === back(0)).map((d) => [d.name, d.units]).sort()).toEqual([['Magnesium', 2], ['Zinc', 1]]));
  });
  test('says when it is too much, and does not for a fortnightly dose that is fine per day', async () => {
    await putSupplement(supp({ usual: 3 }));
    const d3 = supp({ id: 's3', name: 'D3', amounts: { vitaminDUg: 1250 }, everyDays: 14 });
    await putSupplement(d3);
    await setDose(back(0), supp(), 3);
    await setDose(back(0), d3, 1);
    await show();
    expect(screen.getByTestId('over-zincMg')).toHaveTextContent('Above the safe limit of 25 mg a day');
    expect(screen.queryByTestId('over-vitaminDUg')).toBeNull();
  });
  test('what food brings of iodine is said to be unknown', async () => {
    await putSupplement(supp({ name: 'Iodine', amounts: { iodineUg: 150 } }));
    await setDose(back(0), supp({ amounts: { iodineUg: 150 } }), 1);
    await show([meal(back(0), { energyKcal: 800 })]);
    expect(screen.getByTestId('intake-iodineUg')).toHaveTextContent('food not known + 150 supplements');
  });
});

describe('a dose', () => {
  const show = async (entries: DiaryEntry[] = []) => {
    localStorage.setItem(lsKey('allNutrients.open'), '1');
    render(<Both entries={entries} />);
    await screen.findByTestId('day-intake');
  };
  test('before anything is eaten, food has brought nothing yet', async () => {
    await setDose(back(0), supp(), 1);
    await show();
    expect(screen.getByTestId('intake-zincMg')).toHaveTextContent('0 food + 10 supplements');
  });
  test('meant for a fortnight stays so after the supplement is deleted', async () => {
    const d3 = supp({ id: 's3', name: 'D3', amounts: { vitaminDUg: 1250 }, everyDays: 14 });
    await putSupplement(d3);
    await setDose(back(0), d3, 1);
    await deleteSupplement('s3');
    await show();
    expect(screen.getByTestId('intake-vitaminDUg')).toBeInTheDocument();
    expect(screen.queryByTestId('over-vitaminDUg')).toBeNull();
  });
  test('two quick taps on more count twice', async () => {
    await putSupplement(supp());
    await putSupplement(supp({ id: 's2', name: 'Other', amounts: { ironMg: 1 } }));
    await setDose(back(0), supp(), 1);
    await show();
    const more = screen.getByRole('button', { name: 'One tablet more of Zinc' });
    fireEvent.click(more);
    fireEvent.click(more);
    await waitFor(async () => expect((await allDoses())[0]!.units).toBe(3));
  });
});

describe('the supplements page', () => {
  const start = async (deps?: ScanDeps) => {
    render(<Supplements {...(deps ? { scanDeps: deps } : {})} />);
    await waitFor(() => screen.getByRole('button', { name: 'Add a supplement' }));
    await press('Add a supplement');
  };
  test('taking fewer changes the amounts with it, never what one capsule holds', async () => {
    await start();
    fireEvent.change(screen.getByLabelText('Find an HSN product'), { target: { value: 'bisglicinato de magnesio 100mg' } });
    await act(async () => { fireEvent.click(within(screen.getByRole('list', { name: 'HSN products' })).getByRole('button', { name: 'Bisglicinato de magnesio (100mg magnesio)' })); });
    expect((screen.getByLabelText('Magnesium') as HTMLInputElement).value).toBe('300');
    fireEvent.change(screen.getByLabelText('I take'), { target: { value: '' } });
    fireEvent.change(screen.getByLabelText('I take'), { target: { value: '1' } });
    expect((screen.getByLabelText('Magnesium') as HTMLInputElement).value).toBe('100');
    await press('Save');
    await waitFor(async () => expect((await allSupplements())[0]).toMatchObject({ usual: 1, amounts: { magnesiumMg: 100 } }));
  });
  test('1.000 is asked about, not guessed', async () => {
    await start();
    await press('Type it from the label');
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'C' } });
    fireEvent.change(screen.getByLabelText('Add a nutrient'), { target: { value: 'vitaminCMg' } });
    fireEvent.change(screen.getByLabelText('Vitamin C'), { target: { value: '1.000' } });
    await press('Save');
    expect(screen.getByRole('alert')).toHaveTextContent('can be read as 1000 or as 1.');
    expect(await allSupplements()).toEqual([]);
  });
  test('a scanned one with a name but no figures is matched by its name, and its barcode is kept', async () => {
    const deps: ScanDeps = { find: async () => ({ kind: 'unusable', reason: 'no figures', name: 'Vitamina D3 4000UI HSN' }), availability: () => ({ kind: 'unsupported' }) as never, openCamera: async () => ({ ok: false }) as never, getDetector: () => undefined, stopCamera: () => undefined };
    await start(deps);
    await press('Scan the barcode');
    fireEvent.change(screen.getByRole('textbox'), { target: { value: '8436035130009' } });
    await act(async () => { fireEvent.submit(screen.getByRole('textbox').closest('form')!); });
    expect(await screen.findByText(/The barcode is “Vitamina D3 4000UI HSN”/)).toBeInTheDocument();
    await act(async () => { fireEvent.click(within(screen.getByRole('list', { name: 'HSN products' })).getAllByRole('button')[0]!); });
    await press('Save');
    await waitFor(async () => expect((await allSupplements())[0]).toMatchObject({ barcode: '8436035130009', amounts: { vitaminDUg: 100 } }));
  });
  test('an HSN product is found, checked and saved with its amounts per unit', async () => {
    render(<Supplements />);
    await waitFor(() => screen.getByRole('button', { name: 'Add a supplement' }));
    await press('Add a supplement');
    fireEvent.change(screen.getByLabelText('Find an HSN product'), { target: { value: 'd3 4000' } });
    await act(async () => { fireEvent.click(within(screen.getByRole('list', { name: 'HSN products' })).getAllByRole('button')[0]!); });
    expect((screen.getByLabelText('Vitamin D') as HTMLInputElement).value).toBe('100');
    await press('Save');
    await waitFor(async () => expect(await allSupplements()).toMatchObject([{ brand: 'HSN', amounts: { vitaminDUg: 100 }, active: true }]));
    expect(await screen.findByTestId('need')).toHaveTextContent(/Not known yet: log at least 3 full days/);
  });
  test('typed amounts are for the whole dose, with a comma or a point', async () => {
    render(<Supplements />);
    await waitFor(() => screen.getByRole('button', { name: 'Add a supplement' }));
    await press('Add a supplement');
    await press('Type it from the label');
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Mine' } });
    fireEvent.change(screen.getByLabelText('I take'), { target: { value: '2' } });
    await press('Save');
    expect(screen.getByRole('alert')).toHaveTextContent(/at least one nutrient/);
    fireEvent.change(screen.getByLabelText('Add a nutrient'), { target: { value: 'zincMg' } });
    fireEvent.change(screen.getByLabelText('Zinc'), { target: { value: '15,5' } });
    await press('Save');
    await waitFor(async () => expect(await allSupplements()).toMatchObject([{ name: 'Mine', usual: 2, amounts: { zincMg: 7.75 } }]));
  });
  test('says when food already covers it, and when it would fall short', async () => {
    for (let i = 1; i <= 4; i++) await addEntry(meal(back(i), { energyKcal: 2200, zincMg: 20, vitaminCMg: 10 }));
    await putSupplement(supp({ amounts: { zincMg: 10, vitaminCMg: 500 } }));
    render(<Supplements />);
    await screen.findByRole('button', { name: /^Zinc/ });
    await press(/^Zinc/);
    expect(screen.getByTestId('need')).toHaveTextContent('already reaches the reference for zinc');
    expect(screen.getByTestId('need')).toHaveTextContent('you would fall short of vitamin C');
    expect(screen.getByTestId('intake-zincMg')).toHaveTextContent('30 of 12 mg');
    // Food 20 mg and the supplement 10 mg are over the limit of 25 mg together.
    expect(screen.getByTestId('need')).toHaveTextContent('zinc is above the safe limit');
    await press('I stopped taking it');
    await waitFor(async () => expect((await allSupplements())[0]!.active).toBe(false));
  });
});

describe('the overview', () => {
  test('an empty diary says so, with no figure and no NaN', async () => {
    const { container } = render(<Overview />);
    expect(await screen.findByText(/Nothing recorded in the 7 days before today yet/)).toBeInTheDocument();
    expect(container.textContent).not.toMatch(/NaN|undefined|Infinity/);
  });
  test('today is left out, and a longer period takes in more', async () => {
    await addEntry(meal(back(0), { energyKcal: 9000 }));
    for (let i = 1; i <= 3; i++) await addEntry(meal(back(i), { energyKcal: 2000, proteinG: 100 }, { rawText: 'chicken' }));
    await addEntry(meal(back(20), { energyKcal: 4000 }));
    render(<Overview />);
    expect(await screen.findByTestId('sum-energyKcal')).toHaveTextContent('2,000');
    expect(screen.getByTestId('sources')).toHaveTextContent('chicken × 3');
    await press('30 days');
    expect(screen.getByTestId('sum-energyKcal')).toHaveTextContent('2,500');
    await press('90 days');
    expect(screen.getByTestId('chart')).toHaveTextContent('Week by week');
  });
  test('a tile chooses what the chart shows, and an unknown day is a dot', async () => {
    for (let i = 1; i <= 3; i++) await addEntry(meal(back(i), { energyKcal: 2000, proteinG: 100 }));
    render(<Overview />);
    fireEvent.click(await screen.findByTestId('sum-proteinG'));
    const chart = screen.getByTestId('chart');
    expect(chart).toHaveTextContent('100 g on average, over 3 days');
    expect(chart.querySelectorAll('[data-status="value"]')).toHaveLength(3);
    expect(chart.querySelectorAll('[data-status="unknown"]')).toHaveLength(4);
  });
  test('supplements ticked only this week are not watered down by the older diary', async () => {
    for (const i of [1, 2, 3, 35]) await addEntry(meal(back(i), { energyKcal: 2000, zincMg: 6 }));
    const d3 = supp({ id: 's3', name: 'D3', amounts: { vitaminDUg: 1250 }, everyDays: 14 });
    await putSupplement(d3);
    for (const i of [1, 2]) await setDose(back(i), supp(), 1);
    await setDose(back(1), d3, 1);
    render(<Overview />);
    await screen.findByTestId('sum-energyKcal');
    await press('90 days');
    expect(screen.getByTestId('intake-zincMg')).toHaveTextContent('6 food + 10 supplements');
    expect(screen.queryByTestId('over-vitaminDUg')).toBeNull();
  });
  test('vitamins show food beside supplements, averaged from the first tracked day', async () => {
    for (let i = 1; i <= 3; i++) await addEntry(meal(back(i), { energyKcal: 2000, zincMg: 6 }));
    await setDose(back(1), supp(), 1);
    await setDose(back(2), supp(), 1);
    await setDose(back(3), supp(), 1);
    render(<Overview />);
    expect(await screen.findByTestId('intake-zincMg')).toHaveTextContent('6 food + 10 supplements');
    expect(localDayKey(new Date())).toBe(back(0));
  });
});

test('a supplement can be set to Mondays and Tuesdays, or once a week', async () => {
  render(<Supplements />);
  await screen.findByRole('button', { name: 'Add a supplement' });
  await press('Add a supplement');
  await press('Type it from the label');
  fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'D3' } });
  fireEvent.change(screen.getByLabelText('How often'), { target: { value: 'weekdays' } });
  await press(/save/i);
  expect(await allSupplements()).toEqual([]);
  await press('Monday');
  await press('Tuesday');
  fireEvent.change(screen.getByLabelText('Add a nutrient'), { target: { value: 'vitaminDUg' } });
  fireEvent.change(screen.getByLabelText(/vitamin D/i, { selector: 'input' }), { target: { value: '25' } });
  await press(/save/i);
  await waitFor(async () => expect((await allSupplements())[0]).toMatchObject({ name: 'D3', weekdays: [1, 2] }));
  expect((await allSupplements())[0]!.everyDays).toBeUndefined();
  expect(await screen.findByText(/on Monday and Tuesday/)).toBeInTheDocument();
});
