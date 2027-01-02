import type { ClassificationFlags, Coverage, NutrientKey, NutrientSet } from './nutrients';
import type { ParsedItem } from '@/domain/parseEntry';

/**
 * Which provider a food came from.
 *  - 'dataset': the bundled USDA FNDDS survey foods.
 *  - 'custom': a food the person entered themselves, shown as self-reported.
 *  - 'batch': a portion of something they cooked.
 *  - 'off': a product scanned from its barcode and read from Open Food Facts. CROWDSOURCED: anyone may edit it,
 *    no laboratory measured it, and it carries its own badge saying so wherever it appears.
 *  - 'ai': a food DeepSeek worked out because the app did not know it. An estimate, badged as one. Kept with the person's
 *    own foods, so it is found the next time.
 */
export type FoodSource = 'dataset' | 'custom' | 'batch' | 'off' | 'ai';

export type FoodRef = {
  source: FoodSource;
  foodId: string;
  grams: number;
  portionLabel?: string;
  /** Snapshotted at commit: this item's own flags, so a mixed dish is not judged by its worst item. */
  classification: ClassificationFlags;
  /** Snapshotted at commit: this item's own FPED cup-equivalents, already scaled by its grams. Absent = unknown. */
  fped?: { vegCupEq: number; fruitCupEq: number; wholeGrainOzEq: number };
  /** Snapshotted at commit for batch portions whose ingredients included a custom food. */
  selfReported?: boolean;
  /** Snapshotted at commit for batch portions with a product in them that was read from Open Food Facts. */
  scanned?: boolean;
  /** Some of the figures are DeepSeek's: a scanned product it filled the gaps of, or a batch portion with such a food or one it estimated. */
  estimated?: boolean;
};

export type Resolution = {
  refs: FoodRef[];
  /** Absent key = unknown, never zero. Read `coverage` to tell "unknown" from "partly known". */
  nutrients: NutrientSet;
  coverage: Coverage;
  classification: ClassificationFlags;
  /** Items that could not be resolved safely: unmatched food, no matching portion, or a bad quantity. */
  needsHelp: ParsedItem[];
  /**
   * 1 - mean(search score of accepted hits); 0 when nothing resolved. Because the search layer
   * gates on token completeness, every accepted hit scores ~0.03, so this sits near 1.0 for ANY
   * resolved entry. It is NOT a quality signal. Callers deciding whether to invoke an AI fallback
   * must trigger on `needsHelp.length > 0`, never on a low confidence.
   */
  confidence: number;
};

export type Level = 'INFO' | 'MODERATE' | 'HIGH' | 'CRITICAL';

/** The slots of the day a diary entry can belong to. */
export type MealSlot = 'breakfast' | 'lunch' | 'dinner' | 'snack';

/** In the order the day is drawn: breakfast, lunch, dinner, snack. */
export const MEAL_SLOTS: readonly MealSlot[] = ['breakfast', 'lunch', 'dinner', 'snack'];

/** What an entry can be marked as. The words are also what other apps read, so they do not change. */
export const ENTRY_TAGS = ['snack', 'sweet', 'delivery', 'eating out', 'home cooked'] as const;
export type EntryTag = (typeof ENTRY_TAGS)[number];

export type DiaryEntry = {
  id: string;
  /**
   * ISO datetime the entry is filed under: `eatenAt` when there is one, otherwise a stand-in on the right day
   * (`timeUnknown`) or, for an entry from before `eatenAt` existed, the moment it was logged.
   */
  at: string;
  /** ISO datetime the entry was first saved. A correction keeps it. Absent in older entries: see `loggedAtOf`. */
  loggedAt?: string;
  /** ISO datetime it was eaten: the moment of logging, unless the person gave another. Absent means nobody said. */
  eatenAt?: string;
  /** Absent in entries from before tags existed; empty means none applies. */
  tags?: EntryTag[];
  /** Those of `tags` that are only the app's guess. */
  tagsGuessed?: EntryTag[];
  /** Snapshotted at commit: millilitres of everything drunk in it. Absent means no drink that the app knows as one. */
  waterMl?: number;
  /** Snapshotted at commit: grams of alcohol. Absent means none, or not known; `classification.alcohol` tells which. */
  alcoholG?: number;
  /**
   * The slot of the day the person put this food in. Absent means they never chose one: that is not the same as any
   * slot, and it is never filled in from `at`, because guessing would rewrite history they did not write.
   */
  meal?: MealSlot;
  /**
   * True when `at` holds the right day but a made-up time: the entry was added afterwards, to an earlier day. A screen
   * shows no clock time for it.
   */
  timeUnknown?: true;
  /** Exactly what the user typed, kept verbatim so a mis-parse stays traceable. */
  rawText: string;
  resolution: 'local' | 'ai' | 'manual' | 'batch';
  items: FoodRef[];
  /** Snapshotted at commit time. Never recomputed from food ids, so a dataset rebuild cannot rewrite history. */
  nutrients: NutrientSet;
  coverage: Coverage;
  /** Snapshotted at commit: the merged worst-case flags across the entry's items (mergeClassification). */
  classification: ClassificationFlags;
  /**
   * Snapshotted at commit: FPED cup-equivalents summed across items, scaled by gram weight. Absent
   * when no item had FPED data, which means unknown, never zero.
   */
  fped?: { vegCupEq: number; fruitCupEq: number; wholeGrainOzEq: number };
  /**
   * Which figures the person typed by hand, so the entry can say which numbers are theirs. An array rather than a
   * boolean for that reason. Absent = none corrected. A key leaves the list when the person clears that figure.
   */
  correctedKeys?: NutrientKey[];
  warningsShown: { ruleId: string; level: Level }[];
  /** 'cancelled' entries are kept for the learning history but were never eaten: never counted in totals. */
  userAction: 'added' | 'addedAfterAlternatives' | 'cancelled';
  /** 'deleted' is a tombstone; 'superseded' means a revision replaced it. Neither is ever hard-removed. */
  state: 'active' | 'deleted' | 'superseded';
  supersededBy?: string;
  revisionOf?: string;
};

export type CustomFood = {
  id: string;
  name: string;
  /** An absent key means unknown, never zero. */
  nutrientsPer100g: NutrientSet;
  classification: ClassificationFlags;
  allergens: string[];
  referencePortion: { label: string; grams: number };
  synonyms: string[];
  /** Its figures are DeepSeek's estimate. Gone once the person changes one of them. */
  estimated?: true;
};

/** A product put into a batch by its barcode, at a weight the person gave. Taken by its barcode, never by its name. */
export type BatchProduct = { barcode: string; name: string; grams: number };

export type Batch = {
  id: string;
  name: string;
  ingredients: { text: string; refs: FoodRef[]; product?: BatchProduct }[];
  portionCount: number;
  /** Labelling only. Never used to rescale nutrients. */
  totalCookedGrams?: number;
  nutrientsPerPortion: NutrientSet;
  coverage: Coverage;
  classification: ClassificationFlags;
  /** Union of the ingredients' allergen tags, so a logged portion meets the allergen rule. Absent = none recorded. */
  allergens?: string[];
  /** Per portion. Present only when EVERY ingredient had FPED data; absent = unknown, never a partial total. */
  fped?: { vegCupEq: number; fruitCupEq: number; wholeGrainOzEq: number };
  /** True when any ingredient was one of the person's own foods, so part of the figure is their reading of a packet. */
  selfReported?: boolean;
  portionsRemaining: number;
  /** ISO datetime. */
  cookedAt: string;
};
