import type { EntryFlow, ResolvedLine } from '@/state/useEntryFlow';
import type { RuleFailure } from '@/rules/types';
import OpenFoodFactsBadge from '@/ui/components/OpenFoodFactsBadge';
import EstimateBadge from '@/ui/components/EstimateBadge';
import SelfReportedBadge from '@/ui/components/SelfReportedBadge';
import WarningCard from '@/ui/components/WarningCard';
import { fmtDay, fmtGrams } from '@/ui/format';
import Alternatives from './Alternatives';

function fmtCount(n: number): string {
  return Number.isFinite(n) ? String(Math.round(n * 100) / 100) : '?';
}

/** What each item resolved to. This is the person's only check against a near-miss match, so it is never hidden. */
export function ResolvedLines({ lines }: { lines: ResolvedLine[] }) {
  return (
    <ul className="space-y-2">
      {lines.map((l, i) => (
        <li key={`${l.name}-${i}`} data-testid="resolved-line" className="text-sm">
          <p className="text-base font-semibold">
            {l.weightUnknown ? (
              // The nutrition is exact per portion whatever it weighs, so no gram figure is invented.
              `${l.count !== undefined ? `${fmtCount(l.count)} ${l.count === 1 ? 'portion' : 'portions'} of ` : '1 portion of '}${l.name}`
            ) : (
              <>
                {l.count !== undefined && `${fmtCount(l.count)} × `}
                {l.name}
                {l.portionLabel !== undefined &&
                  ` (${l.portionLabel}${l.perPortionGrams !== undefined ? `, ${fmtGrams(l.perPortionGrams)} each` : ''})`}
                {` — ${fmtGrams(l.grams)}`}
              </>
            )}
            {l.source === 'batch' && <span className="ml-1 text-sm font-normal text-slate-700 dark:text-slate-300">(from a batch)</span>}
            {(l.source === 'custom' || l.selfReported) && <SelfReportedBadge />}
            {(l.source === 'ai' || l.estimated) && <EstimateBadge part={l.source !== 'ai'} />}
            {l.scanned && <OpenFoodFactsBadge part />}
            {l.source === 'off' && <OpenFoodFactsBadge {...(l.offLastModified !== undefined ? { lastModified: l.offLastModified } : {})} />}
          </p>
          {l.unusual && (
            <p data-testid="unusual-serving" className="mt-1 rounded-xl border border-amber-400 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/40 p-2 text-amber-950 dark:text-amber-200">
              {l.count !== undefined && l.portionLabel !== undefined ? `${fmtCount(l.count)} × ${l.portionLabel} ` : ''}
              {l.name}, {fmtGrams(l.grams)} — is that right?{' '}
              {l.unusual.kind === 'huge' && 'That is over 1 kg for one item.'}
              {l.unusual.kind === 'tiny' && 'That is under 5 g.'}
              {l.unusual.kind === 'small-share' &&
                `That is under a fifth of the largest portion listed for this food (${fmtGrams(l.unusual.largestPortionGrams ?? 0)}).`}{' '}
              The serving was picked for you from a bare count. Use &ldquo;Change what I typed&rdquo; and give a weight, for
              example &ldquo;300 g&rdquo;, to correct it.
            </p>
          )}
        </li>
      ))}
    </ul>
  );
}

/** A check that could not run. Informational and never blocking; a safety check is named plainly. */
export function CheckNotes({ failures }: { failures: RuleFailure[] }) {
  if (failures.length === 0) return null;
  return (
    <div data-testid="check-note" role="note" className="rounded-xl border border-slate-500 bg-slate-50 dark:bg-slate-900 p-2 text-sm text-slate-900 dark:text-slate-100">
      {failures.map((f) => (
        <p key={f.ruleId + f.message}>
          {f.category === 'safety'
            ? f.ruleId === 'allergen-flagged'
              ? `We could not check this entry for your flagged allergens. ${f.message.replace(/^rule "allergen-flagged" /, '')}`
              : `We could not run a safety check on this entry (${f.ruleId}): ${f.message}.`
            : `One check did not run (${f.ruleId}): ${f.message}.`}
        </p>
      ))}
    </div>
  );
}

/** Rules whose figures come from the person's targets, so on generic targets their cards must say so. */
const TARGET_RULES = new Set(['added-sugar-entry', 'added-sugar-daily', 'nutrient-density', 'saturated-fat-daily', 'sodium-entry', 'sodium-daily', 'trans-fat']);

const btn = 'min-h-12 rounded-xl border border-slate-500 px-4 text-base';

export default function WarningGate({ flow, onStop }: { flow: EntryFlow; /** Given while a meal is copied: nothing was typed, so the last button stops the copying. */ onStop?: () => void }) {
  const asking = flow.stage === 'questions';
  return (
    <div className="fixed inset-0 z-10 flex items-end justify-center bg-black/40 dark:bg-black/60" data-testid="warning-gate">
      <div
        role="dialog"
        aria-label="Before this is saved"
        className="max-h-[92vh] w-full max-w-xl space-y-3 overflow-y-auto rounded-t-2xl bg-enamel dark:bg-slate-950 p-4 shadow-xl dark:border-t dark:border-slate-700"
      >
        {flow.viewingAlternatives ? (
          <Alternatives cards={flow.cards} onBack={flow.backToGate} onAddAnyway={() => void flow.addAnyway()} onCancel={() => void flow.cancel()} />
        ) : (
          <>
            <ResolvedLines lines={flow.lines} />
            <CheckNotes failures={flow.failures} />

            {asking &&
              flow.questions.map((q) => (
                <div key={q.answerKey} role="group" aria-label={q.question} className="card">
                  <p className="text-base font-medium">{q.question}</p>
                  <div className="mt-2 flex gap-2">
                    <button type="button" className={`${btn} flex-1`} onClick={() => flow.answer(q.answerKey, true)}>Yes</button>
                    <button type="button" className={`${btn} flex-1`} onClick={() => flow.answer(q.answerKey, false)}>No</button>
                  </div>
                </div>
              ))}

            {flow.judgedDay !== null && flow.cards.length > 0 && (
              <p data-testid="judged-day" className="text-sm font-medium">{`This entry is for ${fmtDay(`${flow.judgedDay}T12:00:00`)}. “Today” below means that day.`}</p>
            )}
            {flow.cards.map((c) => (
              <WarningCard key={c.ruleId} card={c} />
            ))}

            {flow.genericTargets && flow.cards.some((c) => [c.ruleId, ...c.mergedFrom].some((id) => TARGET_RULES.has(id))) && (
              <p data-testid="generic-targets-note" className="text-xs text-slate-700 dark:text-slate-300">
                The figures on these cards use general adult guidelines, not targets worked out for you. Set up your profile in Settings to personalise them.
              </p>
            )}

            {flow.error && <p role="alert" className="text-sm text-red-800 dark:text-red-300">{flow.error}</p>}

            <div className="flex flex-col gap-2">
              {!asking && (
                <button type="button" onClick={() => void flow.addAnyway()} className={`${btn} bg-yolk-400 text-ink`}>
                  Add anyway
                </button>
              )}
              {!asking && flow.cards.some((c) => c.alternatives.length > 0) && (
                <button type="button" onClick={flow.showAlternatives} className={btn}>
                  Show healthier alternatives
                </button>
              )}
              <button type="button" onClick={() => void flow.cancel()} className={btn}>
                {onStop ? 'Leave this one out' : 'Cancel'}
              </button>
              <button type="button" onClick={onStop ?? flow.edit} className="min-h-11 text-sm underline">
                {onStop ? 'Stop copying' : 'Change what I typed'}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
