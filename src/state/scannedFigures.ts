import type { AiDeps } from '@/ai/aiFallback';
import { datasetLookup } from '@/data/datasetLookup';
import { allBatches, allOffProducts, getBatch, getOffProduct, putOffProduct } from '@/data/db';
import { loadFoods } from '@/data/foodRepository';
import { offLookup, refreshOffFoods } from '@/data/offCache';
import { completeBatch, saveBatch } from '@/domain/batches';
import { refreshCustomFoods, withCustomFoods } from '@/domain/customFoods';
import { combineLookups, type FoodLookup } from '@/domain/foodLookup';
import { missingFigures } from '@/domain/openFoodFacts';
import { realAi } from '@/state/aiSettings';
import type { NoEstimate } from '@/state/estimate';
import type { OffProduct } from '@/types/food';

/**
 * The figures Open Food Facts does not have for a scanned product, estimated by DeepSeek and kept beside the product.
 * What Open Food Facts gives is never replaced. Each product is asked about once; fetching it again asks again.
 */

type Asked = { answer: Promise<OffProduct | undefined>; why?: NoEstimate };
const asking = new Map<string, Asked>();

async function ask(product: OffProduct, ai: AiDeps, key: string, onFailure: (why: NoEstimate) => void): Promise<OffProduct | undefined> {
  let failed = false;
  const found = await ai.estimateMissing!(product, { apiKey: key, onFailure: (f) => { failed = true; onFailure(f === 'bad-response' ? 'nothing' : f); } }).catch(() => []);
  // No answer leaves the product as it was, so it is asked about another time. An answer with nothing usable in it counts as asked.
  if (failed) return undefined;
  const estimated = found[0] ?? {};
  if (Object.keys(estimated).length === 0) onFailure('nothing');
  const filled = { ...product, estimated };
  try {
    // Fetched again or erased in the meantime: then this answer belongs to a product that is no longer there.
    const stored = await getOffProduct(product.barcode);
    if (stored?.fetchedAt === product.fetchedAt) {
      await putOffProduct({ ...stored, estimated });
      await refreshOffFoods();
    }
  } catch {
    // Still good for the entry being made; the next scan asks again.
  }
  return filled;
}

/** Null when there is nothing to ask: nothing is missing, it was asked before, or DeepSeek is switched off. Resolves with undefined when no answer came. */
export function fillMissing(product: OffProduct, onFailure: (why: NoEstimate) => void = () => undefined, ai: AiDeps = realAi): Promise<OffProduct | undefined> | null {
  if (product.estimated !== undefined || missingFigures(product).length === 0) return null;
  const key = ai.isEnabled() && ai.estimateMissing !== undefined ? ai.getKey() : null;
  if (!key) return null;
  const id = `${product.barcode} ${product.fetchedAt}`;
  const running = asking.get(id);
  if (running) return running.answer.then((p) => { if (running.why !== undefined) onFailure(running.why); return p; });
  if (!ai.isOnline()) { onFailure('offline'); return Promise.resolve(undefined); }
  const mine: Asked = { answer: Promise.resolve(undefined) };
  mine.answer = ask(product, ai, key, (why) => { mine.why = why; onFailure(why); }).finally(() => asking.delete(id));
  asking.set(id, mine);
  return mine.answer;
}

const everything: FoodLookup = combineLookups(withCustomFoods(datasetLookup), offLookup);
const loadEverything = async (): Promise<void> => { await loadFoods(); await refreshCustomFoods(); await refreshOffFoods(); };

/** Batches already in the fridge get the figures that were filled in for a product in them. Says how many changed. */
export async function completeBatches(lookup: FoodLookup = everything, load: () => Promise<void> = loadEverything): Promise<number> {
  const withProduct = (await allBatches()).filter((b) => b.ingredients.some((i) => i.refs.some((r) => r.source === 'off' && !r.estimated)));
  if (withProduct.length === 0) return 0;
  await load();
  let changed = 0;
  for (const { id } of withProduct) {
    // Read again: a portion may have been eaten since.
    const b = await getBatch(id);
    const next = b && completeBatch(b, lookup);
    if (!next) continue;
    await saveBatch(next);
    changed += 1;
  }
  return changed;
}

const PAUSE_MS = 10 * 60_000;
let lastRun = -Infinity;

/** Products scanned before the app did this, or while DeepSeek could not be reached. One after another, and it stops when DeepSeek refuses or cannot be reached. Batches are completed after that. */
export async function fillScannedIfDue(ai: AiDeps = realAi, now: number = Date.now()): Promise<void> {
  if (!ai.isEnabled() || !ai.isOnline() || now - lastRun < PAUSE_MS) return;
  lastRun = now;
  await fillScanned(ai);
  await completeBatches().catch(() => 0);
}

async function fillScanned(ai: AiDeps): Promise<void> {
  for (const p of await allOffProducts().catch(() => [])) {
    let why: NoEstimate | undefined;
    await fillMissing(p, (w) => { why = w; }, ai);
    if (why !== undefined && why !== 'nothing') return;
  }
}
