/**
 * What the owner types in, or brings in from Samsung Health, for one local day. It is not food and does not live in the diary.
 *
 * Every figure is optional and ABSENT MEANS UNKNOWN, never zero: a day with no step count is not a day with no steps.
 * `date` is a local day key (`localDayKey`) and is the store's key.
 */
export type HealthDay = {
  date: string;
  /** 0-100 inclusive. */
  sleepScore?: number;
  /** Minutes asleep in the night that ended on this day. Only ever brought in, never typed. */
  sleepMinutes?: number;
  /** Context only. A whole-day burn figure already contains steps, so they are never added to it. */
  steps?: number;
  /** A whole day's energy burned, in kcal. */
  energyBurnedKcal?: number;
  /** Burned by moving, without the resting part. Shown beside the day, never used for an energy target. */
  activeKcal?: number;
  distanceM?: number;
  floors?: number;
  restingHr?: number;
  avgHr?: number;
  maxHr?: number;
  hrvMs?: number;
  spo2Pct?: number;
  systolic?: number;
  diastolic?: number;
  vo2max?: number;
  bodyFatPct?: number;
  deepMinutes?: number;
  remMinutes?: number;
  lightMinutes?: number;
  /** Awake between falling asleep and getting up. 0 is a night without any, where the watch recorded stages. */
  awakeMinutes?: number;
  /** When that night began, in minutes after noon of the day before: 690 is 23:30. */
  bedAt?: number;
  /** When it ended, in minutes after midnight of this day. */
  wakeAt?: number;
  /** Average heart rate during that night. */
  sleepHr?: number;
  /** The figures typed by hand. A reading from the phone never replaces these. */
  typed?: HealthFigure[];
};

export type HealthFigure = Exclude<keyof HealthDay, 'date' | 'typed'>;

/** Every figure a day can hold, and the most it may be. The store, the backup and the reader all check against this one list. */
export const HEALTH_MAX: Record<HealthFigure, number> = {
  sleepScore: 100, sleepMinutes: 1440, steps: Infinity, energyBurnedKcal: Infinity, activeKcal: 20_000, distanceM: 500_000,
  floors: 5000, restingHr: 250, avgHr: 250, maxHr: 250, hrvMs: 500, spo2Pct: 100, systolic: 300, diastolic: 200, vo2max: 100,
  bodyFatPct: 100, deepMinutes: 1440, remMinutes: 1440, lightMinutes: 1440, awakeMinutes: 1440, bedAt: 2160, wakeAt: 1440, sleepHr: 250,
};
export const HEALTH_FIGURES = Object.keys(HEALTH_MAX) as HealthFigure[];

/** A walk, run, ride or other exercise a watch or phone recorded, read from Health Connect. Absent figures were not recorded. */
export type Activity = {
  /** Its start and kind, so reading the same one again replaces it. */
  id: string;
  /** Health Connect's number for the kind of exercise. */
  type: number;
  title?: string;
  /** UTC ISO. */
  startAt: string;
  endAt: string;
  kcal?: number;
  distanceM?: number;
  steps?: number;
  avgHr?: number;
  maxHr?: number;
  /** Minutes with the heart rate at or above what counted as hard for this person when it was read (`src/domain/heart.ts`). */
  hardMinutes?: number;
};

export type WorkoutSet = {
  type: 'normal' | 'warmup' | 'dropset' | 'failure';
  /** Absent for a bodyweight or timed set. Never 0 for "not recorded". */
  weightKg?: number;
  reps?: number;
  distanceM?: number;
  durationS?: number;
};

/**
 * One workout read from Hevy, either over its API (`hevy:<their id>`) or from its CSV export (`csv:<start minute>`).
 * It carries no calories: Hevy gives none. What a screen shows is worked out beside it and labelled (`workoutEnergy.ts`).
 */
export type Workout = {
  id: string;
  title: string;
  /** UTC ISO. */
  startAt: string;
  endAt?: string;
  exercises: { title: string; sets: WorkoutSet[] }[];
};
