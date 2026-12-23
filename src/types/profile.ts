export type ActivityLevel = 'sedentary' | 'light' | 'moderate' | 'active' | 'veryActive';

export type Sex = 'male' | 'female' | 'unspecified';

/** Which limit reduced a requested rate: the app's maximum rate, the resting-energy floor, or both. */
export type GoalCap = 'max-rate' | 'floor' | 'both';

/** What the person is aiming for. Absent means no goal has been stated, which is NOT the same as `hold`. */
export type Goal = { kind: 'lose' | 'hold' | 'gain'; rateKgPerWeek?: number };

/** Where each part of the targets comes from. Later tasks and plans read this to say so to the person. */
export type TargetBasis = {
  /** 'custom' when the person set the number themselves; a source is never attached to it. */
  protein: 'efsa-pri' | 'issn-range' | 'custom';
  /**
   * What produced the RESTING rate, and 'custom' when the person set the energy or resting figure themselves. It says
   * nothing about the whole-day figure: it stays 'mifflin' (or 'katch-mcardle', or 'ten-haaf') while `expenditure` is 'reported',
   * because a reported burn replaces the activity factor, not the equation underneath it. The two must therefore be
   * read together — `energySource.ts` depends on exactly that pairing to write one true sentence.
   */
  energy: 'mifflin' | 'katch-mcardle' | 'ten-haaf' | 'custom';
  /**
   * What produced the WHOLE-DAY figure. 'formula' is the activity-multiplier guess; 'reported' is the mean of the
   * person's own whole-day energy burn (`reportedExpenditure`), and still says so under a typed energy override, where
   * `energy` is 'custom' and the reported figure reached the other targets but not the energy one. 'observed' is
   * reserved for a later plan's weight page and is NOT a finished feature, so nothing may claim it yet.
   */
  expenditure: 'formula' | 'reported' | 'observed';
};

/** The targets a person can replace with a figure of their own: the plain numbers, never the basis or the cap. */
export type OverridableTargetKey =
  | 'energyKcal' | 'rmrKcal' | 'proteinG' | 'proteinFloorG' | 'carbG' | 'fatG' | 'fibreG' | 'sodiumMg' | 'satFatG' | 'addedSugarsG' | 'addedSugarsIdealG' | 'transFatG';

export type Targets = {
  energyKcal: number;
  /**
   * Energy OUT: the whole-day expenditure before any goal offset and before any figure the person typed.
   *
   * `energyKcal` is what they should EAT and is not this — a goal moves the two apart by up to 1,100 kcal a day,
   * and a typed override replaces the first while leaving this one alone. Anything reasoning about a balance
   * between eating and burning must read this, never `energyKcal`.
   */
  maintenanceKcal: number;
  rmrKcal: number;
  proteinG: number;
  proteinFloorG: number;
  /** What is left of the energy once protein and fat have had theirs. */
  carbG: number;
  fatG: number;
  fibreG: number;
  sodiumMg: number;
  satFatG: number;
  addedSugarsG: number;
  addedSugarsIdealG: number;
  transFatG: number;
  /** True when the targets come from the generic fallback basis, not the person's profile. */
  isGeneric: boolean;
  /** Present when the goal's requested weekly rate was reduced, and says which limit applied: the app's maximum rate, the resting-energy floor, or both. Absent when nothing was reduced. */
  goalCapped?: GoalCap;
  basis: TargetBasis;
};

export type Profile = {
  heightCm?: number;
  /** ISO date, YYYY-MM-DD. */
  dob?: string;
  sex?: Sex;
  activityLevel?: ActivityLevel;
  /** What the person said about their build. Absent means they were never asked, or have not answered. */
  build?: 'average' | 'muscular';
  /** Body fat as a percentage of body weight. Absent means unknown, never zero. */
  bodyFatPct?: number;
  /** Around the waist, in centimetres. Absent means it was never measured. */
  waistCm?: number;
  /** Absent means no goal stated; it must never be read as `{ kind: 'hold' }`. */
  goal?: Goal;
  weightLog: { date: string; kg: number }[];
  flaggedAllergens: string[];
  conditions: string[];
  overrides?: Partial<Record<OverridableTargetKey, number>>;
};
