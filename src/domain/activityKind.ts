/** Health Connect's numbers for the kinds of exercise, in words. One not listed is called an activity. */
const KIND: Record<number, string> = {
  2: 'Badminton', 5: 'Basketball', 8: 'Bike ride', 9: 'Stationary bike', 10: 'Boot camp', 11: 'Boxing', 13: 'Calisthenics', 16: 'Dancing',
  25: 'Elliptical', 26: 'Exercise class', 36: 'Interval training', 37: 'Hike', 44: 'Martial arts', 46: 'Paddling', 48: 'Pilates', 53: 'Rowing',
  54: 'Rowing machine', 56: 'Run', 57: 'Treadmill run', 64: 'Football', 68: 'Stair climbing', 69: 'Stair machine', 70: 'Strength training',
  71: 'Stretching', 73: 'Open-water swim', 74: 'Pool swim', 76: 'Tennis', 79: 'Walk', 81: 'Weightlifting', 83: 'Yoga',
};
export const activityName = (a: { type: number; title?: string }): string => a.title ?? KIND[a.type] ?? 'Activity';

/** Walks, hikes and runs: the ones people tell in minutes per kilometre. */
const ON_FOOT = [37, 56, 57, 79];

/** Average pace as "9:45 per km", for something done on foot with a distance long enough to tell. Stops count as time. */
export function paceText(a: { type: number; startAt: string; endAt: string; distanceM?: number }): string | undefined {
  const s = (Date.parse(a.endAt) - Date.parse(a.startAt)) / 1000;
  if (!ON_FOOT.includes(a.type) || a.distanceM === undefined || a.distanceM < 200 || !(s > 0)) return undefined;
  const perKm = Math.round(s / (a.distanceM / 1000));
  return `${Math.floor(perKm / 60)}:${String(perKm % 60).padStart(2, '0')} per km`;
}
