// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { deleteDB, openDB } from 'idb';
import { afterEach, expect, test } from 'vitest';
import { allEntriesIncludingTombstones, allSavedMeals, allWorkouts, closeDiaryDb, isDbBlocked, onDbBlocked } from '@/data/db';

afterEach(async () => { await closeDiaryDb(); await deleteDB('food-diary'); });
const soon = () => new Promise((r) => setTimeout(r, 50));

test('says so while an older copy of the app holds the diary, and opens once it lets go', async () => {
  const old = await openDB('food-diary', 1, { upgrade: (d) => { d.createObjectStore('entries', { keyPath: 'id' }).createIndex('at', 'at'); } });
  let told = 0;
  const stop = onDbBlocked(() => told++);
  const reading = allWorkouts();
  await soon();
  expect(isDbBlocked()).toBe(true);
  old.close();
  expect(await reading).toEqual([]);
  expect(isDbBlocked()).toBe(false);
  expect(told).toBe(2);
  stop();
});

test('lets go when a newer copy wants to upgrade', async () => {
  await allWorkouts();
  const newer = await openDB('food-diary', 99, {});
  expect(newer.version).toBe(99);
  newer.close();
});

test('an older diary keeps everything when it is brought up to date', async () => {
  const old = await openDB('food-diary', 5, {
    upgrade: (d) => {
      d.createObjectStore('entries', { keyPath: 'id' }).createIndex('at', 'at');
      d.createObjectStore('savedMeals', { keyPath: 'id' });
    },
  });
  const row = { id: 'e1', at: '2026-12-01T08:00:00.000Z', rawText: 'toast', state: 'active' };
  await old.put('entries', row);
  await old.put('savedMeals', { id: 'm1', name: 'Breakfast', refs: [], savedAt: row.at });
  old.close();
  expect(await allWorkouts()).toEqual([]);
  expect(await allEntriesIncludingTombstones()).toEqual([row]);
  expect((await allSavedMeals()).map((m) => m.id)).toEqual(['m1']);
});
