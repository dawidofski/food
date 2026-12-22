/**
 * The backup barcode reader: ZXing compiled to WebAssembly, for phones whose browser has no barcode reader of its
 * own or has one that fails.
 *
 * Loaded only when it is first needed (it is about 1 MB). The `.wasm` file is served from this app's own address:
 * the library's default is a public CDN, which would tell a third party every time a barcode is scanned and would
 * not work offline. Nothing it reads leaves the phone.
 */
import wasmUrl from 'zxing-wasm/reader/zxing_reader.wasm?url';
import type { DetectedBarcode } from './barcodeScanner';

type Reader = typeof import('zxing-wasm/reader');
let loading: Promise<Reader> | null = null;

function load(): Promise<Reader> {
  loading ??= import('zxing-wasm/reader').then(async (z) => {
    await z.prepareZXingModule({ overrides: { locateFile: () => wasmUrl }, fireImmediately: true });
    return z;
  });
  // A failed download must not be remembered, or one bad moment of signal would switch scanning off for the session.
  loading.catch(() => { loading = null; });
  return loading;
}

/** Reads the retail barcodes in a picture. Throws when the reader itself cannot be loaded or run. */
export async function readWithZxing(image: ImageData | Blob): Promise<DetectedBarcode[]> {
  const z = await load();
  const found = await z.readBarcodes(image, { formats: ['EAN13', 'EAN8', 'UPCA', 'UPCE'], tryHarder: true, maxNumberOfSymbols: 2 });
  return found.filter((r) => r.isValid && r.text !== '').map((r) => ({ rawValue: r.text, format: r.format }));
}
