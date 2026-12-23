import { ageOn } from '@/domain/targets';
import type { Profile } from '@/types/profile';

/**
 * The highest heart rate to expect at an age: 208 - 0.7 x age (Tanaka, Monahan and Seals, J Am Coll Cardiol
 * 2001;37:153-6). An average: a person's own can be ten beats or more away from it.
 */
export const highestHeartRate = (age: number): number => 208 - 0.7 * age;

/** Vigorous exercise starts at 77% of the highest heart rate (American College of Sports Medicine guidelines, 10th edition). */
export const HARD_SHARE = 0.77;

/** The heart rate from which exercise counts as hard for this person. Undefined without a date of birth. */
export function hardFrom(p: Pick<Profile, 'dob'> | null, on: Date): number | undefined {
  const age = p?.dob === undefined ? NaN : ageOn(p.dob, on);
  return age >= 10 && age <= 110 ? Math.round(highestHeartRate(age) * HARD_SHARE) : undefined;
}
