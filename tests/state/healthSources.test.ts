// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { allWorkouts, eraseEverything, getHealthDay, getProfile, putHealthDay, putProfile } from '@/data/db';
import { exportAll, importAll } from '@/data/exportImport';
import { applyHealthLink, hasHelper, helperDownload, isPaired, pairWith, parseHealthLink, refusedKinds, takeHealthLink } from '@/state/healthLink';
import { getHevyKey, hevyProblem, lastHevySync, noteHevyProblem, setHevyKey } from '@/state/hevyKey';
import { addHevyFile, syncHevy, syncHevyIfDue } from '@/state/hevySync';
import { getGoals, setGoals } from '@/state/goals';
import { saveProfileEdit } from '@/state/healthImport';

beforeEach(eraseEverything);

const api = (id: string, day: string, title = 'Push') => ({ id, title, start_time: `${day}T10:00:00Z`, end_time: `${day}T11:00:00Z`, exercises: [] });
const answer = (body: unknown, status = 200) => ({ ok: status < 400, status, json: async () => body }) as Response;
/** Hands out the given answers in order and remembers what was asked. */
function server(...answers: (Response | Error)[]) {
  const asked: { url: string; key: string | undefined }[] = [];
  const get = (async (url: string, init?: RequestInit) => {
    asked.push({ url, key: (init?.headers as Record<string, string>)['api-key'] });
    const a = answers.shift();
    if (!a) throw new Error('asked for more than expected');
    if (a instanceof Error) throw a;
    return a;
  }) as typeof fetch;
  return { get, asked };
}
const ids = async () => (await allWorkouts()).map((w) => w.id).sort();

describe('Hevy sync', () => {
  test('reads every page the first time, then only what changed, deletions included', async () => {
    setHevyKey(' k1 ');
    const first = server(answer({ page: 1, page_count: 2, workouts: [api('a', '2026-12-03'), api('b', '2026-12-02')] }), answer({ page: 2, page_count: 2, workouts: [api('c', '2026-12-01')] }));
    await syncHevy(false, first.get);
    expect(first.asked.map((x) => x.key)).toEqual(['k1', 'k1']);
    expect(await ids()).toEqual(['hevy:a', 'hevy:b', 'hevy:c']);

    const next = server(answer({ page: 1, page_count: 1, events: [{ type: 'deleted', id: 'a' }, { type: 'updated', workout: api('a', '2026-12-03') }, { type: 'updated', workout: api('b', '2026-12-02', 'Legs') }] }));
    await syncHevy(false, next.get);
    expect(next.asked[0]!.url).toContain('/events?');
    expect(await ids()).toEqual(['hevy:b', 'hevy:c']);
    expect((await allWorkouts()).find((w) => w.id === 'hevy:b')!.title).toBe('Legs');
  });

  test('a connection lost half-way changes nothing and is said', async () => {
    setHevyKey('k1');
    await expect(syncHevy(true, server(answer({ page: 1, page_count: 2, workouts: [api('a', '2026-12-03')] }), new TypeError('offline')).get)).rejects.toThrow(/could not be reached/);
    expect(await ids()).toEqual([]);
    expect(lastHevySync()).toBeNull();
    expect(hevyProblem()).toMatch(/could not be reached/);
  });

  test('a refused key is said plainly', async () => {
    setHevyKey('nope');
    await expect(syncHevy(true, server(answer({}, 401)).get)).rejects.toThrow(/did not accept that key/);
  });

  test('asks at most every half hour, and never without a key', async () => {
    const get = vi.fn();
    expect(await syncHevyIfDue(Date.now(), get)).toBe(false);
    setHevyKey('k');
    expect(await syncHevyIfDue(Date.now(), server(answer({ page: 1, page_count: 0, workouts: [] })).get)).toBe(true);
    expect(await syncHevyIfDue(Date.now(), get)).toBe(false);
    expect(get).not.toHaveBeenCalled();
  });

  test('a workout in both the file and the connection is kept once', async () => {
    const start = new Date('2026-12-03T10:00:00Z');
    const m = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][start.getMonth()];
    const when = `${start.getDate()} ${m} ${start.getFullYear()}, ${start.getHours()}:${String(start.getMinutes()).padStart(2, '0')}`;
    const csv = `"title","start_time","exercise_title","set_type"\n"Push","${when}","Row","normal"`;
    expect(await addHevyFile(csv)).toEqual({ added: 1, already: 0 });
    expect(await addHevyFile(csv)).toEqual({ added: 0, already: 1 });
    setHevyKey('k');
    await syncHevy(false, server(answer({ page: 1, page_count: 1, workouts: [api('a', '2026-12-03')] })).get);
    expect(await ids()).toEqual(['hevy:a']);
    expect(await addHevyFile(csv)).toEqual({ added: 0, already: 1 });
    expect(await ids()).toEqual(['hevy:a']);
  });

  const full = (...w: unknown[]) => answer({ page: 1, page_count: 1, workouts: w });
  const backup = async () => new File([await (await exportAll()).text()], 'b.json');

  test('after a backup is brought in, everything is read again, so nothing stays missing or comes back', async () => {
    setHevyKey('k');
    await syncHevy(false, server(full(api('a', '2026-12-01'), api('b', '2026-12-02'))).get);
    const old = await backup();
    await syncHevy(true, server(full(api('b', '2026-12-02'), api('c', '2026-12-03'))).get);
    for (const mode of ['replace', 'merge'] as const) {
      await importAll(old, mode);
      expect(lastHevySync()).toBeNull();
      const again = server(full(api('b', '2026-12-02'), api('c', '2026-12-03')));
      await syncHevy(false, again.get);
      expect(again.asked[0]!.url).toContain('?page=1');
      expect(await ids()).toEqual(['hevy:b', 'hevy:c']);
    }
  });

  test('a backup brought in while Hevy is being read does not leave a gap', async () => {
    setHevyKey('k');
    await syncHevy(false, server(full(api('a', '2026-12-01'))).get);
    const old = await backup();
    await syncHevy(true, server(full(api('a', '2026-12-01'), api('b', '2026-12-02'))).get);
    const s = server(answer({ page: 1, page_count: 1, events: [] }), full(api('a', '2026-12-01'), api('b', '2026-12-02')));
    let first = true;
    const get = (async (url: string, init?: RequestInit) => {
      if (first) { first = false; await importAll(old, 'replace'); }
      return s.get(url, init);
    }) as typeof fetch;
    await syncHevy(false, get);
    expect(await ids()).toEqual(['hevy:a', 'hevy:b']);
  });

  test('two syncs at once take turns', async () => {
    setHevyKey('k');
    const s = server(full(api('a', '2026-12-01')), answer({ page: 1, page_count: 1, events: [] }));
    await Promise.all([syncHevy(false, s.get), syncHevy(false, s.get)]);
    expect(s.asked[1]!.url).toContain('/events?');
    expect(await ids()).toEqual(['hevy:a']);
  });

  test('what is true of one phone stays off the backup, and is kept when one is restored', async () => {
    pairWith('0b0c0d0e-1111-2222-3333-444455556666');
    noteHevyProblem('Hevy did not accept that key.');
    const text = await (await backup()).text();
    expect(text).not.toMatch(/healthLink|hevy\.|0b0c0d0e/);
    await importAll(new File([text], 'b.json'), 'replace');
    expect(hasHelper()).toBe(true);
    await eraseEverything();
    // A file that has them anyway is read, without them.
    await importAll(new File([text.replace('"settings": {', '"settings": { "fd.healthLink.paired": "x", "fd.hevy.lastSync": "2026-12-01T00:00:00.000Z",').replace(/,(\s*})/g, '$1')], 'b.json'), 'merge');
    expect(hasHelper()).toBe(false);
    expect(lastHevySync()).toBeNull();
  });

  test('a backup carries the workouts and never the key', async () => {
    setHevyKey('secret-hevy-key');
    await syncHevy(false, server(answer({ page: 1, page_count: 1, workouts: [api('a', '2026-12-03')] })).get);
    const text = await (await exportAll()).text();
    expect(text).not.toContain('secret-hevy-key');
    await eraseEverything();
    expect(await ids()).toEqual([]);
    expect(getHevyKey()).toBeNull();
    await importAll(new File([text], 'b.json'), 'replace');
    expect(await ids()).toEqual(['hevy:a']);
    await expect(importAll(new File([text.replace('"settings": {', '"settings": { "fd.hevy.key": "x",').replace(/,(\s*})/g, '$1')], 'b.json'), 'merge')).rejects.toThrow(/not something a backup may carry/);
  });
});

describe('figures from the Health Connect helper', () => {
  const TOKEN = '0b0c0d0e-1111-2222-3333-444455556666';
  // Exactly how the helper writes it: URL-safe base64 with no padding.
  const link = (body: unknown, token = TOKEN) => `#health=${token}.${btoa(JSON.stringify(body)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')}`;
  const good = { v: 1, days: [['2026-12-20', 8000, 450], ['2026-12-21', null, 430]], weights: [['2026-12-20', 79.4]] };

  test('reads days and weights, and leaves out what is impossible', () => {
    expect(parseHealthLink(link(good), '2026-12-22')).toEqual({
      token: TOKEN, days: [{ date: '2026-12-20', steps: 8000, sleepMinutes: 450 }, { date: '2026-12-21', sleepMinutes: 430 }], weights: [{ date: '2026-12-20', kg: 79.4 }], refused: [],
    });
    const odd = { v: 1, days: [['2027-01-01', 5, 5], ['2026-02-31', 5, 5], ['0050-01-01', 5, 5], ['2026-12-20', -5, 9999], ['x', 1, 1]], weights: [['2026-12-20', 7940]] };
    expect(parseHealthLink(link(odd), '2026-12-22')).toMatchObject({ days: [], weights: [] });
    for (const bad of ['#health=', '#health=short.e30', `#health=${TOKEN}.@@@`, link({ v: 2, days: [], weights: [] }), '#other']) expect(parseHealthLink(bad, '2026-12-22')).toBeNull();
  });

  test('is taken out of the address at once', () => {
    window.location.hash = link(good);
    expect(takeHealthLink('2026-12-22')?.days).toHaveLength(2);
    expect(window.location.hash).toBe('');
    expect(takeHealthLink('2026-12-22')).toBeNull();
  });

  test('keeps other figures, a higher step count, and a weight that was typed', async () => {
    await putProfile({ weightLog: [{ date: '2026-12-20', kg: 81 }], flaggedAllergens: [], conditions: [] });
    await putHealthDay({ date: '2026-12-20', steps: 9000, sleepScore: 77 });
    await applyHealthLink({ ...parseHealthLink(link(good), '2026-12-22')!, weights: [{ date: '2026-12-20', kg: 79.4 }, { date: '2026-12-21', kg: 79.2 }] });
    expect(await getHealthDay('2026-12-20')).toEqual({ date: '2026-12-20', steps: 9000, sleepScore: 77, sleepMinutes: 450 });
    expect((await getProfile())!.weightLog).toEqual([{ date: '2026-12-20', kg: 81 }, { date: '2026-12-21', kg: 79.2 }]);
  });

  test('says when a weight had no profile to go to, and what the helper may not read', async () => {
    expect(await applyHealthLink(parseHealthLink(link({ ...good, no: ['sleep', 'other'] }), '2026-12-22')!)).toEqual({ needsProfile: true });
    expect(refusedKinds()).toEqual(['sleep']);
    await putProfile({ weightLog: [], flaggedAllergens: [], conditions: [] });
    expect(await applyHealthLink(parseHealthLink(link(good), '2026-12-22')!)).toEqual({ needsProfile: false });
    expect(refusedKinds()).toEqual([]);
  });

  test('a profile saved from a screen opened earlier keeps the weights that arrived since', async () => {
    const seen = { weightLog: [{ date: '2026-12-01', kg: 82 }], flaggedAllergens: [], conditions: [] };
    await putProfile(seen);
    await applyHealthLink(parseHealthLink(link(good), '2026-12-22')!);
    await saveProfileEdit({ ...seen, weightLog: [], heightCm: 180 }, seen);
    expect(await getProfile()).toMatchObject({ heightCm: 180, weightLog: [{ date: '2026-12-20', kg: 79.4 }] });
  });

  test('only the code that was said yes to is trusted', () => {
    expect(isPaired(TOKEN)).toBe(false);
    pairWith(TOKEN);
    expect(isPaired(TOKEN)).toBe(true);
    expect(isPaired('someone-elses-code-123')).toBe(false);
  });

  test('the download comes from the repository the app is served from', () => {
    expect(helperDownload('someone.github.io', '/food/')).toBe('https://github.com/someone/food/releases/download/health-helper/food-diary-health.apk');
    expect(helperDownload('localhost', '/food/')).toBeNull();
  });
});

test('a damaged goal reads as not set', () => {
  setGoals({ workoutsPerWeek: 3, stepsPerDay: 8000 });
  expect(getGoals()).toEqual({ workoutsPerWeek: 3, stepsPerDay: 8000 });
  localStorage.setItem('fd.goals', '{"workoutsPerWeek":"3","weight":{"targetKg":0}}');
  expect(getGoals()).toEqual({});
  localStorage.setItem('fd.goals', 'null');
  expect(getGoals()).toEqual({});
});
