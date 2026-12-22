import { parseQuantity, type Quantity } from '@/domain/quantity';
import type { MealSlot } from '@/types/diary';

export type ParsedItem = { rawFragment: string; quantity: Quantity; foodQuery: string };

const MAX_INPUT = 1000;
const MAX_UNPARSEABLE = 100;

const FILLER = /^(?:(?:i|we)(?:'ve| have)?\s+)?(?:just\s+|also\s+)?(?:ate|eaten|had|drank|drunk|consumed|eat|drink|have)\s+/;
/** The same in Spanish, as it is said aloud: "he comido", "me he tomado", "desayuné". */
const FILLER_ES = /^(?:yo\s+)?(?:me\s+)?(?:(?:he|hemos)\s+(?:comido|bebido|tomado|desayunado|cenado|almorzado|merendado)|com[ií]|beb[ií]|tom[eé]|desayun[eé]|cen[eé]|almorc[eé]|merend[eé])\s+/;
/** An amount that says nothing: "some rice" is rice. */
const VAGUE = /^(?:some|a bit of|a little bit of|a little|unos|unas|un poco de|algo de)\s+/;
// A comma between digits is a decimal comma ("1,5 kg"), not a list separator.
const SPLIT = /\s*(?:(?<!\d),|,(?!\d)|[;+\n\r])\s*/;

// Compound dish names that contain " and " but are ONE food. Splitting on " and " is right by
// default ("eggs and bacon" is two foods), so add dishes here when they would be torn apart.
// Matched case-insensitively as whole words inside a segment. Commas, "+" and newlines always split.
const COMPOUND_FOODS = [
  'mac and cheese', 'macaroni and cheese', 'salt and pepper', 'fish and chips', 'bangers and mash',
  'oil and vinegar', 'peaches and cream', 'biscuits and gravy', 'chicken and rice', 'beans and rice',
  'ham and cheese', 'surf and turf', 'half and half', 'peanut butter and jelly', 'bread and butter',
  'cookies and cream', 'rice and beans',
];
const COMPOUND_RE = new RegExp(String.raw`(?<!\p{L})(?:${COMPOUND_FOODS.join('|')})(?!\p{L})`, 'giu');
const GLUE = '\u0001';

function splitSegment(segment: string): string[] {
  const protectedText = segment.replace(COMPOUND_RE, (m) => m.replace(/ and /gi, `${GLUE}and${GLUE}`));
  // " y " is the Spanish "and", and nothing in the dataset has it as a word of its name.
  return protectedText.split(/\s+(?:and|y)\s+/).map((p) => p.split(GLUE).join(' '));
}

// No judgement here on whether a word names a food: without the dataset a nonsense word cannot be
// told from a brand name or loanword. Task 7 resolves phrases and routes misses to needsHelp.
// This layer only requires that the phrase contains at least one letter or digit.
function plausibleFood(q: string): boolean {
  return /[\p{L}\p{N}]/u.test(q);
}

function stripFiller(s: string): string {
  let out = s;
  for (let i = 0; i < 3; i++) {
    const next = out.replace(/^(?:and|y)\s+/, '').replace(FILLER, '').replace(FILLER_ES, '').replace(VAGUE, '');
    if (next === out) break;
    out = next;
  }
  return out.trim();
}

const MEAL_WORDS: [MealSlot, string][] = [
  ['breakfast', 'breakfast|desayuno|desayunar'],
  ['lunch', 'lunch|la comida|el almuerzo|almuerzo|comer|almorzar'],
  ['dinner', 'dinner|supper|la cena|cena|cenar'],
  ['snack', 'a snack|snack|la merienda|merienda|merendar'],
];

/**
 * "Two eggs for breakfast": the meal is said, not eaten. Returns the slot and the text without it, so a spoken entry
 * goes where the person said and "breakfast" is not looked up as a food. Only an explicit "for ..." or "para ..." at
 * either end counts; "breakfast sausage" is a food and is left alone.
 */
export function mealHint(text: string): { meal?: MealSlot; text: string } {
  for (const [meal, words] of MEAL_WORDS) {
    const end = new RegExp(String.raw`[\s,]+(?:for|as|para|de)\s+(?:my\s+|mi\s+)?(?:${words})\s*[.!]?\s*$`, 'i');
    // "de" only counts before a meal at the very end ("tostadas de desayuno"), never before a food.
    if (end.test(text)) return { meal, text: text.replace(end, '').trim() };
    const start = new RegExp(String.raw`^\s*(?:for|para)\s+(?:my\s+|mi\s+)?(?:${words})[\s,:]+`, 'i');
    if (start.test(text)) return { meal, text: text.replace(start, '').trim() };
  }
  return { text };
}

export function parseEntry(text: string): { items: ParsedItem[]; unparseable: string[] } {
  const items: ParsedItem[] = [];
  const unparseable: string[] = [];
  const t = text.slice(0, MAX_INPUT).toLowerCase().replace(/[ \t]+/g, ' ').trim();

  for (const piece of stripFiller(t).split(SPLIT).flatMap(splitSegment)) {
    const fragment = stripFiller(piece.trim());
    if (!fragment) continue;
    // A number word followed by "and" is part of a name ("half and half"), not a quantity.
    const q = parseQuantity(fragment);
    const parsed = q && /^and(?![\p{L}])/u.test(q.rest) ? null : q;
    const quantity: Quantity = parsed ? parsed.quantity : { count: 1, assumed: true };
    const foodQuery = (parsed ? parsed.rest : fragment).replace(/[.!?]+$/, '').trim();
    if (plausibleFood(foodQuery)) items.push({ rawFragment: fragment, quantity, foodQuery });
    else unparseable.push(fragment.slice(0, MAX_UNPARSEABLE));
  }
  return { items, unparseable };
}
