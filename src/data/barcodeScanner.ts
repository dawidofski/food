/**
 * The seam between the scan screen and whatever actually reads a barcode.
 *
 * Two readers, because one was not enough. Android Chrome has a `BarcodeDetector` of its own, which is fast, but it
 * depends on a part of Google Play services: where that is missing or broken the detector EXISTS, can be built, and
 * then fails on every single picture. That looked like a camera that sees nothing. So a reader that ships with this
 * app (`zxingReader.ts`) takes over when the browser's is missing, throws, or has looked for a while and found
 * nothing.
 *
 * `scannerAvailability` reports exactly WHY scanning is unavailable, because a button that silently does nothing is
 * worse than no button:
 *  - 'no-api'      — no reader of either kind can run here. Type the digits.
 *  - 'insecure'    — the page is not on a secure origin, so no camera is offered at all. Type the digits.
 *  - 'no-camera'   — there is no camera API here.
 * The camera being REFUSED is not an availability question: it happens when the stream is asked for, and the
 * screen reports it then.
 */
import { isApp } from '@/state/native';
import { BARCODE_FORMATS } from '@/domain/barcode';
import { readWithZxing } from './zxingReader';

/** What `BarcodeDetector` gives back. Typed here because TypeScript's DOM library does not carry it yet. */
export type DetectedBarcode = { rawValue: string; format?: string };

export type BarcodeDetectorLike = {
  detect(source: CanvasImageSource): Promise<DetectedBarcode[]>;
};

type DetectorConstructor = new (opts: { formats: readonly string[] }) => BarcodeDetectorLike;

export type ScannerAvailability =
  | { kind: 'available' }
  | { kind: 'no-api'; reason: string }
  | { kind: 'insecure'; reason: string }
  | { kind: 'no-camera'; reason: string };

function detectorConstructor(): DetectorConstructor | undefined {
  const g = globalThis as unknown as { BarcodeDetector?: DetectorConstructor };
  return typeof g.BarcodeDetector === 'function' ? g.BarcodeDetector : undefined;
}

function hasCamera(): boolean {
  return typeof navigator !== 'undefined' && typeof navigator.mediaDevices?.getUserMedia === 'function';
}

/** A secure context is required for the camera. `isSecureContext` is the browser's own answer; do not infer it from the URL. */
function secure(): boolean {
  return typeof globalThis.isSecureContext === 'boolean' ? globalThis.isSecureContext : true;
}

export function scannerAvailability(): ScannerAvailability {
  if (!secure()) {
    return {
      kind: 'insecure',
      reason: 'This page is not on a secure (https) address, so the browser will not give it the camera. Type the barcode digits instead.',
    };
  }
  if (!hasCamera()) {
    return { kind: 'no-camera', reason: 'This browser offers no camera to this app. Type the barcode digits instead.' };
  }
  if (!detectorConstructor() && typeof WebAssembly === 'undefined') {
    return {
      kind: 'no-api',
      reason: 'This browser cannot read barcodes. Type the barcode digits instead — they are printed under the bars.',
    };
  }
  return { kind: 'available' };
}

/** After this many looks with nothing found, the app's own reader looks as well. At four a second, two seconds. */
const NATIVE_ONLY_LOOKS = 8;
/** This many failures in a row and the phone's own reader is not asked again. One can be a picture caught mid-change. */
const NATIVE_FAILURES = 3;
/** The longest side of the picture handed to the backup reader. Enough for a barcode, small enough to stay quick. */
const MAX_SIDE = 1280;

/** The picture as pixels, no larger than it needs to be. Null while the camera has not sent a picture yet. */
function pixels(source: CanvasImageSource): ImageData | null {
  const v = source as HTMLVideoElement & HTMLCanvasElement;
  const w = v.videoWidth || v.width;
  const h = v.videoHeight || v.height;
  if (!w || !h) return null;
  const scale = Math.min(1, MAX_SIDE / Math.max(w, h));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(w * scale);
  canvas.height = Math.round(h * scale);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
  return ctx.getImageData(0, 0, canvas.width, canvas.height);
}

/**
 * One reader made of the two. The browser's goes first; once it keeps failing it is not asked again, and when it has
 * found nothing for a while the app's own reader looks at every other picture too. Rejects only when neither can
 * read, so the screen can say so.
 */
export function combineReaders(
  native: BarcodeDetectorLike | undefined,
  backup: (source: CanvasImageSource) => Promise<DetectedBarcode[]>,
): BarcodeDetectorLike {
  let own = native;
  let looks = 0;
  let failed = 0;
  return {
    async detect(source) {
      // The camera has no picture yet. Asking the phone's reader now fails, and would count against it.
      if (((source as HTMLVideoElement).readyState ?? 4) < 2) return [];
      looks += 1;
      if (own && (looks <= NATIVE_ONLY_LOOKS || looks % 2 === 0)) {
        try {
          const hits = await own.detect(source);
          failed = 0;
          return hits;
        } catch {
          failed += 1;
          if (failed >= NATIVE_FAILURES) own = undefined;
        }
      }
      return backup(source);
    },
  };
}

/** The reader for the formats on supermarket packaging, or undefined where neither kind can run. */
export function getDetector(): BarcodeDetectorLike | undefined {
  const Ctor = detectorConstructor();
  let native: BarcodeDetectorLike | undefined;
  try {
    native = Ctor ? new Ctor({ formats: [...BARCODE_FORMATS] }) : undefined;
  } catch {
    native = undefined; // built, but not for these formats
  }
  if (typeof WebAssembly === 'undefined') return native;
  return combineReaders(native, async (source) => {
    const image = pixels(source);
    return image ? readWithZxing(image) : [];
  });
}

/** Reads a barcode out of a photo the phone's own camera app took. Undefined when there is none in it. */
export async function readPhoto(photo: Blob): Promise<string | undefined> {
  return (await readWithZxing(photo))[0]?.rawValue;
}

export type CameraResult = { ok: true; stream: MediaStream } | { ok: false; reason: string };

/** Camera abilities Chrome reports that TypeScript's DOM library does not list. */
type CameraAbilities = MediaTrackCapabilities & { torch?: boolean; focusMode?: string[] };

const track = (stream: MediaStream): MediaStreamTrack | undefined => stream.getVideoTracks()[0];

function abilities(stream: MediaStream): CameraAbilities {
  try {
    return (track(stream)?.getCapabilities?.() ?? {}) as CameraAbilities;
  } catch {
    return {};
  }
}

/** Whether this camera has a light that can be switched on. */
export function hasTorch(stream: MediaStream): boolean {
  return abilities(stream).torch === true;
}

/** Switches the light. False when the phone refused, so the button never claims a light that is off. */
export async function setTorch(stream: MediaStream, on: boolean): Promise<boolean> {
  try {
    await track(stream)?.applyConstraints({ advanced: [{ torch: on } as MediaTrackConstraintSet] });
    return true;
  } catch {
    return false;
  }
}

/** The cameras that are not the selfie one, in the phone's order. Names are only known once the camera is allowed. */
export async function otherCameras(): Promise<string[]> {
  try {
    const all = await navigator.mediaDevices.enumerateDevices();
    return all.filter((d) => d.kind === 'videoinput' && d.deviceId !== '' && !/front|user|frontal/i.test(d.label)).map((d) => d.deviceId);
  } catch {
    return [];
  }
}

const errorName = (e: unknown): string =>
  typeof e === 'object' && e !== null && 'name' in e ? String((e as { name: unknown }).name) : '';

/**
 * The rear camera, or a sentence saying why not. A refusal is a normal answer here, not an error: the person may
 * simply not want the camera on, and the screen then offers the digits instead.
 *
 * It asks for a sharp picture and for focus that keeps adjusting. Without the first, Chrome hands over 640 by 480,
 * in which the bars of a small packet run together. If the phone cannot do what was asked, any camera will do.
 */
export async function openCamera(deviceId?: string): Promise<CameraResult> {
  if (!hasCamera()) return { ok: false, reason: 'This browser offers no camera to this app.' };
  const which: MediaTrackConstraints = deviceId ? { deviceId: { exact: deviceId } } : { facingMode: { ideal: 'environment' } };
  const asked: MediaStreamConstraints[] = [
    { video: { ...which, width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false },
    { video: which, audio: false },
    { video: true, audio: false },
  ];
  let name = '';
  for (const constraints of asked) {
    try {
      const stream = await navigator.mediaDevices.getUserMedia(constraints);
      if (abilities(stream).focusMode?.includes('continuous')) {
        await track(stream)
          ?.applyConstraints({ advanced: [{ focusMode: 'continuous' } as MediaTrackConstraintSet] })
          .catch(() => undefined);
      }
      return { ok: true, stream };
    } catch (e) {
      name = errorName(e);
      if (name === 'NotAllowedError' || name === 'SecurityError' || name === 'NotFoundError') break;
    }
  }
  if (name === 'NotAllowedError' || name === 'SecurityError') {
    return {
      ok: false,
      reason:
        (isApp()
          ? 'The camera is not allowed for this app. Allow it in the phone’s Settings under Apps, Food Diary, Permissions.'
          : 'The camera is not allowed for this app. Allow it in Chrome under Settings, Site settings, Camera, and check ' +
            'that the phone allows Chrome the camera.') + ' Then press “Try the camera again”.',
    };
  }
  if (name === 'NotFoundError') return { ok: false, reason: 'No camera was found on this device.' };
  if (name === 'NotReadableError' || name === 'AbortError') {
    return { ok: false, reason: 'The camera is busy. Close any other app that is using it, then press “Try the camera again”.' };
  }
  return { ok: false, reason: `The camera could not be started${name ? ` (${name})` : ''}.` };
}

/**
 * Stops every track on a stream. A camera left running on a phone keeps the lens light on and drains the battery,
 * so this is called on success, on cancel and on unmount — all three, every time, without exception.
 */
export function stopCamera(stream: MediaStream | null | undefined): void {
  if (!stream) return;
  for (const track of stream.getTracks()) {
    try {
      track.stop();
    } catch {
      /* a track already ended */
    }
  }
}
