import { describe, expect, test } from 'vitest';
import { supplementOperation } from '@/ai/schemas';

const read = (raw: unknown) => supplementOperation.validate(raw);

describe('a photographed supplement label', () => {
  test('converts the printed units here, and adds EPA to DHA', () => {
    expect(read({ name: 'Omega', units: 2, nutrients: [{ name: 'EPA', amount: 660, unit: 'mg' }, { name: 'dha', amount: 0.44, unit: 'g' }, { name: 'vitamin_d', amount: 2000, unit: 'UI' }, { name: 'folic_acid', amount: 0.4, unit: 'mg' }, { name: 'creatine', amount: 3000, unit: 'mg' }] }))
      .toEqual([{ name: 'omega', units: 2, amounts: { epaDhaMg: 1100, vitaminDUg: 50, folateUg: 400, creatineG: 3 } }]);
  });
  test('leaves out what it does not know, cannot convert or was given twice', () => {
    expect(read({ units: 1, nutrients: [{ name: 'zinc', amount: 10, unit: 'mg' }, { name: 'zinc', amount: 99, unit: 'mg' }, { name: 'vitamin_a', amount: 5000, unit: 'IU' }, { name: '__proto__', amount: 1, unit: 'mg' }, { name: 'iron', amount: -4, unit: 'mg' }, { name: 'copper', amount: 1, unit: 'spoons' }] }))
      .toEqual([{ units: 1, amounts: { zincMg: 10 } }]);
  });
  test('reads a unit with what it is counted as behind it', () => {
    expect(read({ units: 1, nutrients: [{ name: 'vitamin_a', amount: 800, unit: 'µg RE' }, { name: 'vitamin_b3', amount: 16, unit: 'mg NE' }, { name: 'vitamin_e', amount: 12, unit: 'mg α-TE' }] }))
      .toEqual([{ units: 1, amounts: { vitaminAUg: 800, niacinMg: 16, vitaminEMg: 12 } }]);
  });
  test('gives nothing for anything that is not a label', () => {
    for (const bad of [null, [], {}, { units: 1, nutrients: [] }, { units: 0, nutrients: [{ name: 'zinc', amount: 1, unit: 'mg' }] }, { nutrients: [{ name: 'zinc', amount: 1, unit: 'mg' }] }]) expect(read(bad)).toEqual([]);
  });
});
