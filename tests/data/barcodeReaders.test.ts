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

  test('one that throws is dropped at once and the backup reads the same picture', async () => {
    const native = { detect: vi.fn(async () => { throw new Error('Barcode detection service unavailable.'); }) };
    const backup = vi.fn(async () => hit);
    const both = combineReaders(native, backup);
    expect(await both.detect(frame)).toBe(hit);
    await both.detect(frame);
    expect(native.detect).toHaveBeenCalledTimes(1);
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
