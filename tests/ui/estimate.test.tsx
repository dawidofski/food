import 'fake-indexeddb/auto';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { AiDeps } from '@/ai/aiFallback';
import type { InterpretOptions } from '@/ai/deepseek';
import type { AiEstimate } from '@/ai/schemas';
import { allBatches, allCustomFoods, entriesBetween, eraseEverything, getProfile, putProfile } from '@/data/db';
import { exportAll, importAll } from '@/data/exportImport';
import { customFoodToDatasetShape, NO_FLAGS, refreshCustomFoods, updateCustomFood, withCustomFoods } from '@/domain/customFoods';
import { catalogue } from '@/rules/catalogue';
import { clearApiKey, getApiKey, isAiEnabled, setAiSwitch, setApiKey } from '@/state/aiSettings';
import { defaultDeps, type FlowDeps } from '@/state/useEntryFlow';
import BatchBuilder from '@/ui/screens/BatchBuilder';
import Log from '@/ui/screens/Log';
import MyFoods from '@/ui/screens/MyFoods';
import Settings from '@/ui/screens/Settings';
import { fixtureLookup } from '../fixtures/batchFoods';

const kroket: AiEstimate = {
  name: 'Meat croquette (kroket)', grams: 140, portion: { label: '1 piece', grams: 70 }, allergens: ['gluten', 'milk'],
  classification: { ...NO_FLAGS, refinedGrain: true, novaGroup: 4 },
  per100g: { energyKcal: 230, proteinG: 7, carbG: 22, fatG: 12, zincMg: 1.1, vitaminB12Ug: 0.4, caffeineMg: 0 },
};
const aiOf = (answer: AiEstimate[] | ((t: string, o: InterpretOptions) => Promise<AiEstimate[]>), over: Partial<AiDeps> = {}) => {
  const estimate = vi.fn(async (t: string, o: InterpretOptions) => (typeof answer === 'function' ? answer(t, o) : answer));
  const ai: AiDeps = { isEnabled: () => true, getKey: () => 'test-key', isOnline: () => true, estimate, ...over };
  return { ai, estimate };
};
const lookup = withCustomFoods(fixtureLookup);
const depsWith = (ai: AiDeps | undefined, rules: FlowDeps['rules'] = []): FlowDeps => {
  const { ai: _real, ...rest } = defaultDeps;
  return { ...rest, lookup, rules, loadData: refreshCustomFoods, isDataReady: () => true, ...(ai ? { ai } : {}) };
};
const stored = () => entriesBetween('2000-01-01T00:00:00.000Z', '2100-01-01T00:00:00.000Z');
const press = async (name: RegExp | string) => {
  const b = await screen.findByRole('button', { name });
  await act(async () => { fireEvent.click(b); });
};
const log = async (text: string, deps: FlowDeps) => {
  cleanup();
  render(<Log deps={deps} />);
  fireEvent.change(screen.getByRole('textbox'), { target: { value: text } });
  await press(/^log$/i);
};
const entries = async (n: number) => {
  await waitFor(async () => expect(await stored()).toHaveLength(n));
  return stored();
};

beforeEach(async () => { await eraseEverything(); localStorage.clear(); await refreshCustomFoods(); });
afterEach(cleanup);

describe('food the app does not know', () => {
  test('is worked out by DeepSeek and logged at once, with every nutrient, marked as an estimate', async () => {
    const { ai, estimate } = aiOf([kroket]);
    await log('two kroketten', depsWith(ai));
    const [e] = await entries(1);
    expect(e!.nutrients.energyKcal).toBeCloseTo(322, 5);
    expect(e!.nutrients.zincMg).toBeCloseTo(1.54, 5);
    expect(e!.nutrients.caffeineMg).toBe(0);
    expect(e!.coverage.caffeineMg).toBe('known');
    expect(e!.coverage.ironMg).toBe('unknown');
    expect(e!.resolution).toBe('ai');
    expect(e!.items[0]).toMatchObject({ source: 'ai', grams: 140 });
    expect(e!.classification.novaGroup).toBe(4);
    expect(estimate.mock.calls.map((c) => c[0])).toEqual(['two kroketten']);
    expect((await screen.findAllByTestId('ai-estimate')).length).toBeGreaterThan(0);
  });

  test('is known the next time without asking again, in the amount said then', async () => {
    const { ai, estimate } = aiOf([kroket]);
    await log('two kroketten', depsWith(ai));
    await entries(1);
    await log('3 kroketten', depsWith(aiOf([], { isOnline: () => false }).ai));
    const rows = await entries(2);
    expect(rows.map((r) => r.items[0]!.grams).sort((a, b) => a - b)).toEqual([140, 210]);
    expect(estimate).toHaveBeenCalledTimes(1);
    expect(await allCustomFoods()).toHaveLength(1);
  });

  test('never stands in for another word it only resembles', async () => {
    await log('two kroketten', depsWith(aiOf([kroket]).ai));
    await entries(1);
    expect(lookup.search('kroket')).toEqual([]);
    expect(lookup.search('meat')).toEqual([]);
    expect(lookup.search('kroketten')[0]).toMatchObject({ source: 'ai' });
  });

  test('only the unknown part is sent, and what is known keeps the figures it has', async () => {
    const { ai, estimate } = aiOf([kroket]);
    await log('100 g chicken breast and two kroketten', depsWith(ai));
    const [e] = await entries(1);
    expect(estimate.mock.calls.map((c) => c[0])).toEqual(['two kroketten']);
    expect(e!.items.map((i) => i.source)).toEqual(['dataset', 'ai']);
    expect(e!.nutrients.energyKcal).toBeCloseTo(165 + 322, 5);
    expect(e!.coverage.zincMg).toBe('partial');
  });

  test('a weight the person gave is theirs, whatever came back', async () => {
    await log('300 g kroketten', depsWith(aiOf([kroket]).ai));
    expect((await entries(1))[0]!.items[0]!.grams).toBe(300);
  });

  test('words that are no list of foods are sent whole, and may hold several foods', async () => {
    const { ai, estimate } = aiOf([kroket, { ...kroket, name: 'Mustard', grams: 10, portion: { label: '1 tsp', grams: 5 } }]);
    await log('2 tbsp', depsWith(ai));
    const [e] = await entries(1);
    expect(estimate.mock.calls[0]![0]).toBe('2 tbsp');
    expect(e!.items.map((i) => i.grams)).toEqual([140, 10]);
    // A phrase that held two foods is the name of neither.
    expect((await allCustomFoods()).flatMap((f) => f.synonyms)).toEqual([]);
  });

  test('a corrected estimate is the person\u2019s own, and is not replaced by a new guess', async () => {
    await log('two kroketten', depsWith(aiOf([kroket]).ai));
    await entries(1);
    const [f] = await allCustomFoods();
    const same = { name: f!.name, per100g: f!.nutrientsPer100g, classification: f!.classification, allergens: f!.allergens, synonyms: f!.synonyms, referencePortion: f!.referencePortion };
    expect((await updateCustomFood(f!.id, { ...same, name: 'Kroket' })).estimated).toBe(true);
    const mine = await updateCustomFood(f!.id, { ...same, per100g: { ...same.per100g, energyKcal: 200 } });
    expect(mine.estimated).toBeUndefined();
    expect(customFoodToDatasetShape(mine).per100g.energyKcal).toBe(200);
    // The same food under other words: theirs is used.
    await log('two bitterkroketten', depsWith(aiOf([kroket]).ai));
    const rows = await entries(2);
    const last = rows.find((r) => /bitter/.test(r.rawText))!;
    expect(last.items[0]).toMatchObject({ source: 'custom', foodId: f!.id });
    expect(last.nutrients.energyKcal).toBeCloseTo(280, 5);
  });

  test('a flagged allergen is never given an all-clear by a guess', async () => {
    const p = { ...(await import('../fixtures/profile')).ownerProfile, flaggedAllergens: ['sesame'] };
    await putProfile(p);
    expect((await getProfile())?.flaggedAllergens).toEqual(['sesame']);
    await log('two kroketten', depsWith(aiOf([kroket]).ai, catalogue));
    await waitFor(() => expect(document.body.textContent).toMatch(/what it says about allergens is a guess/i));
  });

  test('a backup carries it', async () => {
    await log('two kroketten', depsWith(aiOf([kroket]).ai));
    await entries(1);
    const text = await (await exportAll()).text();
    await eraseEverything();
    await importAll(new File([text], 'b.json'), 'replace');
    expect((await allCustomFoods())[0]).toMatchObject({ estimated: true, name: kroket.name });
    expect((await stored())[0]!.items[0]!.source).toBe('ai');
  });
});

describe('when DeepSeek does not help', () => {
  test.each([
    ['offline', /could not be reached/i], ['timeout', /took too long/i], ['rejected', /refused the request/i], ['bad-response', /nothing usable/i],
  ] as const)('%s is said, nothing is saved, and it can be asked again', async (why, says) => {
    let first = true;
    const { ai } = aiOf(async (_t, o) => { if (first) { first = false; o.onFailure?.(why); return []; } return [kroket]; });
    await log('two kroketten', depsWith(ai));
    expect(await screen.findByTestId('no-estimate')).toHaveTextContent(says);
    expect(await stored()).toHaveLength(0);
    expect(await allCustomFoods()).toHaveLength(0);
    await press(/ask deepseek again/i);
    await entries(1);
  });

  test('a call that throws leaves the person able to add it by hand', async () => {
    await log('two kroketten', depsWith(aiOf(async () => { throw new Error('boom'); }).ai));
    expect(await screen.findByRole('button', { name: /add .*own food/i })).toBeInTheDocument();
  });

  test.each([['switched off', { isEnabled: () => false }], ['without a key', { getKey: () => null }], ['offline', { isOnline: () => false }]])('it is not asked when %s', async (_n, over) => {
    const { ai, estimate } = aiOf([kroket], over);
    await log('two kroketten', depsWith(ai));
    expect(await screen.findByText(/don.t know/i)).toBeInTheDocument();
    expect(estimate).not.toHaveBeenCalled();
  });

  test('switched off, the screen says what switching it on would do', async () => {
    await log('two kroketten', depsWith(undefined));
    expect(await screen.findByTestId('no-estimate')).toHaveTextContent(/switched on in settings/i);
    expect(screen.queryByRole('button', { name: /ask deepseek again/i })).not.toBeInTheDocument();
  });

  test('a wait that was stopped logs nothing and keeps nothing', async () => {
    let answer: (v: AiEstimate[]) => void = () => undefined;
    await log('two kroketten', depsWith(aiOf(() => new Promise((r) => { answer = r; })).ai));
    expect(await screen.findByText(/working out what is in it/i)).toBeInTheDocument();
    await press(/^stop$/i);
    await act(async () => { answer([kroket]); await new Promise((r) => setTimeout(r, 20)); });
    expect(await stored()).toHaveLength(0);
    expect(await allCustomFoods()).toHaveLength(0);
    expect(screen.getByRole('textbox')).toHaveValue('two kroketten');
  });
});

describe('where estimates show', () => {
  test('My foods lists them apart from the person\u2019s own', async () => {
    await log('two kroketten', depsWith(aiOf([kroket]).ai));
    await entries(1);
    cleanup();
    render(<MyFoods />);
    expect(await screen.findByRole('heading', { name: /worked out by deepseek/i })).toBeInTheDocument();
    expect(screen.getByTestId('ai-estimate')).toBeInTheDocument();
    expect(screen.queryByTestId('self-reported')).not.toBeInTheDocument();
  });

  test('an ingredient the database lacks is estimated into a batch, which says so', async () => {
    const { ai, estimate } = aiOf([{ ...kroket, name: 'Seitan', grams: 200, portion: { label: '1 serving', grams: 100 } }]);
    render(<BatchBuilder deps={{ lookup, loadData: refreshCustomFoods, ai }} />);
    await press('Cook a batch');
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Stew' } });
    fireEvent.change(screen.getByLabelText(/^Ingredients/), { target: { value: '200 g seitan\n100 g chicken breast' } });
    await press('Work out the portions');
    // 200 g at 230 and 100 g at 165, over 4.
    expect(await screen.findByTestId('per-portion')).toHaveTextContent('156 kcal');
    expect(within(screen.getByTestId('batch-estimates')).getByRole('listitem')).toHaveTextContent('200 g seitan, counted as 200 g');
    expect(estimate.mock.calls.map((c) => c[0])).toEqual(['200 g seitan']);
    await press('Save batch');
    await waitFor(async () => expect(await allBatches()).toHaveLength(1));
    expect(await screen.findByTestId('ai-estimate')).toHaveTextContent('Partly an AI estimate');
  });
});

describe('the settings screen', () => {
  test('states what is sent and what comes back before it can be switched on, and starts off', () => {
    render(<Settings open="connections" />);
    const text = document.body.textContent ?? '';
    expect(text).toMatch(/third party outside your device/i);
    expect(text).toMatch(/whole line is sent[\s\S]*300 characters/i);
    expect(text).toMatch(/figures are an estimate/i);
    expect(text).toMatch(/diary.*profile.*targets.*totals.*never sent/i);
    expect(isAiEnabled()).toBe(false);
    expect(screen.queryByRole('checkbox', { name: /let deepseek/i })).not.toBeInTheDocument();
  });

  test('saving a key stores it, switches it on and shows only a masked key', async () => {
    render(<Settings open="connections" />);
    fireEvent.change(screen.getByLabelText(/deepseek api key/i), { target: { value: 'test-key-abcd1234' } });
    await press(/save key and turn on/i);
    expect(getApiKey()).toBe('test-key-abcd1234');
    expect(isAiEnabled()).toBe(true);
    expect(document.body.textContent).toContain('1234');
    expect(document.body.textContent).not.toContain('abcd');
  });

  test('the switch turns it off while keeping the key, and clear key removes the key', async () => {
    setApiKey('test-key-abcd1234');
    setAiSwitch(true);
    render(<Settings open="connections" />);
    await act(async () => { fireEvent.click(screen.getByRole('checkbox', { name: /let deepseek/i })); });
    expect(isAiEnabled()).toBe(false);
    expect(getApiKey()).toBe('test-key-abcd1234');
    await press(/clear key/i);
    expect(getApiKey()).toBeNull();
    clearApiKey();
  });
});
