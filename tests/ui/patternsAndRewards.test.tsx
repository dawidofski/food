import 'fake-indexeddb/auto';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { addEntry, deleteEntry, eraseEverything, lsKey, mergeHealthDays, putProfile } from '@/data/db';
import { exportAll, importAll } from '@/data/exportImport';
import { localDayKey } from '@/domain/dayBoundary';
import { addDays } from '@/domain/rewards';
import { getCheckIns } from '@/state/checkIns';
import { getExperiments, saveExperiments } from '@/state/experiments';
import { loadRewards } from '@/state/rewards';
import { fitsToday } from '@/state/suggest';
import { defaultDeps, type FlowDeps } from '@/state/useEntryFlow';
import type { DiaryEntry, MealSlot } from '@/types/diary';
import type { DatasetFood } from '@/types/food';
import { NUTRIENT_KEYS, type NutrientSet } from '@/types/nutrients';
import { lagsOf, THINGS, type Finding } from '@/domain/findings';
import { computeTargets } from '@/domain/targets';
import { sentence } from '@/ui/findingText';
import CheckInRow from '@/ui/components/CheckInRow';
import Diary from '@/ui/screens/Diary';
import Overview from '@/ui/screens/Overview';
import Patterns from '@/ui/screens/Patterns';
import { chance } from '../fixtures/madeUpDays';

const today = localDayKey(new Date());
const t = computeTargets(null, new Date());
const flags = { processedMeat: false, redMeat: false, sweetDrink: false, alcohol: false, novaGroup: 1 as const, refinedGrain: false, vegetable: false, fruit: false, legume: false, oilyFish: false };
const known = Object.fromEntries(NUTRIENT_KEYS.map((k) => [k, 'known'])) as DiaryEntry['coverage'];
const full: NutrientSet = { ...Object.fromEntries(NUTRIENT_KEYS.map((k) => [k, 1])), energyKcal: t.energyKcal, proteinG: t.proteinG, fibreG: t.fibreG, sodiumMg: 900, satFatG: 8, addedSugarsG: 5 };
let n = 0;
const entry = (key: string, over: Partial<DiaryEntry> = {}): DiaryEntry => ({
  id: `p${n++}`, at: new Date(`${key}T13:00:00`).toISOString(), meal: 'lunch', rawText: 'x', resolution: 'local', items: [{ source: 'dataset', foodId: `f${n}`, grams: 100, classification: flags }],
  nutrients: full, coverage: known, classification: flags, fped: { vegCupEq: 3, fruitCupEq: 1, wholeGrainOzEq: 0 }, warningsShown: [], userAction: 'added', state: 'active', ...over,
});
const press = async (name: string | RegExp) => { const b = await screen.findByRole('button', { name }); await act(async () => { fireEvent.click(b); }); };

beforeEach(eraseEverything);
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('patterns', () => {
  const thing = (id: string) => THINGS.find((x) => x.id === id)!;
  const f = (x: string, y: string, lag: 0 | 1, low: number, high: number): Finding => ({ id: `${x}${y}`, x: thing(x), y: thing(y), lag, verdict: 'holds', core: true, r: high > low ? 0.5 : -0.5, days: 60, low: { from: 0, to: 1, mean: low, days: 20 }, high: { from: 2, to: 3, mean: high, days: 20 }, halves: true, predicts: 0.1 });
  test('sentences say which way round, when, and only the most telling part', () => {
    expect(sentence(['sodiumMg', 'proteinG', 'fatG', 'energyKcal', 'addedSugarsG', 'energyLevel'].map((y) => f('sleepMinutes', y, 0, y === 'energyLevel' ? 1 : 9, 5)))).toBe('After short nights, you eat more calories, fat and added sugar and feel more tired.');
    expect(sentence([f('breakfastProtein', 'snackKcal', 0, 300, 100)])).toBe('On days with more protein at breakfast, you snack less.');
    expect(sentence([f('alcohol', 'sleepMinutes', 1, 420, 380)])).toBe('After days with alcohol, you sleep less.');
    expect(sentence([f('trained', 'energyKcal', 1, 2300, 2000), f('trained', 'fatG', 1, 90, 70)])).toBe('The day after you train, you eat fewer calories and eat less fat.');
    expect(sentence([f('weekend', 'energyKcal', 0, 2000, 2400)])).toBe('At the weekend, you eat more calories.');
  });

  test('every link that can be found makes a whole sentence', () => {
    for (const x of THINGS) for (const y of THINGS) for (const lag of lagsOf(x, y)) for (const up of [1, 2]) {
      const s = sentence([f(x.id, y.id, lag, up, 3 - up)]);
      expect(s).toMatch(/^[A-Z][^,]*[a-z0-9], you [a-z][^,]*[a-z0-9]\.$/);
      expect(s).not.toMatch(/ {2}| ,/);
    }
  });

  test('with no days it says what it needs and claims nothing', async () => {
    render(<Patterns />);
    expect(await screen.findByText('Not enough days yet')).toBeInTheDocument();
    expect(screen.queryByTestId('finding')).toBeNull();
    fireEvent.click(screen.getByText('Waiting for more days'));
    expect(screen.getByText('Sleep and calories')).toBeInTheDocument();
  });

  test('short nights followed by eating more is found in the diary itself and said in those words', async () => {
    const { bell } = chance(4);
    for (let i = 60; i >= 1; i--) {
      const key = addDays(today, -i);
      const s = bell();
      await mergeHealthDays([{ date: key, sleepMinutes: Math.round(430 + 50 * s) }]);
      await addEntry(entry(key, { nutrients: { ...full, energyKcal: 2200 - 260 * s + 120 * bell() } }));
    }
    render(<Patterns />);
    const card = (await screen.findAllByTestId('finding', undefined, { timeout: 8000 }))[0]!;
    expect(card).toHaveTextContent(/After short nights, you eat more calories/);
    expect(card).toHaveTextContent(/After short nights \(up to 6 h/);
    expect(screen.getByText(/That does not say one causes the other/)).toBeInTheDocument();
  }, 30_000);
});

describe('the check-in', () => {
  test('one tap answers, a second takes it back, and each day keeps its own', async () => {
    const { rerender } = render(<CheckInRow dayKey="2026-12-01" />);
    await press('Energy 4 of 5');
    await press('Hunger 2 of 5');
    expect(getCheckIns()).toEqual({ '2026-12-01': { energy: 4, hunger: 2 } });
    await press('Hunger 2 of 5');
    expect(getCheckIns()).toEqual({ '2026-12-01': { energy: 4 } });
    rerender(<CheckInRow dayKey="2026-12-02" />);
    expect(screen.getByRole('button', { name: 'Energy 4 of 5' })).toHaveAttribute('aria-pressed', 'false');
  });
  test('nonsense in storage reads as not said', () => {
    localStorage.setItem(lsKey('checkIns'), JSON.stringify({ '2026-12-01': { energy: 9, hunger: 3 }, bad: { energy: 1 }, '2026-12-02': null }));
    expect(getCheckIns()).toEqual({ '2026-12-01': { hunger: 3 } });
  });
});

describe('an experiment', () => {
  test('starts tomorrow, can be stopped, and only one runs at a time', async () => {
    render(<Patterns />);
    await screen.findByText('Test it yourself');
    fireEvent.change(screen.getByLabelText('What you change'), { target: { value: 'proteinBreakfast' } });
    expect(screen.getByLabelText('What you watch')).toHaveValue('snackKcal');
    await press('Start tomorrow');
    expect(getExperiments()).toEqual([expect.objectContaining({ rule: 'proteinBreakfast', watch: 'snackKcal', start: addDays(today, 1) })]);
    expect(screen.getByTestId('experiments')).toHaveTextContent('Starts on');
    expect(screen.queryByRole('button', { name: 'Start tomorrow' })).toBeNull();
    await press('Stop this experiment');
    await press('Stop it');
    expect(getExperiments()[0]!.stoppedOn).toBe(today);
    expect(screen.getByRole('button', { name: 'Start tomorrow' })).toBeInTheDocument();
  });
  test('finished without the days to judge it, it says so', async () => {
    saveExperiments([{ id: 'a', rule: 'noAlcohol', watch: 'sleepMinutes', start: addDays(today, -20) }]);
    render(<Patterns />);
    expect(await screen.findByTestId('experiment-result')).toHaveTextContent(/Too few days to judge\. .* there were 0 where you kept to it and 0 before\. For 14 of the 14 days/);
  });
});

describe('rewards', () => {
  test('a finished day keeps its score when the targets move, and is scored again when its food changes', async () => {
    const y = addDays(today, -1);
    const e = entry(y);
    await addEntry(e);
    expect((await loadRewards(new Date())).days[0]!.score).toBe(100);
    await putProfile({ weightLog: [], flaggedAllergens: [], conditions: [], overrides: { proteinG: 400 } });
    expect((await loadRewards(new Date())).days[0]!.score).toBe(100);
    await addEntry(entry(y, { nutrients: { ...full, energyKcal: 10 } }));
    expect((await loadRewards(new Date())).days[0]!.score).toBeLessThan(100);
  });

  test('a badge once earned stays when the day behind it goes, and points for a bad day are not zero', async () => {
    const y = addDays(today, -1);
    const e = entry(y, { nutrients: { ...full, proteinG: 1, fibreG: 1, sodiumMg: 9000, satFatG: 90, addedSugarsG: 200 } });
    await addEntry(e);
    const r = await loadRewards(new Date());
    expect(r.points).toBeGreaterThanOrEqual(30);
    expect(r.badges.find((b) => b.id === 'first')!.earned).toBe(today);
    await deleteEntry(e.id);
    const after = await loadRewards(new Date());
    expect(after.points).toBe(0);
    expect(after.badges.find((b) => b.id === 'first')!.earned).toBe(today);
  });

  test('news shows on the diary until the page with the badges was seen', async () => {
    await addEntry(entry(addDays(today, -1)));
    const seen = vi.fn();
    const deps: FlowDeps = { ...defaultDeps, loadData: async () => undefined as never };
    const { unmount } = render(<Diary deps={deps} onRewards={seen} />);
    await press(/^You .*earned .* badges/);
    expect(seen).toHaveBeenCalled();
    unmount();
    const second = render(<Overview />);
    const card = await screen.findByTestId('rewards');
    expect(within(card).getAllByText('New').length).toBeGreaterThan(0);
    second.unmount();
    render(<Diary deps={deps} onRewards={seen} />);
    await screen.findByText('Nothing logged on this day.');
    await waitFor(() => expect(screen.queryByRole('button', { name: /^You .*earned/ })).toBeNull());
  });

  test('the diary shows the score on one line with its parts behind it', async () => {
    await addEntry(entry(today));
    render(<Diary />);
    const line = await screen.findByTestId('day-score');
    expect(within(line).getByText('Score so far')).toBeInTheDocument();
    expect(line).toHaveTextContent('100 of 100');
    expect(line).toHaveTextContent('Protein25 of 25');
  });

  test('today earns nothing an evening could take back', async () => {
    for (let i = 4; i >= 0; i--) await addEntry(entry(addDays(today, -i)));
    const r = await loadRewards(new Date());
    const of = (id: string) => r.badges.find((b) => b.id === id)!;
    expect(of('salt5').at).toEqual([4, 5]);
    expect(of('protein5').at).toEqual([5, 5]);
    expect(r.days.at(-1)).toMatchObject({ soFar: 100, over: false });
    expect(r.days.at(-1)!.score).toBeUndefined();
    expect(r.points).toBe(4 * 130 + 30);
  });

  test('a backup merged in adds its check-ins, wins and experiments to the ones here', async () => {
    const put = (o: Record<string, unknown>) => { for (const [k, v] of Object.entries(o)) localStorage.setItem(lsKey(k), JSON.stringify(v)); };
    put({ checkIns: { '2026-12-01': { energy: 4 } }, rewards: { won: ['2026-11-30'], badges: { first: '2026-11-01' }, seen: ['first'], seenLevel: 3 }, experiments: [{ id: 'old', rule: 'noAlcohol', watch: 'sleepMinutes', start: '2026-11-01' }] });
    const file = new File([await exportAll()], 'b.json');
    await eraseEverything();
    put({ checkIns: { '2026-12-01': { hunger: 2 }, '2026-12-02': { energy: 1 } }, rewards: { won: ['2026-12-14'], badges: { first: '2026-12-20' } }, experiments: [{ id: 'bad', rule: 'noAlcohol', watch: 'sleepMinutes', start: '2026-13-45' }] });
    await importAll(file, 'merge');
    expect(getCheckIns()).toEqual({ '2026-12-01': { energy: 4, hunger: 2 }, '2026-12-02': { energy: 1 } });
    expect(getExperiments().map((e) => e.id)).toEqual(['old']);
    const kept = JSON.parse(localStorage.getItem(lsKey('rewards'))!) as { won: string[]; badges: Record<string, string>; seenLevel: number };
    expect(kept.won.sort()).toEqual(['2026-11-30', '2026-12-14']);
    expect(kept.badges.first).toBe('2026-11-01');
    expect(kept.seenLevel).toBe(3);
  });
});

describe('what fits today', () => {
  const food = (id: string): DatasetFood => ({ id, name: id, per100g: {}, portions: [] }) as unknown as DatasetFood;
  const lookup = { search: () => [], get: (_s: string, id: string) => food(id) } as unknown as FlowDeps['lookup'];
  const meal = (key: string, id: string, slot: MealSlot, nutrients: NutrientSet): DiaryEntry => entry(key, { meal: slot, items: [{ source: 'dataset', foodId: id, grams: 100, classification: flags }], nutrients, fped: { vegCupEq: 0, fruitCupEq: 0, wholeGrainOzEq: 0 } });
  const past = addDays(today, -2);

  test('the dinner that brings the missing protein comes before the one that does not, and too big a one is not offered', () => {
    const left = t.energyKcal - 600;
    const rows = [
      meal(today, 'eaten', 'dinner', { energyKcal: left, proteinG: t.proteinG - 40, sodiumMg: 500 }),
      meal(past, 'chicken', 'dinner', { energyKcal: 500, proteinG: 45, sodiumMg: 300 }),
      meal(past, 'pasta', 'dinner', { energyKcal: 500, proteinG: 8, sodiumMg: 300 }),
      meal(past, 'feast', 'dinner', { energyKcal: 1500, proteinG: 90 }),
      meal(past, 'porridge', 'breakfast', { energyKcal: 400, proteinG: 45 }),
    ];
    const fits = fitsToday(rows, 'dinner', today, t, lookup);
    expect(fits.map((f) => f.refs[0]!.foodId)).toEqual(['chicken', 'pasta']);
    expect(fits[0]!.why).toMatch(/protein/);
  });
  test('nothing is offered when the day is as good as full, and a passed limit is said', () => {
    const past1 = meal(past, 'ham', 'lunch', { energyKcal: 400, proteinG: 30, sodiumMg: 1500 });
    expect(fitsToday([meal(today, 'eaten', 'lunch', { energyKcal: t.energyKcal }), past1], 'dinner', today, t, lookup)).toEqual([]);
    const fits = fitsToday([meal(today, 'eaten', 'breakfast', { energyKcal: 500, sodiumMg: t.sodiumMg - 100 }), past1], 'lunch', today, t, lookup);
    expect(fits[0]!.why).toBe('takes you over your sodium limit');
    // Already over, a food is only blamed for what it adds itself.
    const over = meal(today, 'eaten', 'breakfast', { energyKcal: 500, sodiumMg: t.sodiumMg + 500, satFatG: 2, addedSugarsG: 2 });
    const plain = meal(past, 'rice', 'lunch', { energyKcal: 500, proteinG: 8, sodiumMg: 0, satFatG: 1, addedSugarsG: 0 });
    const why = new Map(fitsToday([over, past1, plain], 'lunch', today, t, lookup).map((f) => [f.refs[0]!.foodId, f.why]));
    expect(why.get('rice')).toBe('fits the calories left');
    expect(why.get('ham')).toBe('adds more sodium, and you are over the limit already');
  });
  test('no alcohol, no flagged allergen, and nothing at all while the energy eaten is not known', () => {
    const ok = { energyKcal: 500, proteinG: 20, sodiumMg: 300, satFatG: 2, addedSugarsG: 2 };
    const beer = { ...meal(past, 'beer', 'lunch', ok), classification: { ...flags, alcohol: true } };
    const satay = meal(past, 'satay', 'lunch', ok);
    const nutty = { ...lookup, get: (_s: string, id: string) => ({ ...food(id), allergens: id === 'satay' ? ['Peanuts'] : [] }) } as unknown as FlowDeps['lookup'];
    expect(fitsToday([beer, satay], 'lunch', today, t, nutty).map((f) => f.refs[0]!.foodId)).toEqual(['satay']);
    expect(fitsToday([beer, satay], 'lunch', today, t, nutty, { flagged: ['peanut'] })).toEqual([]);
    const riddle = { ...meal(today, 'x', 'breakfast', {}), coverage: {} };
    expect(fitsToday([riddle, satay], 'lunch', today, t, nutty)).toEqual([]);
  });
});
