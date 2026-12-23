import { useEffect, useState } from 'react';
import { allWorkouts } from '@/data/db';
import { computeTargets } from '@/domain/targets';
import { saveProfileEdit } from '@/state/healthImport';
import type { Profile } from '@/types/profile';
import { fmtAmount } from '@/ui/components/NutrientBar';

/** Two workouts a week over four weeks: enough to ask, not to decide. */
const ASK_FROM = 8;
const DAYS = 28;

/**
 * Asked once, of someone who trains a lot and never said how they are built: the usual equation takes a heavy, muscular
 * body for a heavy, fat one. It shows what the answer changes, and nothing changes without it.
 */
export default function BuildPrompt({ profile, now, reportedKcal, onSaved }: { profile: Profile; now: Date; reportedKcal?: number; onSaved: (p: Profile) => void }) {
  const [count, setCount] = useState(0);
  const [failed, setFailed] = useState(false);
  const wanted = profile.build === undefined;
  useEffect(() => {
    if (!wanted) return;
    let live = true;
    const from = new Date(now.getTime() - DAYS * 86_400_000).toISOString();
    allWorkouts().then((w) => { if (live) setCount(w.filter((x) => x.startAt >= from).length); }, () => undefined);
    return () => { live = false; };
  }, [wanted]); // eslint-disable-line react-hooks/exhaustive-deps

  const before = computeTargets(profile, now, reportedKcal);
  if (!wanted || count < ASK_FROM || before.isGeneric) return null;
  const muscular: Profile = { ...profile, build: 'muscular' };
  const after = computeTargets(muscular, now, reportedKcal);
  const answer = (next: Profile) => { saveProfileEdit(next, profile).then(onSaved, () => setFailed(true)); };
  const moved = [
    ...(after.energyKcal !== before.energyKcal ? [`calories from ${fmtAmount(before.energyKcal)} to ${fmtAmount(after.energyKcal)}`] : []),
    ...(after.proteinG !== before.proteinG ? [`protein from ${fmtAmount(before.proteinG)} to ${fmtAmount(after.proteinG)} g`] : []),
    ...(after.carbG !== before.carbG ? [`carbohydrate from ${fmtAmount(before.carbG)} to ${fmtAmount(after.carbG)} g`] : []),
    ...(after.fatG !== before.fatG ? [`fat from ${fmtAmount(before.fatG)} to ${fmtAmount(after.fatG)} g`] : []),
  ];
  return (
    <section aria-labelledby="build-h" data-testid="build-prompt" className="space-y-2 card">
      <h2 id="build-h" className="text-base font-semibold">Is your weight mostly muscle?</h2>
      <p className="text-sm">{`You did ${count} workouts in the last four weeks. ${moved.length > 0 ? `If you are muscular rather than overweight, your targets change: ${moved.join(', ')}.` : 'Your targets stay the same either way, because they follow figures of your own.'}`}</p>
      <div className="flex gap-2">
        <button type="button" onClick={() => answer(muscular)} className="min-h-12 flex-1 rounded-xl bg-yolk-400 px-4 text-sm font-semibold text-ink">Yes, adjust my targets</button>
        <button type="button" onClick={() => answer({ ...profile, build: 'average' })} className="min-h-12 rounded-xl border border-slate-500 px-4 text-sm">No</button>
      </div>
      {failed && <p role="alert" className="text-sm text-red-800 dark:text-red-300">That could not be saved. Try again.</p>}
    </section>
  );
}
