import { useEffect, useState } from 'react';
import { readCompleteDays, setDayComplete } from '@/state/completeDays';

/** Says the day is whole, so that an empty stretch reads as not eaten and not as forgotten. */
export default function CompleteDay({ dayKey, isToday, empty, onChanged }: { dayKey: string; isToday: boolean; empty: boolean; onChanged?: () => void }) {
  const [on, setOn] = useState(() => readCompleteDays().has(dayKey));
  const [failed, setFailed] = useState(false);
  useEffect(() => { setOn(readCompleteDays().has(dayKey)); setFailed(false); }, [dayKey]);
  return (
    <div className="px-1">
      <label className="flex min-h-11 items-center gap-3 text-sm">
        <input
          type="checkbox"
          role="switch"
          checked={on}
          onChange={(e) => {
            const want = e.target.checked;
            try {
              setDayComplete(dayKey, want);
              setOn(want);
              setFailed(false);
              onChanged?.();
            } catch {
              setFailed(true);
            }
          }}
          className="h-5 w-5"
        />
        <span>{empty ? `I ate nothing ${isToday ? 'today' : 'this day'}` : `I logged everything ${isToday ? 'today' : 'this day'}`}</span>
      </label>
      {failed && <p role="alert" className="text-sm">That could not be saved.</p>}
    </div>
  );
}
