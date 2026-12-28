import { useState } from 'react';
import { localDayKey } from '@/domain/dayBoundary';
import { momentOn } from '@/domain/entryDetails';
import type { DiaryEntry } from '@/types/diary';

const clock = (iso: string): string => { const d = new Date(iso); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };

/** When an entry was eaten, on the day it is on. Saved by its own button: a time box reports every half-typed time. */
export default function EntryTime({ entry, now, disabled = false, onSave }: { entry: DiaryEntry; now: () => Date; disabled?: boolean; onSave: (at: Date) => void }) {
  const had = entry.timeUnknown ? '' : clock(entry.at);
  const [time, setTime] = useState(had);
  const at = time === '' ? undefined : momentOn(localDayKey(entry.at), time);
  const ahead = at !== undefined && at > now();
  return (
    <div className="space-y-1">
      <label htmlFor="entry-time" className="block text-sm font-medium">Eaten at</label>
      <div className="flex items-center gap-2">
        <input id="entry-time" type="time" value={time} disabled={disabled} onChange={(e) => setTime(e.target.value)} className="min-h-11 rounded-xl border border-slate-500 bg-white px-3 text-base dark:bg-slate-950" />
        {at !== undefined && time !== had && !ahead && (
          <button type="button" disabled={disabled} onClick={() => onSave(at)} className="min-h-11 rounded-xl bg-yolk-400 px-4 text-sm text-ink disabled:opacity-50">Save time</button>
        )}
      </div>
      {ahead && <p role="alert" className="text-sm">That time has not come yet.</p>}
    </div>
  );
}
