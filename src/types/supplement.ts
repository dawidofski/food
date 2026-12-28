import type { NutrientKey } from './nutrients';

/** What a supplement label can list but the food data has no figures for. Food's share of these is always unknown. */
export type SupplementOnlyKey = 'iodineUg' | 'biotinUg' | 'pantothenicMg' | 'manganeseMg' | 'chromiumUg' | 'molybdenumUg' | 'creatineG';
export const SUPPLEMENT_ONLY_KEYS: readonly SupplementOnlyKey[] = ['iodineUg', 'biotinUg', 'pantothenicMg', 'manganeseMg', 'chromiumUg', 'molybdenumUg', 'creatineG'];

export type IntakeKey = NutrientKey | SupplementOnlyKey;
export type Amounts = Partial<Record<IntakeKey, number>>;

/** Something the person takes. `amounts` are for ONE unit (one capsule, one scoop), as the label states them. */
export type Supplement = {
  id: string;
  name: string;
  brand?: string;
  barcode?: string;
  /** "capsule", "tablet", "scoop"… in the singular. */
  unit: string;
  amounts: Amounts;
  /** How many units at a time. */
  usual: number;
  /** Taken once every so many days. Absent means every day, unless `weekdays` says otherwise. */
  everyDays?: number;
  /** Taken on these days of every week, 1 for Monday to 7 for Sunday. Never together with `everyDays`. */
  weekdays?: number[];
  /** False once the person has stopped taking it. */
  active: boolean;
  addedAt: string;
};

/**
 * What was taken of one supplement on one local day. The amounts are copied from the supplement at that moment, so
 * correcting or deleting it later leaves past days as they were.
 */
export type SupplementDose = {
  /** `2026-12-23|<supplement id>`, so a day's doses are next to each other. */
  id: string;
  date: string;
  supplementId: string;
  name: string;
  unit: string;
  units: number;
  /** For one unit. */
  amounts: Amounts;
  /** ISO datetime it was ticked off, which need not be when it was taken. Absent in older ones. */
  loggedAt?: string;
  /** How many days it was meant to last, when that was more than one. Two set days a week make it 3.5. */
  everyDays?: number;
};
