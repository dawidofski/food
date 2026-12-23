import type { DayScore } from '@/domain/score';
import { PART_NAME } from '@/ui/scoreText';

const muted = 'text-xs text-slate-600 dark:text-slate-400';

/**
 * The day's score on one line, and what makes it up behind it. `given` is what a finished day was first scored;
 * the parts are worked out from today's targets, so where the two differ that is said.
 */
export default function ScoreLine({ score, given, finished }: { score: DayScore | undefined; given?: number; finished: boolean }) {
  const shown = given ?? score?.score;
  return (
    <details data-testid="day-score">
      <summary className="flex min-h-11 cursor-pointer items-baseline justify-between gap-3 py-3 text-sm">
        <span>{finished ? 'Day score' : 'Score so far'}</span>
        <span>{shown === undefined ? 'not known' : <><span className="figure text-lg">{shown}</span> of 100</>}</span>
      </summary>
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
        {score && given !== undefined && given !== score.score && <p className={muted}>{`The day was first scored ${given} and keeps that. With the targets you have now it comes to ${score.score}.`}</p>}
        {score?.parts.some((p) => p.share === undefined) && <p className={muted}>What is not known is left out, and the rest is scaled up to 100.</p>}
        <p className={muted}>This app&rsquo;s own sum of your targets, not a medical measure. Every part fills up along with the calories you eat, so eating far too little scores low. The vegetables include potatoes, which the advice of 400 g a day does not count.</p>
      </div>
    </details>
  );
}
