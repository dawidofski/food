import type { MealGroup } from '@/domain/totals';

/** One colour a meal, the same on every screen. A meal's name is always written beside it. */
export const MEAL_COLOR: Record<MealGroup, string> = {
  breakfast: 'var(--breakfast)',
  lunch: 'var(--lunch)',
  dinner: 'var(--dinner)',
  snack: 'var(--snack)',
  earlier: '#978AA1',
};
