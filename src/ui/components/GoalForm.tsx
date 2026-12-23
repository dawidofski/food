import { useState, type FormEvent } from 'react';
import { latestWeight, targetNeeds } from '@/domain/progress';
import { setGoals, type Goals as GoalSet } from '@/state/goals';
import type { Profile } from '@/types/profile';

const field = 'min-h-12 w-full rounded-xl border border-slate-500 bg-white dark:bg-slate-950 px-3 text-base';

const numberIn = (s: string): number | null => (s.trim() === '' ? null : Number(s.trim().replace(',', '.')));

/** Target weight, workouts a week and steps a day. An empty box means no goal for it. */
export default function GoalForm({ goals, profile, today, onSaved }: { goals: GoalSet; profile: Profile | null; today: string; onSaved: (g: GoalSet) => void }) {
  const [kg, setKg] = useState(goals.weight ? String(goals.weight.targetKg) : '');
  const [perWeek, setPerWeek] = useState(goals.workoutsPerWeek ? String(goals.workoutsPerWeek) : '');
  const [steps, setSteps] = useState(goals.stepsPerDay ? String(goals.stepsPerDay) : '');
  const [note, setNote] = useState<{ bad: boolean; text: string } | null>(null);
  const latest = latestWeight(profile);

  const save = (e: FormEvent) => {
    e.preventDefault();
    const target = numberIn(kg);
    const w = numberIn(perWeek);
    const s = numberIn(steps);
    const bad = (text: string) => setNote({ bad: true, text });
    if (target !== null && !(target >= 20 && target <= 400)) return bad('A target weight is a number of kilograms between 20 and 400.');
    if (target !== null && !latest) return bad('Add your weight first, under Weight, so there is somewhere to start from.');
    if (w !== null && !(Number.isInteger(w) && w >= 1 && w <= 14)) return bad('Workouts a week is a whole number from 1 to 14.');
    if (s !== null && !(s >= 100 && s <= 100_000)) return bad('Steps a day is a number from 100 to 100000.');
    const next: GoalSet = {
      // The start stays where it was while the target is unchanged; a new target starts from today's weight.
      ...(target !== null && latest
        ? { weight: goals.weight?.targetKg === target ? goals.weight : { targetKg: target, startKg: latest.kg, startDate: today } } : {}),
      ...(w !== null ? { workoutsPerWeek: w } : {}),
      ...(s !== null ? { stepsPerDay: Math.round(s) } : {}),
    };
    try {
      setGoals(next);
    } catch {
      return bad('That could not be saved: this browser is not allowing local storage.');
    }
    onSaved(next);
    setNote({ bad: false, text: 'Saved.' });
  };

  const w = goals.weight;
  const want = w && latest ? targetNeeds(w.startKg, w.targetKg, latest.kg) : null;
  const plan = profile?.goal?.kind;
  const bmi = w && profile?.heightCm ? w.targetKg / (profile.heightCm / 100) ** 2 : undefined;

  return (
    <form onSubmit={save} className="space-y-3" aria-label="Your goals">
      <div>
        <label htmlFor="goal-kg" className="block text-sm font-medium">Target weight (kg)</label>
        <input id="goal-kg" inputMode="decimal" value={kg} onChange={(e) => setKg(e.target.value)} className={field} />
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div>
          <label htmlFor="goal-week" className="block text-sm font-medium">Workouts a week</label>
          <input id="goal-week" inputMode="numeric" value={perWeek} onChange={(e) => setPerWeek(e.target.value)} className={field} />
        </div>
        <div>
          <label htmlFor="goal-steps" className="block text-sm font-medium">Steps a day</label>
          <input id="goal-steps" inputMode="numeric" value={steps} onChange={(e) => setSteps(e.target.value)} className={field} />
        </div>
      </div>
      {bmi !== undefined && bmi < 18.5 && (
        <p data-testid="low-target" className="text-sm text-amber-900 dark:text-amber-200">{`That target is a BMI of ${bmi.toFixed(1)}. The World Health Organization counts under 18.5 as underweight for adults.`}</p>
      )}
      {want === 'hold' && (plan === 'lose' || plan === 'gain') && (
        <p data-testid="plan-differs" className="text-sm">{`You are at your target, but your daily calories are still set to ${plan} weight. Change that in Settings, under your profile.`}</p>
      )}
      {want && want !== 'hold' && plan !== want && (
        <p data-testid="plan-differs" className="text-sm">
          {`Your daily calories do not follow this target yet: your profile ${plan ? `is set to ${plan === 'hold' ? 'hold your weight' : `${plan} weight`}` : 'has no weight goal'}. Change it in Settings, under your profile.`}
        </p>
      )}
      <button type="submit" className="min-h-12 w-full rounded-xl bg-yolk-400 px-4 text-base font-semibold text-ink">Save goals</button>
      {note && <p role={note.bad ? 'alert' : 'status'} className="text-sm">{note.text}</p>}
    </form>
  );
}
