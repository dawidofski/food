/**
 * Where a body figure falls in published bands. Each is a way to place a number, not a verdict: only a doctor who knows
 * the person can give one, and the screen says so.
 */
export type Band = { name: string; /** 0 is where the guideline wants it, higher is further off. */ off: 0 | 1 | 2 };

export const bmiOf = (heightCm: number, kg: number): number => kg / (heightCm / 100) ** 2;

/** WHO's classes for adults, as NICE NG246 repeats them. They cannot tell muscle from fat. */
export function bmiBand(bmi: number): Band {
  if (bmi < 18.5) return { name: 'underweight', off: 2 };
  if (bmi < 25) return { name: 'healthy weight', off: 0 };
  return bmi < 30 ? { name: 'overweight', off: 1 } : { name: 'obesity', off: 2 };
}

/** Waist over height (NICE NG246): from 0.5 health risks go up, from 0.6 they are highest. */
export function waistBand(ratio: number): Band {
  if (ratio < 0.5) return { name: 'healthy, under half your height', off: 0 };
  return ratio < 0.6 ? { name: 'more than half your height, which goes with more health risk', off: 1 } : { name: 'well over half your height, which goes with the most health risk', off: 2 };
}

/** Office readings by the European Society of Cardiology's 2024 guideline. */
export function pressureBand(systolic: number, diastolic: number): Band {
  if (systolic >= 140 || diastolic >= 90) return { name: 'high', off: 2 };
  return systolic >= 120 || diastolic >= 70 ? { name: 'elevated', off: 1 } : { name: 'not elevated', off: 0 };
}
