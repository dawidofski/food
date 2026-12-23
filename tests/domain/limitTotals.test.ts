import { expect, test } from 'vitest';
import { limitTotals } from '@/domain/intake';

test('a dose counts for a limit over the days it lasts, but caffeine on the day it is taken', () => {
  expect(limitTotals([{ units: 1, days: 3.5, amounts: { zincMg: 35, caffeineMg: 600 } }])).toEqual({ zincMg: 10, caffeineMg: 600 });
  expect(limitTotals([{ units: 2, days: 1, amounts: { zincMg: 10 } }])).toEqual({ zincMg: 20 });
});
