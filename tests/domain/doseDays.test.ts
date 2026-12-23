import { describe, expect, test } from 'vitest';
import { daysPerDose, isDueOn, scheduleText, weekdayOf } from '@/domain/doseDays';

// 2026-12-21 is a Monday.
describe('when a supplement is due', () => {
  test('Monday is 1 and Sunday is 7', () => {
    expect([weekdayOf('2026-12-21'), weekdayOf('2026-12-27')]).toEqual([1, 7]);
  });
  test('on set weekdays only the day counts, whenever it was last taken', () => {
    const s = { weekdays: [1, 2] };
    expect(isDueOn(s, '2026-12-21', undefined)).toBe(true);
    expect(isDueOn(s, '2026-12-22', '2026-12-21')).toBe(true);
    expect(isDueOn(s, '2026-12-23', undefined)).toBe(false);
  });
  test('once a week is due seven days after the last one, and not before', () => {
    expect(isDueOn({ everyDays: 7 }, '2026-12-27', '2026-12-21')).toBe(false);
    expect(isDueOn({ everyDays: 7 }, '2026-12-28', '2026-12-21')).toBe(true);
    expect(isDueOn({ everyDays: 7 }, '2026-12-23', undefined)).toBe(true);
  });
  test('a dose is spread over the days it has to last', () => {
    expect([daysPerDose({}), daysPerDose({ everyDays: 7 }), daysPerDose({ weekdays: [1, 2] })]).toEqual([1, 7, 3.5]);
  });
  test('says it in words', () => {
    expect([{}, { everyDays: 7 }, { everyDays: 3 }, { weekdays: [2, 1] }, { weekdays: [5] }, { weekdays: [1, 3, 5] }].map(scheduleText))
      .toEqual(['a day', 'once a week', 'every 3 days', 'on Monday and Tuesday', 'on Friday', 'on Monday, Wednesday and Friday']);
  });
});
