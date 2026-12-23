import { useState, type ChangeEvent } from 'react';
import { allHealthDays, getProfile, mergeHealthDays } from '@/data/db';
import { localDayKey } from '@/domain/dayBoundary';
import { readSamsung, samsungFileName, type SamsungFile, type SamsungImport } from '@/domain/samsungHealth';
import { addNewWeights } from '@/state/healthImport';
import { isApp } from '@/state/native';
import type { HealthDay } from '@/types/health';
import { fmtDay } from '@/ui/format';

const btn = 'min-h-12 rounded-xl border border-slate-500 px-4 text-sm disabled:opacity-50';
const KEYS = ['steps', 'sleepMinutes', 'sleepScore', 'energyBurnedKcal'] as const;
const NAME = { steps: 'steps', sleepMinutes: 'sleep', sleepScore: 'sleep score', energyBurnedKcal: 'energy burned' } as const;

type Dir = { values(): AsyncIterable<{ kind: 'file' | 'directory'; name: string } & Partial<Dir> & { getFile?: () => Promise<File> }> };
type Picker = { showDirectoryPicker?: (o: { mode: 'read' }) => Promise<Dir> };

/** The newest file of each needed type, wherever it lies in the folder, so an old export beside it is not read. */
async function fromFolder(dir: Dir): Promise<File[]> {
  const newest = new Map<string, { stamp: string; get: () => Promise<File> }>();
  const walk = async (d: Dir, depth: number): Promise<void> => {
    for await (const h of d.values()) {
      if (h.kind === 'directory') {
        // `files` and `jsons` hold thousands of attachments and none of the four files.
        if (depth < 3 && h.name !== 'files' && h.name !== 'jsons') await walk(h as unknown as Dir, depth + 1);
        continue;
      }
      const m = samsungFileName(h.name);
      if (m && h.getFile && (newest.get(m.type)?.stamp ?? '') < m.stamp) newest.set(m.type, { stamp: m.stamp, get: () => h.getFile!() });
    }
  };
  await walk(dir, 0);
  return Promise.all([...newest.values()].map((f) => f.get()));
}

type Preview = { found: SamsungImport; changed: number; newWeights: { date: string; kg: number }[]; noProfile: boolean };

/** Brings in what Samsung Health exports. Shows what it found first; nothing is stored until Save. */
export default function SamsungSource({ onChanged }: { onChanged: () => void }) {
  const [preview, setPreview] = useState<Preview | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // The app's own page view cannot hand over a folder, whatever it says.
  const folder = isApp() ? undefined : (globalThis as unknown as Picker).showDirectoryPicker;

  const look = async (get: () => Promise<File[]>) => {
    setNote(null);
    setError(null);
    setPreview(null);
    setBusy(true);
    try {
      const files = await get();
      const texts: SamsungFile[] = await Promise.all(files.map(async (f) => ({ name: f.name, text: await f.text() })));
      const found = readSamsung(texts, localDayKey(new Date()));
      if (found.days.length === 0 && found.weights.length === 0) {
        setError('No steps, sleep, weight or energy was found there. Choose the folder that Samsung Health made, or the files named below.');
        return;
      }
      const have = new Map((await allHealthDays()).map((d): [string, HealthDay] => [d.date, d]));
      const changed = found.days.filter((d) => KEYS.some((k) => !have.get(d.date)?.typed?.includes(k) && d[k] !== undefined && have.get(d.date)?.[k] !== undefined && have.get(d.date)?.[k] !== d[k])).length;
      const profile = await getProfile();
      const weighed = new Set((profile?.weightLog ?? []).map((w) => w.date));
      setPreview({ found, changed, newWeights: found.weights.filter((w) => !weighed.has(w.date)), noProfile: profile === null });
    } catch (e) {
      // Closing the picker is not a failure.
      if (!(e instanceof DOMException && e.name === 'AbortError')) setError('Those files could not be read. Nothing has been changed.');
    } finally {
      setBusy(false);
    }
  };

  const save = async (p: Preview) => {
    setBusy(true);
    setError(null);
    try {
      await mergeHealthDays(p.found.days);
      await addNewWeights(p.newWeights);
      setPreview(null);
      setNote('Saved.');
      onChanged();
    } catch {
      setError('That could not all be saved. Trying again is safe: nothing is added twice.');
    } finally {
      setBusy(false);
    }
  };

  const span = (dates: string[]): string => {
    const s = [...dates].sort();
    return s.length === 0 ? '' : `, ${fmtDay(`${s[0]}T12:00:00`)} to ${fmtDay(`${s[s.length - 1]}T12:00:00`)}`;
  };

  return (
    <details className="card py-2">
      <summary className="min-h-11 cursor-pointer py-3 text-base font-semibold">Older days from a Samsung Health file</summary>
      <div className="space-y-3 pb-2">
      <p className="text-sm">
        {isApp() ? 'For what Health Connect does not hold' : 'For what the Food Diary Health app does not bring in'}: sleep scores, and anything older than a month. In Samsung
        Health open Settings, Download personal data. Then choose what it made here.
      </p>
      <div className="flex flex-wrap gap-2">
        {folder && (
          <button type="button" disabled={busy} className={btn} onClick={() => void look(async () => fromFolder(await folder.call(globalThis, { mode: 'read' })))}>
            Choose the export folder
          </button>
        )}
        <label className={`inline-flex cursor-pointer items-center ${btn}`}>
          Choose files
          <input
            type="file"
            multiple
            className="sr-only"
            onChange={(e: ChangeEvent<HTMLInputElement>) => {
              const files = [...(e.target.files ?? [])];
              e.target.value = '';
              if (files.length > 0) void look(async () => files);
            }}
          />
        </label>
      </div>
      <details>
        <summary className="min-h-11 cursor-pointer py-2 text-sm">Which files</summary>
        <p className="text-sm">It is a folder in Download, Samsung Health. These are the ones that count; each name is followed by a number.</p>
        <ul className="mt-1 list-disc break-all pl-5 text-xs">
          <li>com.samsung.shealth.tracker.pedometer_day_summary</li>
          <li>com.samsung.shealth.sleep</li>
          <li>com.samsung.health.weight</li>
          <li>com.samsung.shealth.calories_burned.details</li>
        </ul>
      </details>
      {preview && (
        <div data-testid="samsung-preview" className="space-y-2 rounded-xl bg-slate-100 dark:bg-slate-800 p-3 text-sm">
          <p className="font-semibold">Found</p>
          <ul>
            {KEYS.map((k) => {
              const d = preview.found.days.filter((x) => x[k] !== undefined).map((x) => x.date);
              return d.length > 0 ? <li key={k}>{`${NAME[k]}: ${d.length} day${d.length === 1 ? '' : 's'}${span(d)}`}</li> : null;
            })}
            {preview.found.weights.length > 0 && (
              <li>
                {preview.noProfile
                  ? `weight: ${preview.found.weights.length} found, but they need a profile in Settings first, so they are left out`
                  : `weight: ${preview.newWeights.length} new${preview.found.weights.length > preview.newWeights.length ? `; ${preview.found.weights.length - preview.newWeights.length} on days that already have one, left as they are` : ''}`}
              </li>
            )}
          </ul>
          <p>
            {preview.changed > 0 ? `${preview.changed} of these days already have a different figure here, which Samsung’s will replace. ` : ''}
            {'Figures you typed yourself stay. '}
            Steps and energy for the day of the export are left out, because that day was not over.
          </p>
          <div className="flex gap-2">
            <button type="button" disabled={busy} onClick={() => void save(preview)} className={`${btn} bg-yolk-400 font-semibold text-ink`}>Save these</button>
            <button type="button" disabled={busy} onClick={() => setPreview(null)} className={btn}>Discard</button>
          </div>
        </div>
      )}
      {note && <p role="status" className="text-sm">{note}</p>}
      {error && <p role="alert" className="text-sm text-red-800 dark:text-red-300">{error}</p>}
      </div>
    </details>
  );
}
