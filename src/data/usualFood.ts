import { entriesBetween, getProfile } from '@/data/db';
import { getFood, loadFoods } from '@/data/foodRepository';
import { loadReportedEnergy } from '@/data/reportedEnergy';
import { lastNDayKeys, localDayRange } from '@/domain/dayBoundary';
import { usualFood, type UsualFood } from '@/domain/foodIntake';
import { intakeGuide, type IntakeGuide } from '@/domain/intake';
import { computeTargets } from '@/domain/targets';
import type { Profile } from '@/types/profile';

export const USUAL_DAYS = 14;
export type IntakeBackground = { profile: Profile | null; guide: IntakeGuide; usual: UsualFood; isGeneric: boolean };

/** What the supplement screens need to judge one: the person's references, and what their food brings on an average day. */
export async function loadIntakeBackground(now: Date): Promise<IntakeBackground> {
  const keys = lastNDayKeys(now, USUAL_DAYS + 1).slice(0, USUAL_DAYS);
  const [profile, entries, reported] = await Promise.all([
    getProfile(),
    entriesBetween(localDayRange(keys[0]!).fromISO, localDayRange(keys[keys.length - 1]!).toISO),
    loadReportedEnergy(now),
    loadFoods().catch(() => undefined),
  ]);
  const targets = computeTargets(profile, now, reported?.kcal);
  return { profile, guide: intakeGuide(profile, now, targets), usual: usualFood(entries, keys, targets.maintenanceKcal, getFood), isGeneric: targets.isGeneric };
}
