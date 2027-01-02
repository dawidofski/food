import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import type { AiDeps } from '@/ai/aiFallback';
import { estimateMissing } from '@/ai/deepseek';
import { missingOperation } from '@/ai/schemas';
import { eraseEverything, getOffProduct, putOffProduct } from '@/data/db';
import { offLookup, refreshOffFoods } from '@/data/offCache';
import { filledIn, mapOffPayload, missingFigures, NO_FLAGS, offProductToDatasetShape } from '@/domain/openFoodFacts';
import { buildBatch, hasEstimated } from '@/domain/batches';
import { resolveKnownFood } from '@/domain/resolveItems';
import { fillMissing, fillScannedIfDue } from '@/state/scannedFigures';
import type { OffProduct } from '@/types/food';
import type { NutrientSet } from '@/types/nutrients';
import { coca_cola } from '../fixtures/off/payloads';

const chia = (over: Partial<OffProduct> = {}): OffProduct => ({
  barcode: '8400000000017', name: 'Semillas de chía', brand: 'Marca', fetchedAt: '2027-01-02T10:00:00.000Z',
  per100g: { energyKcal: 444, proteinG: 20, fatG: 31, satFatG: 3.2, carbG: 4, sugarsG: 0.8, sodiumMg: 10 },
  classification: NO_FLAGS, allergens: [], traces: [], perMlNotPerGram: false, novaKnown: false, gaps: [], ...over,
});
const ai = (estimateMissing: AiDeps['estimateMissing'], over: Partial<AiDeps> = {}): AiDeps => ({
  isEnabled: () => true, getKey: () => 'test-key', isOnline: () => true, ...(estimateMissing ? { estimateMissing } : {}), ...over,
});
const says = (...sets: NutrientSet[]) => vi.fn(async () => sets);

beforeEach(async () => { await eraseEverything(); await refreshOffFoods(); });

describe('what may come back', () => {
  const p = chia();
  const read = (per100: Record<string, unknown>, q = p) => missingOperation(q.per100g, missingFigures(q), false).validate({ per100 })[0]!;

  test('the fibre of chia is kept beside carbohydrate that leaves it out', () => {
    expect(read({ fibreG: 34, calciumMg: 631 })).toEqual({ fibreG: 34, calciumMg: 631 });
  });
  test('a figure the packet has is not read from the answer', () => {
    expect(read({ proteinG: 1, fibreG: 34 })).toEqual({ fibreG: 34 });
  });
  test('a figure that cannot be true is left out', () => {
    expect(read({ fibreG: 80, transFatG: 40, addedSugarsG: 9, vitaminB12Ug: 2400, ironMg: '8', zincMg: -1, magic: 3 })).toEqual({});
    for (const raw of [null, 3, [], 'x', { per100: 'no' }]) expect(missingOperation(p.per100g, missingFigures(p), false).validate(raw)).toEqual([{}]);
  });
  test('an estimated whole smaller than a part on the packet goes, and so does an impossible energy', () => {
    expect(read({ carbG: 5 }, chia({ per100g: { sugarsG: 30 } }))).toEqual({});
    expect(read({ energyKcal: 900 }, chia({ per100g: { proteinG: 5, carbG: 5, fatG: 1 } }))).toEqual({});
  });
  test('the name, brand and known figures are sent, and the barcode is not', async () => {
    const fetchImpl = vi.fn(async (_u: unknown, _i?: RequestInit) => new Response(JSON.stringify({ choices: [{ message: { content: '{"per100":{"fibreG":34}}' } }] })));
    expect(await estimateMissing(p, { apiKey: 'test-key', fetchImpl: fetchImpl as unknown as typeof fetch })).toEqual([{ fibreG: 34 }]);
    const body = String(fetchImpl.mock.calls[0]![1]!.body);
    expect(body).toContain('Semillas de chía');
    expect(body).not.toContain(p.barcode);
    expect(JSON.parse(JSON.parse(body).messages[1].content).wanted).toContain('fibreG');
  });
});

describe('filling in a scanned product', () => {
  test('keeps the estimate apart, uses it where nothing was given, and asks once', async () => {
    await putOffProduct(chia());
    const ask = says({ fibreG: 34, ironMg: 7 });
    const filled = (await fillMissing(chia(), undefined, ai(ask)))!;
    expect(filled.per100g).toEqual(chia().per100g);
    const stored = (await getOffProduct(chia().barcode))!;
    expect(stored.per100g).toEqual(chia().per100g);
    expect(stored.estimated).toEqual({ fibreG: 34, ironMg: 7 });
    const food = offLookup.get('off', chia().barcode)!;
    expect(food.per100g).toMatchObject({ proteinG: 20, fibreG: 34, ironMg: 7 });
    const r = resolveKnownFood('off', food, 50);
    expect(r.nutrients.fibreG).toBe(17);
    expect(r.refs[0]).toMatchObject({ source: 'off', estimated: true });
    expect(fillMissing(stored, undefined, ai(ask))).toBeNull();
    expect(ask).toHaveBeenCalledTimes(1);
  });

  test('a fibre of 0 counts as not given; any other figure of the packet stands', () => {
    const p = chia({ per100g: { ...chia().per100g, fibreG: 0 }, estimated: { fibreG: 34, proteinG: 1 } });
    expect(filledIn(p)).toEqual({ fibreG: 34 });
    expect(offProductToDatasetShape(p).per100g).toMatchObject({ fibreG: 34, proteinG: 20 });
    expect(offProductToDatasetShape(chia({ per100g: { fibreG: 0 } })).per100g.fibreG).toBe(0);
  });

  test('switched off, without a key or offline, nothing is asked', async () => {
    const ask = says({ fibreG: 34 });
    expect(fillMissing(chia(), undefined, ai(ask, { isEnabled: () => false }))).toBeNull();
    expect(fillMissing(chia(), undefined, ai(ask, { getKey: () => null }))).toBeNull();
    const why = vi.fn();
    expect(await fillMissing(chia(), why, ai(ask, { isOnline: () => false }))).toBeUndefined();
    expect(why).toHaveBeenCalledWith('offline');
    expect(ask).not.toHaveBeenCalled();
  });

  test('no answer leaves it to be asked again; an empty answer does not', async () => {
    await putOffProduct(chia());
    await fillMissing(chia(), undefined, ai(async (_p, o) => { o.onFailure?.('timeout'); return []; }));
    expect((await getOffProduct(chia().barcode))!.estimated).toBeUndefined();
    await fillMissing(chia(), undefined, ai(says({})));
    expect((await getOffProduct(chia().barcode))!.estimated).toEqual({});
    expect('estimated' in offLookup.get('off', chia().barcode)!).toBe(false);
  });

  test('an answer for a product erased meanwhile does not bring it back', async () => {
    await putOffProduct(chia());
    await fillMissing(chia(), undefined, ai(async () => { await eraseEverything(); return [{ fibreG: 34 }]; }));
    expect(await getOffProduct(chia().barcode)).toBeUndefined();
  });

  test('products scanned before are completed on opening, and a refusal stops it', async () => {
    await putOffProduct(chia());
    await putOffProduct(chia({ barcode: '8400000000024' }));
    const refused = vi.fn(async (_p: OffProduct, o: { onFailure?: (f: 'rejected') => void }) => { o.onFailure?.('rejected'); return []; });
    await fillScannedIfDue(ai(refused as unknown as AiDeps['estimateMissing']), 1e12);
    expect(refused).toHaveBeenCalledTimes(1);
    const ask = says({ fibreG: 34 });
    await fillScannedIfDue(ai(ask), 1e12 + 1000);
    expect(ask).not.toHaveBeenCalled();
    await fillScannedIfDue(ai(ask), 1e12 + 3_600_000);
    expect(ask).toHaveBeenCalledTimes(2);
    expect((await getOffProduct('8400000000024'))!.estimated).toEqual({ fibreG: 34 });
  });

  test('a batch made with it is marked as partly estimated', async () => {
    await putOffProduct(chia({ estimated: { fibreG: 34 } }));
    await refreshOffFoods();
    const r = buildBatch({ name: 'Pudding', ingredientLines: [], portionCount: 2, products: [{ barcode: chia().barcode, name: 'Semillas de chía', grams: 100 }] }, offLookup);
    expect(r.batch.nutrientsPerPortion.fibreG).toBe(17);
    expect(hasEstimated(r.batch)).toBe(true);
  });

  test('a real record without fibre asks for it', () => {
    const r = mapOffPayload(coca_cola, '2027-01-02T10:00:00.000Z');
    expect(r.kind === 'found' && missingFigures(r.product)).toContain('caffeineMg');
  });
});
