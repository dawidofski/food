import { ENTRY_TAGS, type DiaryEntry, type EntryTag, type FoodRef, type MealSlot } from '@/types/diary';
import type { ClassificationFlags, NutrientSet } from '@/types/nutrients';

/** What the person tapped: on, off, or nothing for the app's own guess to stand. */
export type TagChoice = Partial<Record<EntryTag, boolean>>;

/** The moment a clock time on a local day is. */
export const momentOn = (dayKey: string, hhmm: string): Date => new Date(`${dayKey}T${hhmm}:00`);

/**
 * When the entry was saved, or undefined when nobody noted it. Before `loggedAt` existed, `at` was that moment, except
 * for an entry added to an earlier day, whose `at` is made up.
 */
export function loggedAtOf(e: Pick<DiaryEntry, 'at' | 'loggedAt' | 'eatenAt' | 'timeUnknown'>): string | undefined {
  return e.loggedAt ?? (e.timeUnknown || e.eatenAt !== undefined ? undefined : e.at);
}

/** The entry with another time eaten. When it was saved is kept, and a made-up time is one no longer. */
export function withEatenAt<T extends Pick<DiaryEntry, 'at' | 'loggedAt' | 'eatenAt' | 'timeUnknown'>>(e: T, at: Date): T {
  const iso = at.toISOString();
  const logged = loggedAtOf(e);
  const next = { ...e, at: iso, eatenAt: iso, ...(logged !== undefined ? { loggedAt: logged } : {}) };
  delete next.timeUnknown;
  return next;
}

const DELIVERY = /\b(delivery|delivered|deliveroo|glovo|uber ?eats|just ?eat|a domicilio)\b/i;
const EATING_OUT = /\b(eating out|ate out|at (a|the) (restaurant|cafe|bar)|en (el|un) (restaurante|bar)|men[uú] del d[ií]a|comida fuera)\b/i;
/** From here on an entry is guessed to be sweet: this many grams of added sugar, and this share of its energy from it. */
const SWEET_G = 5;
const SWEET_SHARE = 0.25;

export type TagFacts = {
  text: string;
  meal?: MealSlot | undefined;
  classification?: ClassificationFlags;
  nutrients?: NutrientSet;
  items?: readonly Pick<FoodRef, 'source'>[];
};

/** The tags the app can tell by itself. This app's own rules of thumb: a guess, which the person can tap away. */
export function guessTags({ text, meal, classification, nutrients, items = [] }: TagFacts): EntryTag[] {
  const added = nutrients?.addedSugarsG ?? 0;
  const kcal = nutrients?.energyKcal ?? 0;
  const is: Record<EntryTag, boolean> = {
    snack: meal === 'snack',
    sweet: classification?.sweetDrink === true || (added >= SWEET_G && kcal > 0 && (added * 4) / kcal >= SWEET_SHARE),
    delivery: DELIVERY.test(text),
    'eating out': EATING_OUT.test(text),
    'home cooked': items.some((i) => i.source === 'batch'),
  };
  return ENTRY_TAGS.filter((t) => is[t]);
}

/** The tags an entry gets, and which of them are only the app's guess. */
export function tagsFor(guessed: readonly EntryTag[], chosen: TagChoice = {}): Pick<DiaryEntry, 'tags' | 'tagsGuessed'> {
  const tags = ENTRY_TAGS.filter((t) => chosen[t] ?? guessed.includes(t));
  const mine = tags.filter((t) => chosen[t] === undefined);
  return { tags, ...(mine.length > 0 ? { tagsGuessed: mine } : {}) };
}

/** The choices that give a copy of an entry, logged as `meal`, the tags the entry has. What was only guessed is guessed afresh. */
export function sameTags(e: Pick<DiaryEntry, 'tags' | 'tagsGuessed' | 'meal'>, meal: MealSlot): TagChoice {
  if (!e.tags) return {};
  const out: TagChoice = {};
  for (const t of ENTRY_TAGS) if (!e.tagsGuessed?.includes(t)) out[t] = e.tags.includes(t);
  // Whether it is a snack goes with the meal, so the answer for another meal says nothing about this one.
  if (meal !== e.meal) delete out.snack;
  return out;
}

/** The entry with one tag put on or taken off by the person. */
export function withTag<T extends Pick<DiaryEntry, 'tags' | 'tagsGuessed'>>(e: T, tag: EntryTag, on: boolean): T {
  const guessed = (e.tagsGuessed ?? []).filter((t) => t !== tag);
  const next = { ...e, tags: ENTRY_TAGS.filter((t) => (t === tag ? on : e.tags?.includes(t))) };
  if (guessed.length > 0) next.tagsGuessed = guessed;
  else delete next.tagsGuessed;
  return next;
}
