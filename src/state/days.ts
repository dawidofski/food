import { allActivities, allSupplements, allWorkouts, dosesBetween, entriesBetween, getProfile } from '@/data/db';
import { healthDaysBetween } from '@/data/healthDays';
import { loadReportedEnergy } from '@/data/reportedEnergy';
import { localDayKey, localDayRange } from '@/domain/dayBoundary';
import { BEFORE_DAYS } from '@/domain/experiments';
import { addDays } from '@/domain/rewards';
import { getExperiments } from '@/state/experiments';
import { lastHevySync } from '@/state/hevyKey';
import { dayTable, supplementVar, weekTable, type DayRow, type WeekRow } from '@/domain/dayTable';
import { computeTargets } from '@/domain/targets';
import { getCheckIns } from '@/state/checkIns';
import { lastHealthLink } from '@/state/healthLink';
import { loadRewards, scoresOf } from '@/state/rewards';

/** Half a year: long enough for a link to show, short enough that it is about how the person lives now. */
export const LOOK_BACK_DAYS = 180;

export type Days = { rows: DayRow[]; /** The same, and further back when an older experiment needs it. */ all: DayRow[]; weeks: WeekRow[]; supplements: { id: string; name: string }[] };

/** Every finished day of the last half year, from the first one anything is known about. */
export async function loadDays(now: Date): Promise<Days> {
  const today = localDayKey(now);
  const recent = addDays(today, -LOOK_BACK_DAYS);
  const last = addDays(today, -1);
  const first = [recent, ...getExperiments().filter((e) => !e.stoppedOn).map((e) => addDays(e.start, -BEFORE_DAYS))].sort()[0]!;
  const keys: string[] = [];
  for (let k = first; k <= last; k = addDays(k, 1)) keys.push(k);
  const [profile, entries, health, workouts, activities, doses, supplements, reported, rewards] = await Promise.all([
    getProfile(), entriesBetween(localDayRange(first).fromISO, localDayRange(today).toISO), healthDaysBetween(first, last), allWorkouts(), allActivities(), dosesBetween(first, last), allSupplements(), loadReportedEnergy(now), loadRewards(now),
  ]);
  const scores = scoresOf(rewards);
  const readAt = lastHealthLink();
  const dayOf = (t: string): string => localDayKey(new Date(t));
  // Each place training comes from, and the day it was last read. A quiet day only counts as rest when every one was.
  const looked = [
    ...(workouts.length > 0 ? [dayOf(lastHevySync() ?? workouts.map((w) => w.startAt).sort().at(-1)!)] : []),
    ...(activities.length > 0 ? [dayOf(readAt ?? activities.map((a) => a.startAt).sort().at(-1)!)] : []),
  ].sort()[0];
  const table = dayTable({
    keys, entries, health, workouts, activities, doses, ...(looked ? { trainingRead: looked } : {}), checkIns: getCheckIns(), maintenanceKcal: computeTargets(profile, now, reported?.kcal).maintenanceKcal,
    ...(readAt === null ? {} : { cutDay: localDayKey(new Date(readAt)) }), scoreOf: (k) => scores.get(k),
  });
  const from = table.findIndex((r) => Object.keys(r.v).length > 0);
  const all = from < 0 ? [] : table.slice(from);
  const rows = all.filter((r) => r.key >= recent);
  return { rows, all, weeks: weekTable(rows, profile?.weightLog ?? []), supplements: supplements.map((s) => ({ id: supplementVar(s.id), name: s.name })) };
}
