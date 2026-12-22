/**
 * What the owner types in, or imports, from Samsung Health for one local day. It is not food and does not live in the diary.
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
 * It carries no calories: Hevy gives none, and this app does not invent any.
 */
export type Workout = {
  id: string;
  title: string;
  /** UTC ISO. */
  startAt: string;
  endAt?: string;
  exercises: { title: string; sets: WorkoutSet[] }[];
};
