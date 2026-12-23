import { hasFoodData } from '@/domain/foodSources';
import type { IntakeKey, SupplementOnlyKey } from '@/types/supplement';
import { NUTRIENT_LABEL } from '@/ui/components/CoverageNote';

const ONLY: Record<SupplementOnlyKey, { name: string; unit: string }> = {
  iodineUg: { name: 'iodine', unit: 'µg' },
  biotinUg: { name: 'biotin', unit: 'µg' },
  pantothenicMg: { name: 'vitamin B5', unit: 'mg' },
  manganeseMg: { name: 'manganese', unit: 'mg' },
  chromiumUg: { name: 'chromium', unit: 'µg' },
  molybdenumUg: { name: 'molybdenum', unit: 'µg' },
  creatineG: { name: 'creatine', unit: 'g' },
};
export const intakeLabel = (k: IntakeKey): { name: string; unit: string } => (hasFoodData(k) ? NUTRIENT_LABEL[k] : ONLY[k as SupplementOnlyKey]);
export const intakeName = (k: IntakeKey): string => {
  const { name } = intakeLabel(k);
  return `${name[0]!.toUpperCase()}${name.slice(1)}`;
};
export const unitsText = (n: number, unit: string): string => `${n.toLocaleString('en-US', { maximumFractionDigits: 2 })} ${unit}${n === 1 ? '' : 's'}`;
