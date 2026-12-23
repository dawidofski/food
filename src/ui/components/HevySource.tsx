import { useState, type ChangeEvent, type FormEvent } from 'react';
import { maskKey } from '@/state/aiSettings';
import { clearHevyKey, getHevyKey, hevyProblem, lastHevySync, setHevyKey } from '@/state/hevyKey';
import { addHevyFile, syncHevy, testHevyKey } from '@/state/hevySync';

const btn = 'min-h-12 rounded-lg border border-slate-400 dark:border-slate-500 px-4 text-sm disabled:opacity-50';
const words = (e: unknown): string => (e instanceof Error ? e.message : 'That did not work. Nothing has been changed.');
const workouts = (n: number): string => `${n} workout${n === 1 ? '' : 's'}`;

/** Connects Hevy with the person's own key, or takes the file Hevy exports when they have no key. */
export default function HevySource({ onChanged }: { onChanged: () => void }) {
  const [key, setKey] = useState<string | null>(getHevyKey);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(hevyProblem);
  const last = lastHevySync();

  const run = async (all: boolean) => {
    setBusy(true);
    setNote(null);
    setError(null);
    try {
      const { workouts: n } = await syncHevy(all);
      setNote(all ? `Read ${workouts(n)} from Hevy.` : 'Up to date with Hevy.');
      onChanged();
    } catch (e) {
      setError(words(e));
    } finally {
      setBusy(false);
    }
  };
  const test = async (k: string) => {
    setBusy(true);
    setNote(null);
    setError(null);
    try {
      const { name, workouts: n } = await testHevyKey(k);
      setNote(`The key works${name ? `: it is ${name}’s account` : ''}${n !== undefined ? `, with ${workouts(n)} in Hevy` : ''}.`);
    } catch (e) {
      setError(words(e));
    } finally {
      setBusy(false);
    }
  };
  const save = (e: FormEvent) => {
    e.preventDefault();
    if (draft.trim() === '') return;
    try {
      setHevyKey(draft);
    } catch {
      setError('The key could not be saved: this browser is not allowing local storage.');
      return;
    }
    setKey(getHevyKey());
    setDraft('');
    void run(true);
  };
  const pick = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setNote(null);
    setError(null);
    try {
      const { added, already } = await addHevyFile(await file.text());
      setNote(`Added ${workouts(added)}.${already > 0 ? ` ${already} were already here.` : ''}`);
      onChanged();
    } catch (err) {
      setError(words(err));
    }
  };

  return (
    <section aria-labelledby="hevy-h" className="space-y-3 rounded-xl border border-slate-300 dark:border-slate-700 p-3">
      <h3 id="hevy-h" className="text-base font-semibold">Hevy workouts</h3>
      {key === null ? (
        <form onSubmit={save} className="space-y-2">
          <p className="text-sm">
            With Hevy Pro you can copy an API key from hevy.com, under Settings, Developer. New workouts then arrive by
            themselves when you open this app. The key stays on this phone, is left out of backups, and is sent only to Hevy.
          </p>
          <label htmlFor="hevy-key" className="block text-sm font-medium">Hevy API key</label>
          <div className="flex gap-2">
            <input id="hevy-key" type="password" autoComplete="off" value={draft} onChange={(e) => setDraft(e.target.value)} className="min-h-12 min-w-0 flex-1 rounded-lg border border-slate-400 dark:border-slate-500 bg-white dark:bg-slate-950 px-3" />
            <button type="submit" disabled={busy || draft.trim() === ''} className={btn}>Connect</button>
          </div>
          <button type="button" disabled={busy || draft.trim() === ''} onClick={() => void test(draft)} className={btn}>Test the key</button>
        </form>
      ) : (
        <div className="space-y-2">
          <p className="text-sm">{`Your key: ${maskKey(key)}. ${last ? `Last read ${new Date(last).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}.` : 'Nothing read yet.'}`}</p>
          <div className="flex flex-wrap gap-2">
            <button type="button" disabled={busy} onClick={() => void test(key)} className={btn}>Test the key</button>
            <button type="button" disabled={busy} onClick={() => void run(false)} className={btn}>Update now</button>
            <button type="button" disabled={busy} onClick={() => void run(true)} className={btn}>Read everything again</button>
            <button type="button" disabled={busy} onClick={() => { clearHevyKey(); setKey(null); setNote('Disconnected. The workouts already here stay.'); setError(null); }} className={btn}>Disconnect</button>
          </div>
        </div>
      )}
      {busy && <p role="status" className="text-sm">Asking Hevy…</p>}
      <details>
        <summary className="min-h-11 cursor-pointer py-2 text-sm">No Hevy Pro? Use its export file</summary>
        <p className="text-sm">In Hevy: Settings, Export &amp; Import Data, Export Workouts. Then choose that file here. Choosing a newer file later adds only what is new.</p>
        <label className={`mt-2 inline-flex cursor-pointer items-center ${btn}`}>
          Choose the Hevy file
          <input type="file" className="sr-only" onChange={(e) => void pick(e)} />
        </label>
      </details>
      {note && <p role="status" className="text-sm">{note}</p>}
      {error && <p role="alert" className="text-sm text-red-800 dark:text-red-300">{error}</p>}
    </section>
  );
}
