import { useState, type ChangeEvent, type FormEvent } from 'react';
import { putProfile } from '@/data/db';
import { importAll } from '@/data/exportImport';
import { applyTheme } from '@/state/theme';
import { localDayKey } from '@/domain/dayBoundary';
import type { ActivityLevel, Profile, Sex } from '@/types/profile';

/**
 * First-run setup. Nothing is prefilled: height, date of birth, sex, activity level and weight are all
 * asked for, and none of them is ever part of the source code. They are stored on this device only.
 * The app works without them (general adult targets), so this screen can be skipped.
 */

const SEXES: { value: Sex; label: string }[] = [
  { value: 'male', label: 'Male' },
  { value: 'female', label: 'Female' },
  { value: 'unspecified', label: 'Prefer not to say (uses an average)' },
];
const ACTIVITY: { value: ActivityLevel; label: string }[] = [
  { value: 'sedentary', label: 'Sedentary: little or no exercise' },
  { value: 'light', label: 'Light: exercise 1 to 3 days a week' },
  { value: 'moderate', label: 'Moderate: exercise 3 to 5 days a week' },
  { value: 'active', label: 'Active: hard exercise 6 to 7 days a week' },
  { value: 'veryActive', label: 'Very active: hard exercise and a physical job' },
];

const BUILDS: { value: NonNullable<Profile['build']>; label: string }[] = [
  { value: 'average', label: 'Average' },
  { value: 'muscular', label: 'Muscular, and I train a lot' },
];

export const parseNumber = (s: string): number => (s.trim() === '' ? NaN : Number(s.replace(',', '.')));

/** Returns an error message, or null when the value is a plausible adult weight in kilograms. */
export function weightProblem(kg: number): string | null {
  return Number.isFinite(kg) && kg >= 20 && kg <= 400 ? null : 'Enter a weight in kilograms between 20 and 400.';
}

export const fieldClass = 'min-h-12 w-full rounded-xl border border-slate-500 bg-white dark:bg-slate-950 px-3 text-base';

export function BodyDataForm({
  initial, base, onSaved, submitLabel,
}: {
  /** The existing profile when editing; null on first run, where every field starts empty. */
  initial: Profile | null;
  /** A profile that has no body data yet (it may hold allergens): its other fields are kept when this form saves. */
  base?: Profile | null;
  onSaved: (p: Profile) => void;
  submitLabel: string;
}) {
  const [height, setHeight] = useState(initial ? String(initial.heightCm) : '');
  const [dob, setDob] = useState(initial?.dob ?? '');
  const [sex, setSex] = useState<string>(initial?.sex ?? '');
  const [activity, setActivity] = useState<string>(initial?.activityLevel ?? '');
  const [build, setBuild] = useState<string>(initial?.build ?? '');
  const [weight, setWeight] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const h = parseNumber(height);
    const w = parseNumber(weight);
    const born = /^\d{4}-\d{2}-\d{2}$/.test(dob) ? new Date(`${dob}T12:00:00`) : null;
    const today = localDayKey(new Date());
    if (!Number.isFinite(h) || h < 100 || h > 250) return setError('Enter your height in centimetres, between 100 and 250.');
    if (!born || !Number.isFinite(born.getTime()) || dob > today || dob < '1900-01-01') {
      return setError('Enter your date of birth as a real date in the past.');
    }
    if (!SEXES.some((s) => s.value === sex)) return setError('Choose an option for sex.');
    if (!ACTIVITY.some((a) => a.value === activity)) return setError('Choose your activity level.');
    if (!initial) {
      const problem = weightProblem(w);
      if (problem) return setError(problem);
    }
    const built = BUILDS.find((b) => b.value === build)?.value;
    const { build: _was, ...kept } = initial ?? {};
    const next: Profile = initial
      ? { ...(kept as Profile), ...(built ? { build: built } : {}), heightCm: h, dob, sex: sex as Sex, activityLevel: activity as ActivityLevel }
      : {
          ...(base ?? { flaggedAllergens: [], conditions: [] }),
          ...(built ? { build: built } : {}),
          heightCm: h, dob, sex: sex as Sex, activityLevel: activity as ActivityLevel,
          weightLog: [...(base?.weightLog ?? []).filter((x) => x.date !== today), { date: today, kg: Math.round(w * 10) / 10 }],
        };
    setSaving(true);
    try {
      await putProfile(next);
      setError(null);
      onSaved(next);
    } catch (err) {
      setError(`That could not be saved: ${err instanceof Error ? err.message : 'this device is not allowing storage'}.`);
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={(e) => void submit(e)} className="space-y-3" noValidate>
      <div>
        <label htmlFor="bd-height" className="block text-sm font-medium">Height (cm)</label>
        <input id="bd-height" type="number" inputMode="decimal" value={height} onChange={(e) => setHeight(e.target.value)} className={fieldClass} />
      </div>
      <div>
        <label htmlFor="bd-dob" className="block text-sm font-medium">Date of birth</label>
        <input id="bd-dob" type="date" value={dob} onChange={(e) => setDob(e.target.value)} className={fieldClass} />
      </div>
      <div>
        <label htmlFor="bd-sex" className="block text-sm font-medium">Sex</label>
        <select id="bd-sex" value={sex} onChange={(e) => setSex(e.target.value)} className={fieldClass}>
          <option value="">Choose&hellip;</option>
          {SEXES.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
        </select>
      </div>
      <div>
        <label htmlFor="bd-activity" className="block text-sm font-medium">Activity level</label>
        <select id="bd-activity" value={activity} onChange={(e) => setActivity(e.target.value)} className={fieldClass}>
          <option value="">Choose&hellip;</option>
          {ACTIVITY.map((a) => <option key={a.value} value={a.value}>{a.label}</option>)}
        </select>
      </div>
      <div>
        <label htmlFor="bd-build" className="block text-sm font-medium">Build (optional)</label>
        <select id="bd-build" value={build} onChange={(e) => setBuild(e.target.value)} className={fieldClass}>
          <option value="">Not said</option>
          {BUILDS.map((b) => <option key={b.value} value={b.value}>{b.label}</option>)}
        </select>
        <p className="mt-1 text-xs text-slate-700 dark:text-slate-300">Muscle burns more than fat, so &ldquo;muscular&rdquo; works your energy out with an equation made from people who train a lot, and sets protein at the top of its range.</p>
      </div>
      {!initial && (
        <div>
          <label htmlFor="bd-weight" className="block text-sm font-medium">Weight (kg)</label>
          <input id="bd-weight" type="number" inputMode="decimal" value={weight} onChange={(e) => setWeight(e.target.value)} className={fieldClass} />
        </div>
      )}
      {error && <p role="alert" className="text-sm text-red-800 dark:text-red-300">{error}</p>}
      <button type="submit" disabled={saving} className="min-h-12 w-full rounded-xl bg-yolk-400 px-4 text-ink disabled:opacity-50">{submitLabel}</button>
    </form>
  );
}

/** Brings a diary over from a backup file, before anything has been typed here. */
function BringOver({ onDone }: { onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const read = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setBusy(true);
    setError(null);
    try {
      // Merged, not replaced: whatever is here already stays.
      await importAll(file, 'merge');
      applyTheme();
      onDone();
    } catch (err) {
      setError(`${err instanceof Error ? err.message : 'That file could not be read.'} Nothing was changed.`);
      setBusy(false);
    }
  };
  return (
    <section aria-labelledby="bring-h" className="space-y-2 card">
      <h2 id="bring-h" className="text-lg font-semibold">Do you already have a diary?</h2>
      <p className="text-sm">Choose its backup file and everything in it comes over: food, batches, health figures, profile and settings. A DeepSeek or Hevy key is not in the file, so you type that again in Settings.</p>
      <label className={`inline-flex min-h-12 cursor-pointer items-center rounded-xl bg-yolk-400 px-4 font-medium text-ink focus-within:outline focus-within:outline-2 ${busy ? 'opacity-50' : ''}`}>
        {busy ? 'Bringing it over…' : 'Choose the backup file'}
        <input type="file" accept="application/json,.json" disabled={busy} className="sr-only" onChange={(e) => void read(e)} />
      </label>
      {error && <p role="alert" className="text-sm text-red-800 dark:text-red-300">{error}</p>}
    </section>
  );
}

export default function FirstRun({ onDone, onSkip, onBroughtOver }: { onDone?: (p: Profile) => void; onSkip?: () => void; onBroughtOver?: () => void }) {
  return (
    <main className="mx-auto min-h-screen w-full max-w-xl space-y-4 p-4">
      {onBroughtOver && <BringOver onDone={onBroughtOver} />}
      <h1>Set up your targets</h1>
      <p className="text-sm text-slate-700 dark:text-slate-300">
        Your height, date of birth, sex, activity level and weight are used to work out daily targets for you. They are stored on this
        device only and are never sent anywhere.
      </p>
      <BodyDataForm initial={null} submitLabel="Save and continue" onSaved={(p) => onDone?.(p)} />
      <div className="space-y-1 border-t border-slate-300 dark:border-slate-700 pt-3">
        <p className="text-sm text-slate-700 dark:text-slate-300">
          You can use the app without this. Until your profile is set up, targets use general adult guidelines, and the app says so wherever they matter.
        </p>
        <button type="button" onClick={() => onSkip?.()} className="min-h-12 w-full rounded-xl border border-slate-500 px-4">
          Skip for now
        </button>
      </div>
    </main>
  );
}
