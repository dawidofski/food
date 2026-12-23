// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { openDB } from 'idb';
import { beforeEach, describe, expect, test } from 'vitest';
import { addEntry, allActivities, allDoses, allSupplements, closeDiaryDb, deleteSupplement, dosesBetween, entriesBetween, eraseEverything, getHealthDay, putActivities, putSupplement, setDose } from '@/data/db';
import { exportAll, importAll } from '@/data/exportImport';
import type { DiaryEntry } from '@/types/diary';
import type { Supplement } from '@/types/supplement';

const zinc: Supplement = { id: 's1', name: 'Zinc', brand: 'HSN', barcode: '8436035130000', unit: 'tablet', amounts: { zincMg: 25 }, usual: 1, active: true, addedAt: '2026-12-01T00:00:00.000Z' };
const walk = { id: 'hc:2026-12-20T09:00:00.000Z|79', type: 79, startAt: '2026-12-20T09:00:00.000Z', endAt: '2026-12-20T09:30:00.000Z', kcal: 100 };
const flags = { processedMeat: false, redMeat: false, sweetDrink: false, alcohol: false, novaGroup: 1 as const, refinedGrain: false, vegetable: false, fruit: false, legume: false, oilyFish: false };
const meal: DiaryEntry = { id: 'e1', at: '2026-12-20T12:00:00.000Z', rawText: 'lunch', resolution: 'local', items: [], nutrients: { energyKcal: 500 }, coverage: { energyKcal: 'known' }, classification: flags, warningsShown: [], userAction: 'added', state: 'active' };

beforeEach(eraseEverything);

describe('doses', () => {
  test('one row a day, removed at zero, and kept as taken when the supplement changes', async () => {
    await putSupplement(zinc);
    await setDose('2026-12-20', zinc, 1);
    await setDose('2026-12-20', zinc, 2);
    await putSupplement({ ...zinc, amounts: { zincMg: 10 } });
    expect((await dosesBetween('2026-12-20', '2026-12-20')).map((d) => [d.units, d.amounts.zincMg])).toEqual([[2, 25]]);
    await deleteSupplement('s1');
    expect(await allDoses()).toHaveLength(1);
    await setDose('2026-12-20', zinc, 0);
    expect(await allDoses()).toEqual([]);
  });
  test('changing how many were taken on a past day keeps the amounts it was taken with', async () => {
    await setDose('2026-12-10', zinc, 1);
    await setDose('2026-12-10', { ...zinc, amounts: { zincMg: 50 }, weekdays: [1] }, 2);
    expect((await allDoses())[0]).toMatchObject({ units: 2, amounts: { zincMg: 25 } });
    expect((await allDoses())[0]!.everyDays).toBeUndefined();
  });
  test('a range takes in both of its ends and nothing outside', async () => {
    for (const d of ['2026-12-19', '2026-12-20', '2026-12-21', '2026-12-22']) await setDose(d, zinc, 1);
    expect((await dosesBetween('2026-12-20', '2026-12-21')).map((d) => d.date)).toEqual(['2026-12-20', '2026-12-21']);
  });
});

test('a backup brings back supplements, doses and walks', async () => {
  await putSupplement({ ...zinc, everyDays: 2 });
  await setDose('2026-12-20', zinc, 1);
  await putActivities([walk]);
  const held = [await allSupplements(), await allDoses(), await allActivities()];
  const text = await (await exportAll()).text();
  await eraseEverything();
  expect(await allSupplements()).toEqual([]);
  await importAll(new File([text], 'b.json'), 'replace');
  expect([await allSupplements(), await allDoses(), await allActivities()]).toEqual(held);
});

test('set weekdays survive a backup, and a bad one is refused', async () => {
  await putSupplement({ ...zinc, weekdays: [1, 2] });
  await setDose('2026-12-21', { ...zinc, weekdays: [1, 2] }, 1);
  expect((await allDoses())[0]!.everyDays).toBe(3.5);
  const text = await (await exportAll()).text();
  await importAll(new File([text], 'b.json'), 'replace');
  expect((await allSupplements())[0]!.weekdays).toEqual([1, 2]);
  for (const bad of ['[8]', '[]', '[1,1]', '"mon"']) {
    await expect(importAll(new File([text.replace(/"weekdays":\s*\[\s*1,\s*2\s*\]/, `"weekdays":${bad}`)], 'b.json'), 'replace')).rejects.toThrow();
  }
  expect(await allSupplements()).toHaveLength(1);
});

test('a backup made before supplements existed still opens', async () => {
  await addEntry(meal);
  const o = JSON.parse(await (await exportAll()).text()) as Record<string, unknown>;
  for (const k of ['activities', 'supplements', 'supplementDoses']) delete o[k];
  await eraseEverything();
  await importAll(new File([JSON.stringify(o)], 'old.json'), 'replace');
  expect(await entriesBetween('2026-12-20T00:00:00.000Z', '2026-12-21T00:00:00.000Z')).toHaveLength(1);
});

test('a diary from the version before keeps everything when it is opened by this one', async () => {
  await addEntry(meal);
  await closeDiaryDb();
  // Rebuilt as the version before left it: the same stores without the three new ones.
  const now = await openDB('food-diary');
  const kept = [...now.objectStoreNames].filter((s) => !['activities', 'supplements', 'supplementDoses'].includes(s));
  const shape = kept.map((s) => { const st = now.transaction(s).store; return { s, keyPath: st.keyPath, idx: [...st.indexNames].map((i) => ({ i, path: st.index(i).keyPath })) }; });
  now.close();
  await new Promise((done, no) => { const r = indexedDB.deleteDatabase('food-diary'); r.onsuccess = done; r.onerror = no; });
  const old = await openDB('food-diary', 6, { upgrade(d) { for (const x of shape) { const st = d.createObjectStore(x.s, { keyPath: x.keyPath as string }); for (const i of x.idx) st.createIndex(i.i, i.path as string); } } });
  await old.put('entries', meal);
  await old.put('healthDays', { date: '2026-12-20', steps: 4000 });
  old.close();
  expect((await entriesBetween('2026-12-20T00:00:00.000Z', '2026-12-21T00:00:00.000Z')).map((e) => e.id)).toEqual(['e1']);
  expect(await getHealthDay('2026-12-20')).toEqual({ date: '2026-12-20', steps: 4000 });
  await setDose('2026-12-20', zinc, 1);
  expect(await allDoses()).toHaveLength(1);
});
