import { getProfile, putProfile } from '@/data/db';

/**
 * Adds weigh-ins for days that have none. A day that already has one keeps it: what the person typed is their own
 * measurement. Returns how many were added; without a profile there is nowhere to keep a weight, so none are.
 */
export async function addNewWeights(weights: { date: string; kg: number }[]): Promise<number> {
  const profile = await getProfile();
  if (!profile) return 0;
  const weighed = new Set(profile.weightLog.map((w) => w.date));
  const add = weights.filter((w) => !weighed.has(w.date));
  if (add.length > 0) await putProfile({ ...profile, weightLog: [...profile.weightLog, ...add] });
  return add.length;
}
