import 'fake-indexeddb/auto';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { addEntry, allEntriesIncludingTombstones, allOffProducts, entriesBetween, eraseEverything, getProfile, putProfile } from '@/data/db';
import { findScannedProduct, refreshOffFoods, withOpenFoodFacts } from '@/data/offCache';
import type { FoodLookup } from '@/domain/foodLookup';
import { catalogue } from '@/rules/catalogue';
import type { FlowDeps } from '@/state/useEntryFlow';
import Log from '@/ui/screens/Log';
import type { ScanDeps } from '@/ui/screens/ScanBarcode';
import { coca_cola, lu_prince } from '../fixtures/off/payloads';

const COLA = '5449000054227';
const FETCHED = '2026-11-16T19:00:00.000Z';

const empty: FoodLookup = { search: () => [], get: () => undefined };
const deps: FlowDeps = {
  lookup: withOpenFoodFacts(empty),
  rules: catalogue,
  now: () => new Date('2026-11-16T19:05:00Z'),
  loadData: async () => { await refreshOffFoods(); },
  isDataReady: () => true,
  store: { addEntry, entriesBetween, getProfile },
};

function okFetch(payload: unknown) {
  return vi.fn(async () => new Response(JSON.stringify(payload), { status: 200, headers: { 'content-type': 'application/json' } }));
}

/**
 * No camera and no network anywhere in these tests. The lookup goes through the REAL cache so the stored product
 * is the one the entry flow reads back by its barcode, exactly as it is on a phone; only `fetch` is replaced.
 */
function scanDeps(find: ScanDeps['find']): ScanDeps {
  return {
    find,
    availability: () => ({ kind: 'no-api', reason: 'This browser has no built-in barcode reader.' }),
    openCamera: async () => ({ ok: false, reason: 'no camera in a test' }),
    getDetector: () => undefined,
    stopCamera: () => undefined,
  };
}

/** The whole path, with one stubbed HTTP reply. */
const viaFetch = (payload: unknown): ScanDeps['find'] =>
  (barcode, opts) =>
    findScannedProduct(barcode, { ...opts, deps: { fetchImpl: okFetch(payload) as unknown as typeof fetch, now: () => new Date(FETCHED) } });

const found = viaFetch(coca_cola);

const press = async (name: RegExp) => {
  const el = screen.getByRole('button', { name });
  await act(async () => { fireEvent.click(el); });
};

async function openScanner(find: ScanDeps['find'] = found) {
  render(<Log deps={deps} scan={scanDeps(find)} />);
  await press(/scan a barcode/i);
  return screen.getByTestId('scan-panel');
}

async function typeBarcode(code: string) {
  fireEvent.change(screen.getByLabelText(/barcode digits/i), { target: { value: code } });
  await press(/look it up/i);
}

beforeEach(async () => {
  await eraseEverything();
  await refreshOffFoods();
});
afterEach(cleanup);

describe('scanning a barcode', () => {
  test('where the browser has no barcode reader, it says so and offers the digits instead', async () => {
    const panel = await openScanner();
    expect(within(panel).getByText(/no built-in barcode reader/i)).toBeInTheDocument();
    expect(within(panel).getByLabelText(/barcode digits/i)).toBeInTheDocument();
    // never a button that does nothing
    expect(within(panel).queryByRole('button', { name: /start the camera/i })).not.toBeInTheDocument();
  });

  test('a barcode that cannot be right is refused before anything is looked up', async () => {
    const find = vi.fn(found);
    await openScanner(find);
    await typeBarcode('5449000054228');
    expect(await screen.findByRole('alert')).toHaveTextContent(/do not check out/i);
    expect(find).not.toHaveBeenCalled();
  });

  test('a product is proposed for review and nothing is logged by itself', async () => {
    await openScanner();
    await typeBarcode(COLA);
    const review = await screen.findByTestId('scan-review');
    expect(within(review).getByText('Coca-Cola Original Taste')).toBeInTheDocument();
    expect(within(review).getByText('Coca-Cola')).toBeInTheDocument();
    // the figures it found
    expect(review).toHaveTextContent(/42/);
    expect(review).toHaveTextContent(/10\.6/);
    // and nothing stored
    expect(await allEntriesIncludingTombstones()).toEqual([]);
  });

  test('the review says what the app could not find out, added sugar first among them', async () => {
    await openScanner();
    await typeBarcode(COLA);
    const gaps = await screen.findByTestId('scan-gaps');
    expect(gaps).toHaveTextContent(/added sugar/i);
    expect(gaps).toHaveTextContent(/vitamins, minerals and trans fat/i);
    expect(gaps).toHaveTextContent(/red or processed meat/i);
    expect(gaps).toHaveTextContent(/allergen/i);
    expect(gaps).not.toHaveTextContent(/allergen-free/i);
  });

  test('it names Open Food Facts, the licence, and both dates', async () => {
    await openScanner();
    await typeBarcode(COLA);
    const review = await screen.findByTestId('scan-review');
    expect(review).toHaveTextContent(/Open Food Facts/);
    expect(review).toHaveTextContent(/Open Database Licen[cs]e|ODbL/i);
    // last edited (from last_modified_t) and fetched
    expect(review).toHaveTextContent(/16 Nov 2026/);
    expect(within(review).getByTestId('scan-dates')).toHaveTextContent(/edited/i);
    expect(within(review).getByTestId('scan-dates')).toHaveTextContent(/looked up|fetched/i);
  });

  test('confirming goes through the usual warning gate, and only then is it stored', async () => {
    await openScanner();
    await typeBarcode(COLA);
    await screen.findByTestId('scan-review');
    await press(/check (this|it) and log/i);

    // a cola is a sugar-sweetened drink, which is a card
    const gate = await screen.findByTestId('warning-gate');
    expect(gate).toHaveTextContent(/sugar-sweetened drink/i);
    expect(await allEntriesIncludingTombstones()).toEqual([]);

    await press(/add anyway/i);
    await waitFor(async () => expect(await allEntriesIncludingTombstones()).toHaveLength(1));
    const entry = (await allEntriesIncludingTombstones())[0]!;
    expect(entry.items[0]!.source).toBe('off');
    expect(entry.items[0]!.foodId).toBe(COLA);
    // the amount defaulted to the serving Open Food Facts lists, 250 ml
    expect(entry.items[0]!.grams).toBe(250);
    expect(entry.nutrients.sugarsG).toBeCloseTo(10.6 * 2.5, 6);
    // THE RULING: nothing imported added sugar, so the entry does not claim to know it.
    expect('addedSugarsG' in entry.nutrients).toBe(false);
    expect(entry.coverage.addedSugarsG).toBe('unknown');
  });

  test('the gate marks a scanned food as coming from Open Food Facts', async () => {
    await openScanner();
    await typeBarcode(COLA);
    await screen.findByTestId('scan-review');
    await press(/check (this|it) and log/i);
    const gate = await screen.findByTestId('warning-gate');
    expect(within(gate).getByTestId('off-sourced')).toBeInTheDocument();
  });

  test('a flagged allergen turns a scanned product into a reported check, never a silent all-clear', async () => {
    await putProfile({ flaggedAllergens: ['peanuts'], weightLog: [] } as never);
    await openScanner(viaFetch(lu_prince));
    await typeBarcode('7622210449283');
    await screen.findByTestId('scan-review');
    await press(/check (this|it) and log/i);
    const gate = await screen.findByTestId('warning-gate');
    const note = within(gate).getByTestId('check-note');
    expect(note).toHaveTextContent(/Open Food Facts/i);
    expect(note).not.toHaveTextContent(/allergen-free/i);
  });

  test('a barcode Open Food Facts does not hold says so and offers to enter it by hand', async () => {
    await openScanner(async () => ({ kind: 'not-found' }));
    await typeBarcode(COLA);
    expect(await screen.findByRole('alert')).toHaveTextContent(/not in open food facts|does not have/i);
    expect(screen.getByRole('button', { name: /enter the nutrition myself/i })).toBeInTheDocument();
  });

  test('a lookup with no connection says so plainly, and never spins for ever', async () => {
    await openScanner(async () => ({ kind: 'offline', reason: 'This device is offline, so Open Food Facts could not be asked.' }));
    await typeBarcode(COLA);
    expect(await screen.findByRole('alert')).toHaveTextContent(/offline/i);
    expect(screen.queryByText(/looking it up/i)).not.toBeInTheDocument();
  });

  test('a failed lookup says so and still offers manual entry', async () => {
    await openScanner(async () => ({ kind: 'failed', reason: 'Open Food Facts could not be reached.' }));
    await typeBarcode(COLA);
    expect(await screen.findByRole('alert')).toHaveTextContent(/could not be reached/i);
    expect(screen.getByRole('button', { name: /enter the nutrition myself/i })).toBeInTheDocument();
  });

  test('cancelling the scan logs nothing and leaves the log screen as it was', async () => {
    await openScanner();
    await typeBarcode(COLA);
    await screen.findByTestId('scan-review');
    await press(/^cancel$/i);
    expect(screen.queryByTestId('scan-review')).not.toBeInTheDocument();
    expect(await allEntriesIncludingTombstones()).toEqual([]);
    // The product stays in the local cache, which is not the same thing as being logged: a cache spares Open Food
    // Facts a second request, while the diary gained nothing.
    expect(await allOffProducts()).toHaveLength(1);
  });

  test('the amount can be changed, and the entry uses it', async () => {
    await openScanner();
    await typeBarcode(COLA);
    await screen.findByTestId('scan-review');
    fireEvent.change(screen.getByLabelText(/how much/i), { target: { value: '500' } });
    await press(/check (this|it) and log/i);
    await screen.findByTestId('warning-gate');
    await press(/add anyway/i);
    await waitFor(async () => expect(await allEntriesIncludingTombstones()).toHaveLength(1));
    expect((await allEntriesIncludingTombstones())[0]!.items[0]!.grams).toBe(500);
  });

  test('an amount that is not a number is refused rather than logged as zero', async () => {
    await openScanner();
    await typeBarcode(COLA);
    await screen.findByTestId('scan-review');
    fireEvent.change(screen.getByLabelText(/how much/i), { target: { value: '0' } });
    await press(/check (this|it) and log/i);
    expect(await screen.findByRole('alert')).toHaveTextContent(/how much/i);
    expect(await allEntriesIncludingTombstones()).toEqual([]);
  });
});

describe('several barcodes in one meal', () => {
  const PRINCE = '7622210449283';
  const both: ScanDeps['find'] = (barcode, opts) => viaFetch(barcode === COLA ? coca_cola : lu_prince)(barcode, opts);
  const review = async (grams: string) => {
    await screen.findByTestId('scan-review');
    fireEvent.change(screen.getByLabelText(/how much/i), { target: { value: grams } });
  };

  test('are added one after another and logged together as one entry', async () => {
    await openScanner(both);
    await typeBarcode(COLA);
    await review('200');
    await press(/add and scan another/i);
    // Nothing is in the diary yet, the scanner is ready for the next one, and what was added can be seen.
    expect(await allEntriesIncludingTombstones()).toEqual([]);
    expect(screen.getByTestId('scan-added')).toHaveTextContent(/Coca-Cola.*200 g/);
    expect(screen.getByLabelText(/barcode digits/i)).toHaveValue('');
    await typeBarcode(PRINCE);
    await review('50');
    await press(/log it with the rest/i);
    await waitFor(async () => {
      const gate = screen.queryByRole('button', { name: /add anyway/i });
      if (gate) await act(async () => { fireEvent.click(gate); });
      expect(await allEntriesIncludingTombstones()).toHaveLength(1);
    });
    const [e] = await allEntriesIncludingTombstones();
    expect(e!.items.map((i) => [i.source, i.foodId, i.grams])).toEqual([['off', COLA, 200], ['off', PRINCE, 50]]);
  });

  test('one that turns out wrong can be left out without losing the others', async () => {
    await openScanner(both);
    await typeBarcode(COLA);
    await review('200');
    await press(/add and scan another/i);
    await typeBarcode(PRINCE);
    await screen.findByTestId('scan-review');
    await press(/not this one/i);
    expect(screen.getByTestId('scan-added')).toHaveTextContent(/Coca-Cola/);
    await press(/done scanning/i);
    expect(screen.queryByTestId('scan-panel')).not.toBeInTheDocument();
    expect(screen.getByLabelText(/grams of|how much/i)).toBeInTheDocument();
    expect(await allEntriesIncludingTombstones()).toEqual([]);
  });

  test('an amount that is no number is refused, and nothing is added', async () => {
    await openScanner(both);
    await typeBarcode(COLA);
    await review('');
    await press(/add and scan another/i);
    expect(screen.getByRole('alert')).toHaveTextContent(/in grams/i);
    expect(screen.queryByTestId('scan-added')).not.toBeInTheDocument();
  });
});

describe('the camera', () => {
  const video = { stop: vi.fn() };
  const stream = { getTracks: () => [video], getVideoTracks: () => [] } as unknown as MediaStream;
  const camera = (over: Partial<ScanDeps>): ScanDeps => ({
    find: found, availability: () => ({ kind: 'available' }), openCamera: async () => ({ ok: true, stream }),
    getDetector: () => ({ detect: async () => [] }), stopCamera: vi.fn(), ...over,
  });
  const open = async (d: ScanDeps) => { render(<Log deps={deps} scan={d} />); await press(/scan a barcode/i); };

  test('starts by itself and reads a barcode into the review, with nothing logged', async () => {
    const d = camera({ getDetector: () => ({ detect: async () => [{ rawValue: COLA }] }) });
    await open(d);
    expect(await screen.findByTestId('scan-review', undefined, { timeout: 4000 })).toHaveTextContent('Coca-Cola');
    expect(d.stopCamera).toHaveBeenCalledWith(stream);
    expect(await allEntriesIncludingTombstones()).toEqual([]);
  });

  test('starts again for the next packet, and does not read the one still in front of it', async () => {
    const openCamera = vi.fn(async () => ({ ok: true as const, stream }));
    const find = vi.fn(found);
    await open(camera({ find, openCamera, getDetector: () => ({ detect: async () => [{ rawValue: COLA }] }) }));
    await screen.findByTestId('scan-review', undefined, { timeout: 4000 });
    await press(/add and scan another/i);
    expect(openCamera).toHaveBeenCalledTimes(2);
    await act(async () => { await new Promise((r) => setTimeout(r, 1200)); });
    expect(screen.queryByTestId('scan-review')).not.toBeInTheDocument();
    expect(find).toHaveBeenCalledTimes(1);
  });

  test('a reader that keeps failing says so instead of looking blind', async () => {
    await open(camera({ getDetector: () => ({ detect: async () => { throw new Error('service unavailable'); } }) }));
    expect(await screen.findByText(/reader is not working on this phone \(service unavailable\)/i, undefined, { timeout: 4000 })).toBeInTheDocument();
  });

  test('a camera that opens after the panel was closed is switched off', async () => {
    let give: (r: { ok: true; stream: MediaStream }) => void = () => undefined;
    const d = camera({ openCamera: () => new Promise((r) => { give = r; }) });
    await open(d);
    await press(/^cancel$/i);
    await act(async () => { give({ ok: true, stream }); });
    expect(d.stopCamera).toHaveBeenLastCalledWith(stream);
  });

  test('a refused camera says what to do and can be tried again', async () => {
    const openCamera = vi.fn(async () => ({ ok: false as const, reason: 'The camera is not allowed for this app.' }));
    await open(camera({ openCamera }));
    expect(await screen.findByText(/not allowed for this app/i)).toBeInTheDocument();
    await press(/try the camera again/i);
    expect(openCamera).toHaveBeenCalledTimes(2);
  });

  test('a photo works when the live camera does not', async () => {
    await open(camera({ openCamera: async () => ({ ok: false, reason: 'busy' }), readPhoto: async () => COLA }));
    const input = screen.getByLabelText(/take a photo of it instead/i);
    await act(async () => { fireEvent.change(input, { target: { files: [new File(['x'], 'p.jpg', { type: 'image/jpeg' })] } }); });
    expect(await screen.findByTestId('scan-review')).toHaveTextContent('Coca-Cola');
  });
});

describe('figures Open Food Facts does not have', () => {
  const open = async (fill: NonNullable<ScanDeps['fill']>) => {
    render(<Log deps={deps} scan={{ ...scanDeps(found), fill }} />);
    await press(/scan a barcode/i);
    await typeBarcode(COLA);
    return screen.findByTestId('scan-review');
  };

  test('they are shown apart, marked as an estimate, and reach the diary', async () => {
    const review = await open(async (p) => ({ ...p, estimated: { caffeineMg: 10, addedSugarsG: 10.6 } }));
    const part = await within(review).findByTestId('scan-estimated');
    expect(part).toHaveTextContent(/AI estimate/);
    expect(part).toHaveTextContent(/added sugar/i);
    expect(within(review).getByTestId('scan-gaps')).not.toHaveTextContent(/Vitamins, minerals and trans fat are not read/);
    await press(/check (this|it) and log/i);
    const add = screen.queryByRole('button', { name: /^(add|log) (it )?anyway|^add/i });
    if (add) await act(async () => { fireEvent.click(add); });
    await waitFor(async () => expect(await allEntriesIncludingTombstones()).toHaveLength(1));
    const [e] = await allEntriesIncludingTombstones();
    expect(e!.nutrients.caffeineMg).toBeGreaterThan(0);
    expect(e!.items[0]).toMatchObject({ source: 'off', estimated: true });
  });

  test('a press while they are on their way waits for them, and a second one goes on without', async () => {
    let answer: (p: Parameters<NonNullable<ScanDeps['fill']>>[0] | undefined) => void = () => undefined;
    await open(() => new Promise((r) => { answer = r; }));
    await press(/check (this|it) and log/i);
    expect(screen.getByTestId('scan-review')).toHaveTextContent(/nearly there/i);
    await press(/go on without them/i);
    await waitFor(() => expect(screen.queryByTestId('scan-review')).not.toBeInTheDocument());
    await act(async () => { answer(undefined); });
  });

  test('when nothing comes back it says so, goes on by itself, and the gaps stay listed', async () => {
    const review = await open(async (_p, onFailure) => { onFailure?.('timeout'); return undefined; });
    expect(await within(review).findByText(/were not filled in.*took too long/i)).toBeInTheDocument();
    expect(within(review).getByTestId('scan-gaps')).toHaveTextContent(/Vitamins, minerals/);
  });
});
