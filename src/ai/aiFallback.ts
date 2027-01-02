import type { AiFailure, InterpretOptions } from '@/ai/deepseek';
import type { AiEstimate, AiIngredient } from '@/ai/schemas';
import type { OffProduct } from '@/types/food';
import type { NutrientSet } from '@/types/nutrients';

/** What the app needs from the AI path, injectable so tests never touch the network or localStorage. */
export type AiDeps = {
  isEnabled: () => boolean;
  getKey: () => string | null;
  isOnline: () => boolean;
  /** Optional: works out foods the database does not have. Absent means the app never offers it. */
  estimate?: (eaten: string, opts: InterpretOptions) => Promise<AiEstimate[]>;
  /** Optional: estimates the figures a scanned product lacks. Absent means they stay unknown. */
  estimateMissing?: (product: OffProduct, opts: InterpretOptions) => Promise<NutrientSet[]>;
  /** Optional: reads a written recipe into ingredient lines. Absent means the app simply never offers it. */
  readIngredientList?: (text: string, opts: InterpretOptions) => Promise<AiIngredient[]>;
};

/** More unknown foods than this in one entry are left to the person. */
const MAX_AT_ONCE = 10;

/**
 * An estimate for each phrase, asked side by side so three unknown foods take no longer than one. A phrase nothing came
 * back for has an empty list. Null when it is switched off, which is not a failure.
 */
export async function estimatePhrases(
  phrases: string[],
  ai: AiDeps | undefined,
  onFailure?: (f: AiFailure) => void,
): Promise<AiEstimate[][] | null> {
  if (!ai?.isEnabled() || ai.estimate === undefined) return null;
  const key = ai.getKey();
  if (!key) return null;
  if (!ai.isOnline()) { onFailure?.('offline'); return null; }
  const ask = ai.estimate;
  return Promise.all(phrases.map((p, i) =>
    (i < MAX_AT_ONCE && /\p{L}{2,}/u.test(p) ? ask(p, { apiKey: key, ...(onFailure ? { onFailure } : {}) }).catch(() => []) : [])));
}

/**
 * A recipe, typed or pasted, read into the lines the batch builder already understands.
 *
 * It invents nothing: the prompt forbids adding an ingredient the text does not mention and forbids guessing an
 * amount it does not give, so a line without a quantity is left out rather than estimated. **An amount the
 * person stated is passed through exactly** — 500 g in, 500 g out — because the person cooking knows what went
 * in the pan and the model does not.
 *
 * Returns the lines only. Nothing is saved, nothing is resolved here; the batch builder does what it always did
 * with the text in that box, and the person sees every line before saving.
 */
export async function readIngredients(
  text: string,
  ai: AiDeps | undefined,
  onFailure?: (f: AiFailure) => void,
): Promise<string[] | null> {
  if (!ai?.isEnabled() || !ai.isOnline() || ai.readIngredientList === undefined) return null;
  const key = ai.getKey();
  if (!key) return null;
  const body = text.trim();
  if (body === '') return null;
  const lines = await ai.readIngredientList(body, { apiKey: key, ...(onFailure ? { onFailure } : {}) });
  if (lines.length === 0) return null;
  return lines.map((l) => `${l.quantity} ${l.unit} ${l.description}`);
}
