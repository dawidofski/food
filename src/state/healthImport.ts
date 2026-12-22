import { getProfile, putProfile } from '@/data/db';
import type { Profile } from '@/types/profile';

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

/**
 * Saves a profile edited on a screen that read it as `seen`. Weigh-ins that arrived since then are kept, because the
 * screen never showed them and so cannot have meant to remove them. Returns what was stored.
 */
export async function saveProfileEdit(next: Profile, seen: Profile | null): Promise<Profile> {
  const known = new Set([...(seen?.weightLog ?? []), ...next.weightLog].map((w) => w.date));
  const arrived = ((await getProfile())?.weightLog ?? []).filter((w) => !known.has(w.date));
  const whole = arrived.length > 0 ? { ...next, weightLog: [...next.weightLog, ...arrived] } : next;
  await putProfile(whole);
  return whole;
}
