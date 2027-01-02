import 'fake-indexeddb/auto';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { addEntry, allBatches, entriesBetween, eraseEverything, getOffProduct, getProfile, putProfile } from '@/data/db';
import { exportAll, importAll } from '@/data/exportImport';
import { findScannedProduct, offLookup, refreshOffFoods, withOpenFoodFacts } from '@/data/offCache';
import type { AiDeps } from '@/ai/aiFallback';
import { completeBatches, fillMissing } from '@/state/scannedFigures';
import type { NutrientSet } from '@/types/nutrients';
import { batchHasScannedIngredient, batchLookup, buildBatch, rebuildBatch, refreshBatches, saveBatch, withBatches } from '@/domain/batches';
import { combineLookups } from '@/domain/foodLookup';
import { catalogue } from '@/rules/catalogue';
import type { FlowDeps } from '@/state/useEntryFlow';
import BatchBuilder from '@/ui/screens/BatchBuilder';
import Log from '@/ui/screens/Log';
import type { ScanDeps } from '@/ui/screens/ScanBarcode';
import { chicken, fixtureLookup } from '../fixtures/batchFoods';
import { coca_cola } from '../fixtures/off/payloads';

const COLA = '5449000054227';
const NAME = 'Coca-Cola Original Taste';
const reply = vi.fn(async () => new Response(JSON.stringify(coca_cola), { status: 200, headers: { 'content-type': 'application/json' } }));
const scan: ScanDeps = {
  find: (barcode, opts) => findScannedProduct(barcode, { ...opts, deps: { fetchImpl: reply as unknown as typeof fetch, now: () => new Date() } }),
  availability: () => ({ kind: 'no-api', reason: 'No reader here.' }),
  openCamera: async () => ({ ok: false, reason: 'no camera in a test' }),
  getDetector: () => undefined,
  stopCamera: () => undefined,
};
const deps = { lookup: combineLookups(fixtureLookup, { search: () => [], get: offLookup.get }), loadData: async () => { await refreshOffFoods(); } };

const press = async (name: string | RegExp) => { await act(async () => { fireEvent.click(screen.getByRole('button', { name })); }); };
const edit = async () => { await screen.findByRole('button', { name: /^Edit Glazed/ }); await press(/^Edit Glazed/); };
const fill = (label: string | RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

beforeEach(async () => { await eraseEverything(); await refreshBatches(); await refreshOffFoods(); reply.mockClear(); });
afterEach(cleanup);

async function addCola(grams: string) {
  await press('Add by barcode or its number');
  fill(/barcode digits/i, COLA);
  await press('Look it up');
  await screen.findByTestId('scan-review');
  fill(/How much goes in/, grams);
  await press('Add to the batch');
}
async function cook(grams = '500') {
  render(<BatchBuilder deps={deps} scan={scan} />);
  await press('Cook a batch');
  fill('Name', 'Glazed chicken');
  fill(/^Ingredients/, '200 g chicken breast');
  await addCola(grams);
}

describe('a batch with a product added by its barcode', () => {
  test('counts the grams that went in, and keeps what was filled in before scanning', async () => {
    await cook();
    expect(screen.getByLabelText('Name')).toHaveValue('Glazed chicken');
    expect(screen.getByLabelText(`Grams of ${NAME}`)).toHaveValue('500');
    await press('Work out the portions');
    // 200 g at 165 kcal and 500 g at 42 kcal, over 4 portions.
    expect(await screen.findByTestId('per-portion')).toHaveTextContent('135 kcal');
    await press('Save batch');
    await waitFor(async () => expect(await allBatches()).toHaveLength(1));
    const [b] = await allBatches();
    expect(b!.ingredients.map((i) => i.product?.grams)).toEqual([undefined, 500]);
    expect(b!.ingredients[1]!.refs[0]).toMatchObject({ source: 'off', foodId: COLA, grams: 500 });
    expect(await screen.findByTestId('off-sourced')).toHaveTextContent('Partly Open Food Facts');
  });

  test('takes several products without leaving the scanner', async () => {
    render(<BatchBuilder deps={deps} scan={scan} />);
    await press('Cook a batch');
    fill('Name', 'Two bottles');
    await press('Add by barcode or its number');
    for (const grams of ['330', '500']) {
      fill(/barcode digits/i, COLA);
      await press('Look it up');
      await screen.findByTestId('scan-review');
      expect(screen.getByLabelText(/How much goes in/)).toHaveValue('');
      fill(/How much goes in/, grams);
      await press('Add and scan another');
    }
    expect(within(screen.getByTestId('scan-added')).getAllByRole('listitem').map((l) => l.textContent)).toEqual([`${NAME}, 330 g`, `${NAME}, 500 g`]);
    await press('Done scanning');
    expect(screen.getAllByLabelText(`Grams of ${NAME}`).map((x) => (x as HTMLInputElement).value)).toEqual(['330', '500']);
  });

  test('no weight is guessed, and none is accepted that is not one', async () => {
    render(<BatchBuilder deps={deps} scan={scan} />);
    await press('Cook a batch');
    await press('Add by barcode or its number');
    fill(/barcode digits/i, COLA);
    await press('Look it up');
    await screen.findByTestId('scan-review');
    expect(screen.getByLabelText(/How much goes in/)).toHaveValue('');
    await press('Add to the batch');
    expect(screen.getByRole('alert')).toHaveTextContent(/Say how much of it goes in/);
  });

  test('the weight can be changed later, and the product is taken out again', async () => {
    await cook();
    await press('Work out the portions');
    await press('Save batch');
    await edit();
    expect(screen.getByLabelText(/^Ingredients/)).toHaveValue('200 g chicken breast');
    fill(`Grams of ${NAME}`, '');
    await press('Work out the portions');
    expect(screen.getByRole('alert')).toHaveTextContent(`Say how many grams of ${NAME} go in.`);
    fill(`Grams of ${NAME}`, '1000');
    await press('Work out the portions');
    expect(await screen.findByTestId('per-portion')).toHaveTextContent('188 kcal');
    await press(`Remove ${NAME}`);
    await press('Work out the portions');
    expect(await screen.findByTestId('per-portion')).toHaveTextContent('83 kcal');
  });

  test('after a restored backup the product is looked up again by its barcode when the batch is edited', async () => {
    await cook();
    await press('Work out the portions');
    await press('Save batch');
    await waitFor(async () => expect(await allBatches()).toHaveLength(1));
    cleanup();
    const text = await (await exportAll()).text();
    await eraseEverything();
    await importAll(new File([text], 'b.json'), 'replace');
    await refreshOffFoods();
    expect(offLookup.get('off', COLA)).toBeUndefined();
    reply.mockClear();
    render(<BatchBuilder deps={deps} scan={scan} />);
    await edit();
    await press('Work out the portions');
    expect(await screen.findByTestId('per-portion')).toHaveTextContent('135 kcal');
    expect(reply).toHaveBeenCalledTimes(1);
    await expect(importAll(new File([text.replace(`"barcode":"${COLA}"`, '"barcode":"../x"').replace(`"barcode": "${COLA}"`, '"barcode": "../x"')], 'b.json'), 'replace')).rejects.toThrow(/barcode/);
  });

  test('a product that cannot be looked up is said to be missing, never counted as nothing', async () => {
    await cook();
    await press('Work out the portions');
    await press('Save batch');
    await screen.findByRole('button', { name: /^Edit Glazed/ });
    const gone = { ...deps, lookup: fixtureLookup };
    cleanup();
    render(<BatchBuilder deps={gone} scan={{ ...scan, find: async () => ({ kind: 'offline', reason: 'offline' }) }} />);
    await edit();
    await press('Work out the portions');
    const missing = await screen.findByTestId('unresolved');
    expect(missing).toHaveTextContent(`500 g ${NAME}`);
    expect(missing).toHaveTextContent(/Connect to the internet/);
    expect(screen.getByTestId('per-portion')).toHaveTextContent('(at least)');
    await press(/^Save anyway/);
    await waitFor(async () => expect((await allBatches())[0]!.ingredients[1]!.refs).toEqual([]));
    // It still went into the pot, so its allergens are still not something the app can vouch for.
    await refreshBatches();
    expect(batchHasScannedIngredient((await allBatches())[0]!.id)).toBe(true);
  });

  test('allergens known before stay on a batch whose product cannot be found again', () => {
    const product = { barcode: COLA, name: NAME, grams: 100 };
    const milk = { ...chicken, id: COLA, allergens: ['milk'] };
    const known = combineLookups(fixtureLookup, { search: () => [], get: (s, id) => (s === 'off' && id === COLA ? milk : undefined) });
    const { batch } = buildBatch({ name: 'Bake', portionCount: 2, ingredientLines: ['200 g chicken breast'], products: [product] }, known);
    expect(batch.allergens).toEqual(['milk']);
    expect(rebuildBatch(batch, { name: 'Bake 2' }, fixtureLookup).batch.allergens).toEqual(['milk']);
    expect(rebuildBatch(batch, { products: [] }, fixtureLookup).batch.allergens).toBeUndefined();
  });

  test('figures worked out for what has changed since are not shown', async () => {
    let go = (): void => undefined;
    const slow = { ...deps, loadData: () => new Promise<void>((r) => { go = r; }) };
    render(<BatchBuilder deps={slow} scan={scan} />);
    await press('Cook a batch');
    fill('Name', 'Chicken');
    fill(/^Ingredients/, '200 g chicken breast');
    await press('Work out the portions');
    fill('Portions it makes', '6');
    await act(async () => { go(); });
    expect(screen.queryByTestId('per-portion')).toBeNull();
    expect(screen.getByRole('button', { name: 'Work out the portions' })).toBeEnabled();
  });

  test('a flagged allergen is reported as not fully checked when a portion is logged', async () => {
    await putProfile({ heightCm: 180, weightLog: [], flaggedAllergens: ['milk'], conditions: [] });
    await cook();
    await press('Work out the portions');
    await press('Save batch');
    cleanup();
    const flow: FlowDeps = {
      lookup: withBatches(withOpenFoodFacts(fixtureLookup)), rules: catalogue, now: () => new Date(),
      loadData: async () => { await refreshOffFoods(); await refreshBatches(); }, isDataReady: () => true,
      store: { addEntry, entriesBetween, getProfile },
    };
    render(<Log deps={flow} />);
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'a portion of glazed chicken' } });
    await press(/^log$/i);
    const gate = await screen.findByTestId('warning-gate');
    expect(gate).toHaveTextContent(/could not fully check Glazed chicken \(a scanned product went into it\)/);
    await act(async () => { fireEvent.click(within(gate).getByRole('button', { name: /^add/i })); });
    const day = 864e5;
    await waitFor(async () => expect((await entriesBetween(new Date(Date.now() - day).toISOString(), new Date(Date.now() + day).toISOString()))[0]?.items[0]?.scanned).toBe(true));
  });
});

describe('what Open Food Facts does not have for a product in a batch', () => {
  const ai = (answer: () => Promise<NutrientSet[]>): AiDeps => ({ isEnabled: () => true, getKey: () => 'test-key', isOnline: () => true, estimateMissing: answer });
  const filling = (answer: () => Promise<NutrientSet[]>): ScanDeps => ({ ...scan, fill: (p, onFailure) => fillMissing(p, onFailure, ai(answer)) });

  test('is filled in, also when it was added before the answer came', async () => {
    let answer: (v: NutrientSet[]) => void = () => undefined;
    render(<BatchBuilder deps={deps} scan={filling(() => new Promise((r) => { answer = r; }))} />);
    await press('Cook a batch');
    fill('Name', 'Glazed chicken');
    await addCola('500');
    await press('Go on without them');
    await press('Work out the portions');
    await act(async () => { answer([{ caffeineMg: 10 }]); });
    expect(await screen.findByTestId('batch-filled-in')).toHaveTextContent(NAME);
    expect(screen.queryByTestId('batch-estimates')).not.toBeInTheDocument();
    await press('Save batch');
    await waitFor(async () => expect(await allBatches()).toHaveLength(1));
    const [b] = await allBatches();
    expect(b!.nutrientsPerPortion.caffeineMg).toBe(12.5);
    expect(b!.coverage.caffeineMg).toBe('known');
    expect(await screen.findByTestId('ai-estimate')).toHaveTextContent('Partly an AI estimate');
  });

  test('completes a batch already in the fridge, and leaves its known figures and portions alone', async () => {
    await findScannedProduct(COLA, { deps: { fetchImpl: reply as unknown as typeof fetch } });
    const product = { barcode: COLA, name: NAME, grams: 500 };
    const { batch } = buildBatch({ name: 'Cola jelly', ingredientLines: [], products: [product], portionCount: 4 }, deps.lookup);
    // Corrected by hand, and one portion eaten.
    const was = { ...batch, portionsRemaining: 3, nutrientsPerPortion: { ...batch.nutrientsPerPortion, proteinG: 99 }, coverage: { ...batch.coverage, proteinG: 'known' as const } };
    await saveBatch(was);
    expect(await completeBatches(deps.lookup, deps.loadData)).toBe(0);
    await fillMissing((await getOffProduct(COLA))!, undefined, ai(async () => [{ caffeineMg: 10 }]));
    expect(await completeBatches(deps.lookup, deps.loadData)).toBe(1);
    const [b] = await allBatches();
    expect(b).toMatchObject({ portionsRemaining: 3, nutrientsPerPortion: { caffeineMg: 12.5, proteinG: 99, energyKcal: was.nutrientsPerPortion.energyKcal } });
    expect(batchLookup.get('batch', b!.id)!.per100g.caffeineMg).toBeGreaterThan(0);
    expect(await completeBatches(deps.lookup, deps.loadData)).toBe(0);
  });

  test('a figure another ingredient lacks stays as it was', async () => {
    await findScannedProduct(COLA, { deps: { fetchImpl: reply as unknown as typeof fetch } });
    const { batch } = buildBatch({ name: 'Glazed', ingredientLines: ['200 g chicken breast'], products: [{ barcode: COLA, name: NAME, grams: 500 }], portionCount: 4 }, deps.lookup);
    await saveBatch(batch);
    await fillMissing((await getOffProduct(COLA))!, undefined, ai(async () => [{ caffeineMg: 10 }]));
    await completeBatches(deps.lookup, deps.loadData);
    const [b] = await allBatches();
    expect(b!.coverage.caffeineMg).not.toBe('known');
    expect(b!.nutrientsPerPortion.energyKcal).toBe(batch.nutrientsPerPortion.energyKcal);
  });
});
