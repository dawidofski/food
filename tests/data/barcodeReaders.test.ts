import { describe, expect, test, vi } from 'vitest';
import { combineReaders } from '@/data/barcodeScanner';

const frame = {} as CanvasImageSource;
const hit = [{ rawValue: '5449000054227' }];

describe('two barcode readers as one', () => {
  test('the browser’s reader is used while it works', async () => {
    const native = { detect: vi.fn(async () => hit) };
    const backup = vi.fn(async () => []);
    expect(await combineReaders(native, backup).detect(frame)).toBe(hit);
    expect(backup).not.toHaveBeenCalled();
  });

  test('one that keeps throwing is dropped, and the backup reads the same picture each time', async () => {
    const native = { detect: vi.fn(async () => { throw new Error('Barcode detection service unavailable.'); }) };
    const backup = vi.fn(async () => hit);
    const both = combineReaders(native, backup);
    expect(await both.detect(frame)).toBe(hit);
    for (let i = 0; i < 5; i++) expect(await both.detect(frame)).toBe(hit);
    expect(native.detect).toHaveBeenCalledTimes(3);
  });

  test('one bad picture does not lose the phone’s own reader', async () => {
    const native = { detect: vi.fn(async () => hit).mockRejectedValueOnce(new Error('InvalidStateError')) };
    const both = combineReaders(native, async () => []);
    expect(await both.detect(frame)).toEqual([]);
    expect(await both.detect(frame)).toBe(hit);
  });

  test('neither is asked before the camera has a picture', async () => {
    const native = { detect: vi.fn(async () => hit) };
    const backup = vi.fn(async () => hit);
    expect(await combineReaders(native, backup).detect({ readyState: 1 } as unknown as CanvasImageSource)).toEqual([]);
    expect(native.detect).not.toHaveBeenCalled();
    expect(backup).not.toHaveBeenCalled();
  });

  test('one that never finds anything is helped after a while', async () => {
    const native = { detect: vi.fn(async () => []) };
    const backup = vi.fn(async () => hit);
    const both = combineReaders(native, backup);
    for (let i = 0; i < 8; i++) expect(await both.detect(frame)).toEqual([]);
    expect(backup).not.toHaveBeenCalled();
    expect(await both.detect(frame)).toBe(hit);
  });

  test('rejects only when neither can read, so the screen can say so', async () => {
    await expect(combineReaders(undefined, async () => { throw new Error('no wasm'); }).detect(frame)).rejects.toThrow('no wasm');
  });
});
