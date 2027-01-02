import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import {
  getDetector as realGetDetector,
  hasTorch,
  openCamera as realOpenCamera,
  otherCameras,
  readPhoto as realReadPhoto,
  scannerAvailability as realAvailability,
  setTorch,
  stopCamera as realStopCamera,
  type BarcodeDetectorLike,
  type CameraResult,
  type ScannerAvailability,
} from '@/data/barcodeScanner';
import { findScannedProduct, type FindResult } from '@/data/offCache';
import { barcodeProblem, normaliseBarcode } from '@/domain/barcode';
import { isKnownValue } from '@/domain/nutrients';
import { filledIn, missingFigures, offProductToDatasetShape, otherGaps } from '@/domain/openFoodFacts';
import type { NoEstimate } from '@/state/estimate';
import { fillMissing } from '@/state/scannedFigures';
import type { DatasetFood, OffProduct } from '@/types/food';
import { isAiEnabled } from '@/state/aiSettings';
import { NUTRIENT_KEYS, type NutrientKey } from '@/types/nutrients';
import { NUTRIENT_LABEL } from '@/ui/components/CoverageNote';
import EstimateBadge from '@/ui/components/EstimateBadge';
import { fmtAmount } from '@/ui/components/NutrientBar';
import { noEstimateText } from '@/ui/estimateText';
import { fmtDay, fmtGrams } from '@/ui/format';

/**
 * Scanning a barcode and proposing what was found.
 *
 * THE RULE THIS SCREEN IS BUILT AROUND: a scan never adds anything. It produces a PROPOSED food the person reads
 * — its name, its brand, the figures Open Food Facts had, how much they are eating, and a plain list of what the
 * app could not find out — and only a deliberate press sends it on to the ordinary warning gate and confirmation.
 *
 * The camera starts by itself: opening this panel is already the person asking for it. When the live picture does
 * not work there are two other ways in — a photo taken with the phone's own camera app, and the digits printed under
 * the bars. A reader that fails SAYS so: this screen once swallowed every failure and just looked blind.
 *
 * The camera is stopped on success, on cancel and on unmount. All three. A camera left running on a phone is a
 * real bug, not a tidiness point.
 */
export type ScanDeps = {
  find: (barcode: string, opts?: { refetch?: boolean }) => Promise<FindResult>;
  availability: () => ScannerAvailability;
  openCamera: (deviceId?: string) => Promise<CameraResult>;
  getDetector: () => BarcodeDetectorLike | undefined;
  stopCamera: (stream: MediaStream | null | undefined) => void;
  /** The barcode in a photo, or undefined when there is none in it. */
  readPhoto?: (photo: Blob) => Promise<string | undefined>;
  /** Estimates what Open Food Facts does not have. Null when there is nothing to ask. */
  fill?: (product: OffProduct, onFailure?: (why: NoEstimate) => void) => Promise<OffProduct | undefined> | null;
};

export const defaultScanDeps: ScanDeps = {
  find: (barcode, opts) => findScannedProduct(barcode, opts),
  availability: realAvailability,
  openCamera: (deviceId) => realOpenCamera(deviceId),
  getDetector: realGetDetector,
  stopCamera: realStopCamera,
  readPhoto: realReadPhoto,
  fill: (product, onFailure) => fillMissing(product, onFailure),
};

/** The nutrients this app reads from Open Food Facts, in the order the review lists them. */
const SHOWN: NutrientKey[] = ['energyKcal', 'proteinG', 'fatG', 'satFatG', 'carbG', 'sugarsG', 'fibreG', 'sodiumMg'];
/** Of the estimated ones, those shown without opening the rest. */
const MAIN: NutrientKey[] = [...SHOWN, 'addedSugarsG'];

/** Where the words for a typed food do not fit a product. */
const NOT_FILLED: Partial<Record<NoEstimate, string>> = {
  nothing: 'DeepSeek was asked, but gave nothing usable for this product.',
  offline: 'DeepSeek could not be reached. The app tries again later by itself.',
  timeout: 'DeepSeek took too long to answer. The app tries again later by itself.',
};

/**
 * The per-100 figures are shown EXACTLY as Open Food Facts carries them, to two decimals, not rounded to whole
 * numbers the way a daily total is: this screen's whole job is to let the person check the figures against the
 * packet in their hand, and "11 g" for a label that says 10.6 g makes that impossible.
 */
function fmtFigure(n: number): string {
  if (!Number.isFinite(n)) return '?';
  return Number(n.toFixed(2)).toLocaleString('en-US');
}

/** How often the video frame is looked at while the camera is on. 4 times a second is plenty and is cheap. */
const DETECT_INTERVAL_MS = 250;
/** When nothing has been read for this long, say what usually helps. */
const HINT_AFTER_MS = 7000;
/** This many failures in a row is a broken reader, not a blurred picture. */
const FAILURES_BEFORE_SAYING = 4;
/** The packet just added or turned down is often still in the picture: it is not read again until it has been out of it this long. */
const GONE_AFTER_MS = 2000;

const btn = 'min-h-12 rounded-xl border border-slate-500 px-4 text-base';
const primary = 'min-h-12 rounded-xl bg-yolk-400 px-4 text-base text-ink';

type Stage = 'entering' | 'looking' | 'review';

export default function ScanBarcode({
  deps = defaultScanDeps,
  onLog,
  onClose,
  onEnterManually,
  onProduct,
  onAddMore,
  added = [],
  joins = false,
  forBatch = false,
}: {
  deps?: ScanDeps;
  /** Hands the proposed food to the entry flow, which runs the usual rules, gate and confirmation. */
  onLog: (food: DatasetFood, grams: number, text: string) => void;
  onClose: () => void;
  /** "I will type the nutrition myself", for a product Open Food Facts does not have. */
  onEnterManually: () => void;
  /** Takes over once a barcode has been looked up, found or not: nothing is reviewed here then. Used for supplements. */
  onProduct?: (barcode: string, name: string | undefined, why?: string) => void;
  /** Takes the food and leaves the scanner open for the next one: a filled roll is bread, chicken and cheese. */
  onAddMore?: (food: DatasetFood, grams: number) => void;
  /** What is already in the meal or the batch, shown while scanning on. */
  added?: readonly { name: string; grams: number }[];
  /** Other food is waiting, and logging this one logs all of it. */
  joins?: boolean;
  /** The food goes into a batch being cooked, not onto a plate: only the words and the starting weight differ. */
  forBatch?: boolean;
}) {
  const [stage, setStage] = useState<Stage>('entering');
  const [typed, setTyped] = useState('');
  const [error, setError] = useState<string | null>(null);
  /** True when the error leaves manual entry as the sensible next step (not found, offline, unreadable). */
  const [offerManual, setOfferManual] = useState(false);
  const [product, setProduct] = useState<OffProduct | null>(null);
  const [fromCache, setFromCache] = useState(false);
  /** What is missing is being estimated. */
  const [filling, setFilling] = useState(false);
  const [noFill, setNoFill] = useState<NoEstimate | null>(null);
  /** It was confirmed while the estimate was still on its way: it goes on as soon as that is here. */
  const [waiting, setWaiting] = useState<'log' | 'more' | null>(null);
  const [grams, setGrams] = useState('100');
  const [cameraOn, setCameraOn] = useState(false);
  const [cameraNote, setCameraNote] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const [torch, setTorchState] = useState<'none' | 'off' | 'on'>('none');
  const [cameras, setCameras] = useState<string[]>([]);
  const cameraIndex = useRef(0);
  /** The camera switched to by hand, kept for the next packet. Undefined is the phone's own choice. */
  const chosenCamera = useRef<string | undefined>(undefined);
  /** Bumped by every start and stop, so a camera that opens after it was no longer wanted is switched off again. */
  const cameraRun = useRef(0);

  const availability = useRef<ScannerAvailability>(deps.availability());
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const seq = useRef(0);
  const panelRef = useRef<HTMLElement | null>(null);
  /** How many were added since this opened. */
  const [scannedOn, setScannedOn] = useState(0);
  /** Bumped to start the camera for the next packet. */
  const [round, setRound] = useState(0);
  const justSeen = useRef<{ code: string; until: number } | null>(null);

  const stopEverything = useCallback(() => {
    cameraRun.current += 1;
    setStarting(false);
    setTorchState('none');
    if (timerRef.current !== null) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
    deps.stopCamera(streamRef.current);
    streamRef.current = null;
    setCameraOn(false);
  }, [deps]);

  // On unmount, whatever the reason: a closed panel must never leave the lens on.
  useEffect(() => stopEverything, [stopEverything]);

  const lookUp = useCallback(
    async (barcode: string, refetch = false) => {
      const my = ++seq.current;
      setFilling(false);
      setNoFill(null);
      setWaiting(null);
      setError(null);
      setOfferManual(false);
      setStage('looking');
      let result: FindResult;
      try {
        result = await deps.find(barcode, refetch ? { refetch: true } : undefined);
      } catch (e) {
        result = { kind: 'failed', reason: `The lookup failed: ${e instanceof Error ? e.message : String(e)}` };
      }
      if (my !== seq.current) return;
      if (onProduct) {
        stopEverything();
        const name = result.kind === 'found' ? result.product.name : result.kind === 'unusable' ? result.name : undefined;
        onProduct(barcode, name, name === undefined && 'reason' in result ? result.reason : undefined);
        return;
      }
      if (result.kind === 'found') {
        // The camera may have been started again while this was looked up.
        stopEverything();
        setProduct(result.product);
        setFromCache(result.fromCache);
        // How much goes in a pot has nothing to do with one serving, so nothing is filled in for it.
        setGrams(forBatch ? '' : String(result.product.servingGrams ?? 100));
        setStage('review');
        const asked = deps.fill?.(result.product, (why) => { if (my === seq.current) setNoFill(why); });
        if (asked) {
          setFilling(true);
          void asked.catch(() => undefined).then((filled) => {
            if (my !== seq.current) return;
            if (filled) setProduct(filled);
            setFilling(false);
          });
        }
        return;
      }
      setStage('entering');
      setOfferManual(true);
      setError(
        result.kind === 'not-found'
          ? `Barcode ${barcode} is not in Open Food Facts. Nothing has been saved. ${forBatch ? 'Type it as an ingredient, or enter its label under My foods first.' : 'You can add this food yourself instead.'}`
          : result.reason,
      );
    },
    [deps, stopEverything, onProduct, forBatch],
  );

  const onDetected = useCallback(
    (raw: string) => {
      const code = normaliseBarcode(raw);
      if (barcodeProblem(code) !== null) return; // keep looking: a half-read frame is not an error
      stopEverything();
      setTyped(code);
      void lookUp(code);
    },
    [lookUp, stopEverything],
  );

  const startCamera = useCallback(async (deviceId?: string) => {
    stopEverything();
    const run = cameraRun.current;
    setCameraNote(null);
    const detector = deps.getDetector();
    if (!detector) {
      const a = availability.current;
      setCameraNote(a.kind === 'available' ? 'This browser has no barcode reader.' : a.reason);
      return;
    }
    setStarting(true);
    const cam = await deps.openCamera(deviceId);
    if (run !== cameraRun.current) {
      // Closed, or started again, while the phone was still opening the camera: this one must not stay on.
      if (cam.ok) deps.stopCamera(cam.stream);
      return;
    }
    setStarting(false);
    if (!cam.ok) {
      setCameraNote(cam.reason);
      return;
    }
    streamRef.current = cam.stream;
    setCameraOn(true);
    if (typeof cam.stream.getVideoTracks === 'function' && hasTorch(cam.stream)) setTorchState('off');
    void otherCameras().then((ids) => { if (run === cameraRun.current) setCameras(ids); });
    const video = videoRef.current;
    if (video) {
      video.srcObject = cam.stream;
      // Not waited for: some phones never settle this, and the pictures arrive all the same.
      try { void video.play()?.catch?.(() => undefined); } catch { /* the pictures are still read below */ }
    }

    const startedAt = Date.now();
    let busy = false;
    let failures = 0;
    timerRef.current = setInterval(() => {
      const el = videoRef.current;
      if (!el || busy) return;
      const waited = Date.now() - startedAt;
      if (waited > HINT_AFTER_MS && failures < FAILURES_BEFORE_SAYING) {
        setCameraNote(
          el.videoWidth === 0
            ? 'The camera is on but is sending no picture. Take a photo of the barcode instead, or type the digits.'
            : 'Nothing read yet. Hold it about a hand’s length away, flat and in good light, or take a photo of it instead.',
        );
      }
      busy = true;
      detector
        .detect(el)
        .then((hits) => {
          failures = 0;
          const first = hits[0]?.rawValue;
          if (run !== cameraRun.current || first === undefined) return;
          const last = justSeen.current;
          if (last && Date.now() < last.until && normaliseBarcode(first) === last.code) { last.until = Date.now() + GONE_AFTER_MS; return; }
          onDetected(first);
        })
        .catch((e: unknown) => {
          failures += 1;
          if (run !== cameraRun.current || failures < FAILURES_BEFORE_SAYING) return;
          const why = e instanceof Error && e.message ? ` (${e.message})` : '';
          setCameraNote(`The barcode reader is not working on this phone${why}. Type the digits under the bars instead.`);
        })
        .finally(() => { busy = false; });
    }, DETECT_INTERVAL_MS);
  }, [deps, onDetected, stopEverything]);

  // Opening this panel is the request to scan, so the camera does not wait for a second press.
  const startedRound = useRef(-1);
  useEffect(() => {
    if (startedRound.current === round || availability.current.kind !== 'available') return;
    startedRound.current = round;
    void startCamera(chosenCamera.current);
  }, [startCamera, round]);

  const nextCamera = () => {
    cameraIndex.current = (cameraIndex.current + 1) % Math.max(1, cameras.length);
    chosenCamera.current = cameras[cameraIndex.current];
    void startCamera(chosenCamera.current);
  };

  const toggleTorch = async () => {
    const stream = streamRef.current;
    if (!stream) return;
    const on = torch !== 'on';
    if (await setTorch(stream, on)) setTorchState(on ? 'on' : 'off');
    else setCameraNote('The phone would not switch the light.');
  };

  const onPhoto = async (file: File | undefined) => {
    if (!file || !deps.readPhoto) return;
    stopEverything();
    setCameraNote('Reading the photo…');
    try {
      const code = await deps.readPhoto(file);
      if (code !== undefined && barcodeProblem(normaliseBarcode(code)) === null) {
        setCameraNote(null);
        onDetected(code);
      } else {
        setCameraNote('No barcode could be read in that photo. Try again closer and in good light, or type the digits.');
      }
    } catch {
      setCameraNote('The photo could not be read on this phone. Type the digits under the bars instead.');
    }
  };

  const submitTyped = (e: FormEvent) => {
    e.preventDefault();
    const code = normaliseBarcode(typed);
    const problem = barcodeProblem(typed);
    if (problem !== null) {
      setOfferManual(false);
      setError(problem);
      return;
    }
    stopEverything();
    void lookUp(code);
  };

  /** Back to scanning, for the next packet. */
  const scanOn = () => {
    seq.current += 1;
    setFilling(false);
    setWaiting(null);
    if (product) justSeen.current = { code: product.barcode, until: Date.now() + 2 * GONE_AFTER_MS };
    setProduct(null);
    setTyped('');
    setError(null);
    setStage('entering');
    setRound((n) => n + 1);
    panelRef.current?.scrollIntoView?.({ block: 'start' });
  };

  const confirm = (more = false) => {
    if (!product) return;
    const g = Number(grams.replace(',', '.'));
    if (!Number.isFinite(g) || g <= 0 || g > 5000) {
      setError(`Say how much of it ${forBatch ? 'goes in' : 'you are eating'}, in grams: more than 0 and at most 5000.`);
      setWaiting(null);
      return;
    }
    setError(null);
    // The first press waits for the missing figures; a second one goes on without them.
    if (filling && waiting === null) { setWaiting(more ? 'more' : 'log'); return; }
    stopEverything();
    const food = offProductToDatasetShape(product);
    if (more && onAddMore) {
      onAddMore(food, g);
      setScannedOn((n) => n + 1);
      scanOn();
      return;
    }
    onLog(food, g, `${g} g ${product.name}`);
  };

  const confirmRef = useRef(confirm);
  confirmRef.current = confirm;
  useEffect(() => {
    if (!filling && waiting !== null) { setWaiting(null); confirmRef.current(waiting === 'more'); }
  }, [filling, waiting]);

  const cancel = () => {
    stopEverything();
    onClose();
  };

  const avail = availability.current;
  const canScan = avail.kind === 'available';

  return (
    <section
      ref={panelRef}
      data-testid="scan-panel"
      aria-labelledby="scan-heading"
      className="space-y-3 card"
    >
      <h2 id="scan-heading" className="text-lg font-semibold">{scannedOn > 0 && stage !== 'review' ? 'Scan the next one' : 'Scan a barcode'}</h2>
      {added.length > 0 && onAddMore && (
        <div role="status" data-testid="scan-added" className="text-sm">
          <p className="font-medium">{forBatch ? 'In the batch so far' : 'In this meal so far'}</p>
          <ul className="text-slate-700 dark:text-slate-300">
            {added.map((a, i) => <li key={i}>{Number.isFinite(a.grams) ? `${a.name}, ${fmtGrams(a.grams)}` : a.name}</li>)}
          </ul>
        </div>
      )}

      {stage !== 'review' && (
        <>
          {canScan ? (
            <div className="space-y-2">
              {!cameraOn && (
                <button type="button" disabled={starting || stage === 'looking'} onClick={() => void startCamera()} className={`${primary} disabled:opacity-50`}>
                  {starting ? 'Starting the camera…' : cameraNote === null ? 'Start the camera' : 'Try the camera again'}
                </button>
              )}
              <video
                ref={videoRef}
                muted
                playsInline
                data-testid="scan-video"
                className={`w-full rounded-xl bg-slate-200 dark:bg-slate-800 ${cameraOn ? '' : 'hidden'}`}
              />
              {cameraOn && (
                <>
                  <p className="text-sm text-slate-700 dark:text-slate-300">Hold the barcode in the picture. Nothing is saved until you have read what was found.</p>
                  <div className="flex flex-wrap gap-2">
                    {torch !== 'none' && (
                      <button type="button" aria-pressed={torch === 'on'} onClick={() => void toggleTorch()} className={btn}>
                        {torch === 'on' ? 'Light off' : 'Light on'}
                      </button>
                    )}
                    {cameras.length > 1 && (
                      <button type="button" onClick={nextCamera} className={btn}>Try another camera</button>
                    )}
                    <button type="button" onClick={stopEverything} className={btn}>Stop the camera</button>
                  </div>
                </>
              )}
            </div>
          ) : (
            <p data-testid="scan-no-camera" className="text-sm text-slate-900 dark:text-slate-100">
              {avail.reason}
            </p>
          )}
          {cameraNote !== null && <p role="status" className="text-sm text-slate-900 dark:text-slate-100">{cameraNote}</p>}

          {deps.readPhoto && (
            <label className={`${btn} flex cursor-pointer items-center justify-center`}>
              Take a photo of it instead
              <input
                type="file"
                accept="image/*"
                capture="environment"
                className="sr-only"
                onChange={(e) => { void onPhoto(e.target.files?.[0]); e.target.value = ''; }}
              />
            </label>
          )}

          <form onSubmit={submitTyped} className="space-y-2">
            <label htmlFor="barcode-digits" className="block text-sm font-medium">
              Barcode digits (printed under the bars)
            </label>
            <input
              id="barcode-digits"
              type="text"
              inputMode="numeric"
              autoComplete="off"
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              className="min-h-12 w-full rounded-xl border border-slate-500 px-3 text-lg"
            />
            <div className="flex flex-wrap gap-2">
              <button type="submit" disabled={stage === 'looking'} className={`${primary} disabled:opacity-50`}>
                {stage === 'looking' ? 'Looking it up…' : 'Look it up'}
              </button>
              <button type="button" onClick={cancel} className={btn}>{scannedOn > 0 ? 'Done scanning' : 'Cancel'}</button>
            </div>
          </form>

          {error !== null && (
            <p role="alert" className="text-sm text-red-800 dark:text-red-300">{error}</p>
          )}
          {offerManual && (
            <button type="button" onClick={() => { stopEverything(); onEnterManually(); }} className={btn}>
              {forBatch ? 'Type the ingredient' : 'Enter the nutrition myself'}
            </button>
          )}
          <p className="text-xs text-slate-600 dark:text-slate-400">
            A lookup sends the barcode to Open Food Facts and nothing else: no diary, no profile, no totals and
            nothing that identifies you.{deps.fill && !onProduct && isAiEnabled() && ' The name, brand and figures that come back are then sent to DeepSeek, which estimates the missing ones.'}
          </p>
        </>
      )}

      {stage === 'review' && product && (
        <Review
          product={product}
          forBatch={forBatch}
          fromCache={fromCache}
          grams={grams}
          onGrams={setGrams}
          error={error}
          filling={filling}
          noFill={noFill}
          waiting={waiting !== null}
          primaryText={waiting !== null ? 'Go on without them' : forBatch ? 'Add to the batch' : joins ? 'Log it with the rest' : 'Check this and log it'}
          onConfirm={() => confirm(waiting === 'more')}
          {...(onAddMore && waiting === null ? { onMore: () => confirm(true) } : {})}
          cancelText={scannedOn > 0 ? 'Not this one' : 'Cancel'}
          onCancel={scannedOn > 0 ? scanOn : cancel}
          onRefetch={() => void lookUp(product.barcode, true)}
        />
      )}
    </section>
  );
}

function Review({
  product, filling, noFill, waiting, forBatch, fromCache, grams, onGrams, error, primaryText, onConfirm, onMore, cancelText, onCancel, onRefetch,
}: {
  product: OffProduct;
  filling: boolean;
  noFill: NoEstimate | null;
  waiting: boolean;
  forBatch: boolean;
  fromCache: boolean;
  grams: string;
  onGrams: (v: string) => void;
  error: string | null;
  primaryText: string;
  onConfirm: () => void;
  onMore?: () => void;
  cancelText: string;
  onCancel: () => void;
  onRefetch: () => void;
}) {
  const amount = Number(grams.replace(',', '.'));
  const scale = Number.isFinite(amount) && amount > 0 ? amount / 100 : null;
  const unit = product.perMlNotPerGram ? '100 ml' : '100 g';
  const estimated = filledIn(product);
  const guessed = NUTRIENT_KEYS.filter((k) => estimated[k] !== undefined);
  const main = guessed.filter((k) => MAIN.includes(k));
  const rest = guessed.filter((k) => !MAIN.includes(k));
  const unknown = missingFigures(product).filter((k) => estimated[k] === undefined).map((k) => NUTRIENT_LABEL[k].name);
  const gaps = guessed.length === 0 ? product.gaps : [
    ...(unknown.length > 0 ? [`There is still no figure for ${unknown.join(', ')}, so ${unknown.length === 1 ? 'it counts' : 'they count'} as unknown rather than as zero.`] : []),
    ...otherGaps(product),
  ];
  const figure = (k: NutrientKey, v: number) => {
    const { name, unit: u } = NUTRIENT_LABEL[k];
    return (
      <div key={k} className="flex justify-between gap-2">
        <dt className="capitalize">{name}</dt>
        <dd>
          {fmtFigure(v)} {u} per {unit}
          {scale !== null && <span className="text-slate-600 dark:text-slate-400">, {fmtAmount(v * scale)} {u} here</span>}
        </dd>
      </div>
    );
  };
  return (
    <div data-testid="scan-review" className="space-y-3">
      <div>
        <p className="text-lg font-semibold">{product.name}</p>
        {product.brand !== undefined && <p className="text-sm text-slate-700 dark:text-slate-300">{product.brand}</p>}
        <p className="text-sm text-slate-600 dark:text-slate-400">
          Barcode {product.barcode}
          {product.packSize !== undefined && `, pack size ${product.packSize}`}
        </p>
      </div>

      <p className="text-sm">
        {forBatch
          ? 'Check that it is the right product and say how much of it goes in. Weigh it as it comes out of the pack: the figures are for that, dry pasta included.'
          : 'Nothing has been saved yet. Read what was found, say how much you are eating, and the usual checks run before anything goes into the diary.'}
      </p>

      <div>
        <label htmlFor="scan-grams" className="block text-sm font-medium">
          {forBatch ? 'How much goes in, in grams' : 'How much are you eating, in grams'}{product.perMlNotPerGram ? ' (1 ml counted as 1 g)' : ''}?
        </label>
        <input
          id="scan-grams"
          type="text"
          inputMode="decimal"
          value={grams}
          onChange={(e) => onGrams(e.target.value)}
          className="mt-1 min-h-12 w-full rounded-xl border border-slate-500 px-3 text-lg"
        />
        {!forBatch && product.servingGrams !== undefined && (
          <button type="button" onClick={() => onGrams(String(product.servingGrams))} className="mt-1 min-h-11 text-sm underline">
            One serving ({product.servingGrams} g)
          </button>
        )}
      </div>

      {error !== null && <p role="alert" className="text-sm text-red-800 dark:text-red-300">{error}</p>}
      {filling && <p role="status" className="text-sm">{waiting ? 'Nearly there: the missing figures are on their way, then it goes on by itself.' : 'DeepSeek is working out the missing figures…'}</p>}

      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={onConfirm} className={primary}>{primaryText}</button>
        {onMore && <button type="button" onClick={onMore} className={btn}>Add and scan another</button>}
        <button type="button" onClick={onCancel} className={btn}>{cancelText}</button>
      </div>

      <div>
        <h3 className="text-sm font-semibold text-slate-600 dark:text-slate-400">What Open Food Facts has</h3>
        <dl className="mt-1 space-y-1 text-sm">
          {SHOWN.map((k) => {
            const v = product.per100g[k];
            return isKnownValue(v) && estimated[k] === undefined ? figure(k, v) : null;
          })}
        </dl>
      </div>

      {noFill !== null && !filling && <p role="status" className="text-sm">{`The missing figures were not filled in. ${NOT_FILLED[noFill] ?? noEstimateText(noFill)}`}</p>}
      {guessed.length > 0 && (
        <div data-testid="scan-estimated">
          <h3 className="text-sm font-semibold text-slate-600 dark:text-slate-400">What was missing<EstimateBadge /></h3>
          <dl className="mt-1 space-y-1 text-sm">{main.map((k) => figure(k, estimated[k]!))}</dl>
          {rest.length > 0 && (
            <details className="mt-1 text-sm">
              <summary className="min-h-11 cursor-pointer py-3 underline">{`${rest.length} more, vitamins and minerals among them`}</summary>
              <dl className="space-y-1">{rest.map((k) => figure(k, estimated[k]!))}</dl>
            </details>
          )}
        </div>
      )}

      <div data-testid="scan-gaps">
        <h3 className="text-sm font-semibold text-slate-600 dark:text-slate-400">What the app could not find out</h3>
        <ul className="mt-1 list-disc space-y-1 pl-5 text-sm">
          {gaps.map((g) => <li key={g}>{g}</li>)}
        </ul>
      </div>

      <div data-testid="scan-dates" className="rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 p-2 text-sm">
        <p>
          {guessed.length > 0 ? 'The other figures' : 'These figures'} come from <strong>Open Food Facts</strong>, a public database that anyone can edit. They were
          copied off a packet by a member of the public, not measured by a laboratory.
        </p>
        <p className="mt-1">
          {product.lastModified !== undefined
            ? `Last edited there on ${fmtDay(product.lastModified)}.`
            : 'Open Food Facts does not say when it was last edited.'}{' '}
          {fromCache
            ? `Looked up on ${fmtDay(product.fetchedAt)} and kept on this device since, so it has not been asked for again.`
            : `Looked up just now, on ${fmtDay(product.fetchedAt)}.`}
        </p>
        <p className="mt-1">
          Open Food Facts data is used under the{' '}
          <a className="underline" href="https://opendatacommons.org/licenses/odbl/1-0/" target="_blank" rel="noreferrer noopener">
            Open Database License (ODbL) 1.0
          </a>
          .
        </p>
        <button type="button" onClick={onRefetch} className="mt-2 min-h-11 text-sm underline">Ask Open Food Facts again</button>
      </div>

    </div>
  );
}
