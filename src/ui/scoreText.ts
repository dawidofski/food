import type { PartId } from '@/domain/score';

export const PART_NAME: Record<PartId, string> = {
  proteinG: 'Protein', fibreG: 'Fibre', produce: 'Fruit and vegetables', energyKcal: 'Calories near your target',
  sodiumMg: 'Sodium limit', satFatG: 'Saturated fat limit', addedSugarsG: 'Added sugar limit',
};

/** The week's challenge, said as something to do. A limit only counts as kept on a finished day with enough eaten. */
export const PART_CHALLENGE: Record<PartId, string> = {
  proteinG: 'Reach your protein', fibreG: 'Reach your fibre', produce: 'Eat about 400 g of fruit and vegetables', energyKcal: 'Land near your calorie target',
  sodiumMg: 'Stay under your sodium limit', satFatG: 'Stay under your saturated fat limit', addedSugarsG: 'Stay under your added sugar limit',
};
