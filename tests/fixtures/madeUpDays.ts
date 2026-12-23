import type { DayRow } from '@/domain/dayTable';

/** Repeatable chance, so a test that passes once passes always. */
export function chance(seed: number) {
  let a = seed >>> 0;
  const flat = (): number => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const bell = (): number => Math.sqrt(-2 * Math.log(1 - flat())) * Math.cos(2 * Math.PI * flat());
  return { flat, bell };
}

/**
 * Days of someone whose sleep, eating, moving and mood each run in streaks, change at weekends and drift over the weeks,
 * and have NOTHING to do with each other, except what `effect` plants: that much less sleep showing up as more eaten, as
 * a share of the ordinary spread.
 */
export function madeUpDays(seed: number, days: number, effect = 0, streak = 0.5): DayRow[] {
  const { flat, bell } = chance(seed);
  const run = (): (() => number) => { let v = bell(); return () => (v = streak * v + Math.sqrt(1 - streak * streak) * bell()); };
  const [sleep, eat, move, mood, late] = [run(), run(), run(), run(), run()];
  const drift = [bell(), bell(), bell(), bell()].map((d) => d * 0.6);
  const party = [bell(), bell(), bell(), bell()].map((d) => d * 0.6);
  const first = 20_000 + Math.floor(flat() * 7);
  const out: DayRow[] = [];
  for (let i = 0; i < days; i++) {
    const day = first + i;
    const dow = new Date(day * 86_400_000).getUTCDay();
    const weekend = dow === 0 || dow === 6 ? 1 : 0;
    const add = (k: number): number => drift[k]! * (i / days - 0.5) * 2 + party[k]! * weekend;
    const s = sleep() + add(0);
    const e = eat() + add(1) - effect * s;
    const m = move() + add(2);
    const f = mood() + add(3);
    const l = late();
    const n = (k: number): number => k * bell();
    const v: DayRow['v'] = {
      sleepMinutes: 430 + 50 * s, deepMinutes: 80 + 12 * s + n(10), remMinutes: 95 + 14 * s + n(12), sleepScore: 75 + 7 * s + n(4),
      restingHr: 56 + n(2), hrvMs: 45 + n(8),
      steps: 8000 + 2500 * m, trained: m + n(0.8) > 0.4 ? 1 : 0,
      energyLevel: Math.max(1, Math.min(5, Math.round(3 + f))), hunger: Math.max(1, Math.min(5, Math.round(3 + n(1)))),
    };
    // One day in eight was not logged to the end.
    if (flat() > 0.125) {
      const kcal = 2200 + 350 * e;
      Object.assign(v, {
        energyKcal: kcal, proteinG: kcal * 0.045 + n(18), carbG: kcal * 0.11 + n(25), fatG: kcal * 0.038 + n(12), satFatG: kcal * 0.013 + n(5),
        sugarsG: kcal * 0.035 + n(15), addedSugarsG: Math.max(0, kcal * 0.015 + n(12)), fibreG: 26 + n(6), sodiumMg: kcal * 1.05 + n(500),
        caffeineMg: Math.max(0, 160 + n(70)), lateCaffeine: Math.max(0, n(60)), lastMeal: 21 + 0.8 * l, dinnerKcal: kcal * 0.35 + n(100),
        breakfastProtein: Math.max(0, 20 + n(9)), snackKcal: Math.max(0, kcal * 0.12 + n(90)), afterBreakfastKcal: kcal - 400 + n(90),
        alcohol: flat() < 0.2 + 0.2 * weekend ? 1 : 0, ultra: Math.max(0, Math.round(1.5 + n(1))), produce: Math.max(0, 3 + n(1.2)), score: 70 - 6 * e + n(8),
      });
    }
    out.push({ key: new Date(day * 86_400_000).toISOString().slice(0, 10), day, weekend, v });
  }
  return out;
}
