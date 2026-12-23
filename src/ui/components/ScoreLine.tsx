import type { DayPartId } from '@/domain/healthScore';
import type { DayScore } from '@/domain/score';
import type { DayHealth } from '@/state/dayHealth';
import { fmtAmount } from '@/ui/components/NutrientBar';
import { PART_NAME } from '@/ui/scoreText';

const muted = 'text-xs text-slate-600 dark:text-slate-400';
export const DAY_PART: Record<DayPartId, string> = { food: 'Food', sleep: 'Sleep', steps: 'Steps', training: 'Training this week', weight: 'Weight towards your goal' };

/**
 * The day's score on one line, and what makes it up behind it: the plain average of food, sleep, steps, training and the
 * weight goal, as far as each is known. `given` is what the food of a finished day was first scored; its parts are worked
 * out from today's targets, so where the two differ that is said.
 */
export default function ScoreLine({ score, given, finished, health }: { score: DayScore | undefined; given?: number; finished: boolean; health?: DayHealth | null }) {
  const food = given ?? score?.score;
  const total = health?.total(food);
  const h = health?.day;
  const why: Partial<Record<DayPartId, string>> = {
    ...(h?.steps !== undefined ? { steps: `${fmtAmount(h.steps)} of ${fmtAmount(health!.stepGoal)}` } : {}),
    ...(health?.week ? { training: `${health.week.workouts} ${health.week.workouts === 1 ? 'workout' : 'workouts'}, ${fmtAmount(health.week.minutes)} min in seven days, hard ones counted twice` } : {}),
  };
  return (
    <details data-testid="day-score">
      <summary className="flex min-h-11 cursor-pointer items-baseline justify-between gap-3 py-3 text-sm">
        <span>{finished ? 'Day score' : 'Day score so far'}</span>
        <span>{total === undefined ? 'not known' : <><span className="figure text-lg">{total.score}</span> of 100</>}</span>
      </summary>
      <div className="space-y-2 pb-2">
        {total && (
          <ul className="space-y-1.5 text-sm">
            {total.parts.map((p) => (
              <li key={p.id} data-testid={`score-${p.id}`} className="flex items-baseline justify-between gap-3">
                <span>{DAY_PART[p.id]}{why[p.id] && <span className={`block ${muted}`}>{why[p.id]}</span>}</span>
                <span className="shrink-0 tabular-nums">{p.points === undefined ? <span className={muted}>not known, left out</span> : `${p.points} of 100`}</span>
              </li>
            ))}
          </ul>
        )}
        <p className={muted}>The plain average of what is known, held against your own goals where you set them. It is this app&rsquo;s own sum, not a medical measure.</p>
        <details data-testid="food-score">
          <summary className="min-h-11 cursor-pointer py-3 text-sm">What makes up the food part</summary>
          <div className="space-y-2 pb-2">
            {score ? (
              <ul className="space-y-1.5 text-sm">
                {score.parts.map((p) => (
                  <li key={p.id} className="flex items-baseline justify-between gap-3">
                    <span>{PART_NAME[p.id]}</span>
                    <span className="shrink-0 tabular-nums">{p.share === undefined ? <span className={muted}>not known, left out</span> : `${Math.round(p.worth * p.share)} of ${p.worth}`}</span>
                  </li>
                ))}
              </ul>
            ) : <p className="text-sm">Too little is known about what is in this food to give a score.</p>}
            {score && given !== undefined && given !== score.score && <p className={muted}>{`The food was first scored ${given} and keeps that. With the targets you have now it comes to ${score.score}.`}</p>}
            {score?.parts.some((p) => p.share === undefined) && <p className={muted}>What is not known is left out, and the rest is scaled up to 100.</p>}
            <p className={muted}>Every part fills up along with the calories you eat, so eating far too little scores low. The vegetables include potatoes, which the advice of 400 g a day does not count.</p>
          </div>
        </details>
      </div>
    </details>
  );
}
