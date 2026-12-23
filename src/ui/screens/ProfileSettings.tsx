import { useEffect, useState, type FormEvent } from 'react';
import { getProfile } from '@/data/db';
import { loadReportedEnergy } from '@/data/reportedEnergy';
import { energySourceSentence } from '@/domain/energySource';
import type { ReportedExpenditure } from '@/domain/expenditure';
import { localDayKey } from '@/domain/dayBoundary';
import { saveProfileEdit } from '@/state/healthImport';
import {
  CONVERSION_NOTE, dailyKcalForRate, dailyToRatePhrase, formatRate, offsetWord, rateForDailyKcal, rateToDailyPhrase,
} from '@/domain/goalConversion';
import { BODY_FAT_PCT_PLAUSIBLE, computeTargets, MAX_GOAL_RATE_KG_PER_WEEK } from '@/domain/targets';
import { unrecognisedAllergenFlags } from '@/rules/catalogue/allergen';
import { fmtAmount } from '@/ui/components/NutrientBar';
import type { Goal, OverridableTargetKey, Profile } from '@/types/profile';
import { BodyDataForm, fieldClass, parseNumber, weightProblem } from './FirstRun';

/**
 * Settings that need a profile: body data, the weight log, flagged allergens, conditions and target
 * overrides. With no profile it offers the same empty setup form as first run, and says that targets
 * are general until it is filled in.
 */

type OverrideKey = 'energyKcal' | 'proteinG' | 'carbG' | 'fatG' | 'fibreG' | 'sodiumMg' | 'satFatG' | 'addedSugarsG';
const OVERRIDES: { key: OverrideKey; label: string; unit: string }[] = [
  { key: 'energyKcal', label: 'Energy', unit: 'kcal' },
  { key: 'proteinG', label: 'Protein', unit: 'g' },
  { key: 'carbG', label: 'Carbohydrate', unit: 'g' },
  { key: 'fatG', label: 'Fat', unit: 'g' },
  { key: 'fibreG', label: 'Fibre', unit: 'g' },
  { key: 'sodiumMg', label: 'Sodium', unit: 'mg' },
  { key: 'satFatG', label: 'Saturated fat', unit: 'g' },
  { key: 'addedSugarsG', label: 'Added sugars', unit: 'g' },
];

const btn = 'min-h-11 rounded-xl border border-slate-500 px-4';
const section = 'space-y-3 card';

export default function ProfileSettings() {
  const [profile, setProfile] = useState<Profile | null | undefined>(undefined);
  const [reported, setReported] = useState<ReportedExpenditure | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    void Promise.all([getProfile(), loadReportedEnergy(new Date())]).then(([p, r]) => {
      if (!live) return;
      setReported(r);
      setProfile(p);
    });
    return () => {
      live = false;
    };
  }, []);

  /** Saves a change and only then shows it, so the screen never claims something that was not stored. */
  const save = async (next: Profile): Promise<boolean> => {
    try {
      setProfile(await saveProfileEdit(next, profile ?? null));
      setError(null);
      return true;
    } catch (err) {
      setError(`That could not be saved: ${err instanceof Error ? err.message : 'this device is not allowing storage'}.`);
      return false;
    }
  };

  if (profile === undefined) return null;

  const base: Profile = profile ?? { weightLog: [], flaggedAllergens: [], conditions: [] };
  const hasBody =
    profile !== null &&
    profile.heightCm !== undefined && profile.dob !== undefined && profile.sex !== undefined && profile.activityLevel !== undefined;

  return (
    <>
      <section aria-labelledby="body-h" className={section}>
        <h2 id="body-h" className="text-lg font-semibold">Body data</h2>
        {!hasBody && (
          <p className="text-sm">
            Optional. It only sharpens your calorie and protein targets. Until it is set up, targets use general adult guidelines.
            The allergen and condition settings below do not need it.
          </p>
        )}
        <BodyDataForm initial={hasBody ? profile : null} base={profile} submitLabel="Save body data" onSaved={setProfile} />
      </section>
      <GoalSection profile={base} hasBody={hasBody} save={save} reported={reported} />
      {hasBody && <WeightLog profile={base} save={save} />}
      <FlagList
        profile={base}
        save={save}
        field="flaggedAllergens"
        heading="Allergens I react to"
        addLabel="Add allergen"
        help="Use the ordinary word, such as peanuts, soy, dairy, wheat or shellfish. A word the app does not recognise is not ignored: it is reported on every entry as something that could not be checked. Allergen tags in the food database are indicative and incomplete, so a food with no tag may still contain the allergen."
      />
      <FlagList
        profile={base}
        save={save}
        field="conditions"
        heading="Conditions"
        addLabel="Add condition"
        help="Kept on this device with your profile."
      />
      <Overrides profile={base} save={save} reported={reported} />
      {error && <p role="alert" className="text-sm text-red-800 dark:text-red-300">{error}</p>}
    </>
  );
}

type SaveFn = (p: Profile) => Promise<boolean>;

type GoalChoice = 'none' | Goal['kind'];
const GOAL_CHOICES: { value: GoalChoice; label: string; hint: string }[] = [
  { value: 'none', label: 'No goal', hint: 'Nothing stated. Targets stay at maintenance.' },
  { value: 'lose', label: 'Lose', hint: 'Raises the protein target if you exercise, and sets a deficit if you give a rate.' },
  { value: 'hold', label: 'Hold', hint: 'Keeps energy at maintenance.' },
  { value: 'gain', label: 'Gain', hint: 'Sets a surplus if you give a rate.' },
];

const BODY_FAT_MIN = BODY_FAT_PCT_PLAUSIBLE.min;
const BODY_FAT_MAX = BODY_FAT_PCT_PLAUSIBLE.max;

function GoalSection({ profile, hasBody, save, reported }: { profile: Profile; hasBody: boolean; save: SaveFn; reported: ReportedExpenditure | undefined }) {
  const g = profile.goal;
  const [kind, setKind] = useState<GoalChoice>(g?.kind ?? 'none');
  const [rateNum, setRateNum] = useState<number | undefined>(g?.rateKgPerWeek);
  const [rateText, setRateText] = useState(g?.rateKgPerWeek !== undefined ? formatRate(g.rateKgPerWeek) : '');
  const [kcalText, setKcalText] = useState(g?.rateKgPerWeek !== undefined ? String(dailyKcalForRate(g.rateKgPerWeek)) : '');
  const [bfText, setBfText] = useState(typeof profile.bodyFatPct === 'number' && Number.isFinite(profile.bodyFatPct) ? String(profile.bodyFatPct) : '');
  const [lastEdited, setLastEdited] = useState<'rate' | 'kcal'>('rate');
  const [error, setError] = useState<string | null>(null);

  if (!hasBody) {
    return (
      <section aria-labelledby="goal-h" className={section}>
        <h2 id="goal-h" className="text-lg font-semibold">Your goal</h2>
        <p className="text-sm">A weight goal needs your body data, because a deficit worked out for someone the app knows nothing about would mean nothing. Fill in body data above first.</p>
      </section>
    );
  }

  const offsetKind = kind === 'lose' || kind === 'gain' ? kind : undefined;
  const word = offsetKind ? offsetWord(offsetKind) : 'deficit';

  const onRate = (raw: string) => {
    setLastEdited('rate');
    setRateText(raw);
    if (raw.trim() === '') {
      setRateNum(undefined);
      setKcalText('');
      return;
    }
    const n = parseNumber(raw);
    setRateNum(n);
    setKcalText(Number.isFinite(n) && n > 0 ? String(dailyKcalForRate(n)) : '');
  };
  const onKcal = (raw: string) => {
    setLastEdited('kcal');
    setKcalText(raw);
    if (raw.trim() === '') {
      setRateNum(undefined);
      setRateText('');
      return;
    }
    const n = parseNumber(raw);
    const rate = Number.isFinite(n) && n > 0 ? rateForDailyKcal(n) : NaN;
    setRateNum(rate);
    setRateText(Number.isFinite(rate) ? formatRate(rate) : '');
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    let bodyFatPct: number | undefined;
    if (bfText.trim() !== '') {
      bodyFatPct = parseNumber(bfText);
      if (!Number.isFinite(bodyFatPct) || bodyFatPct < BODY_FAT_MIN || bodyFatPct > BODY_FAT_MAX) {
        return setError(`Body fat must be between ${BODY_FAT_MIN} and ${BODY_FAT_MAX} %, or left blank if you do not know it.`);
      }
    }
    let goal: Goal | undefined;
    if (kind === 'hold') goal = { kind: 'hold' };
    else if (kind === 'lose' || kind === 'gain') {
      if (rateNum !== undefined && !(Number.isFinite(rateNum) && rateNum > 0)) return setError('The rate must be a number above zero, or left blank.');
      goal = rateNum === undefined ? { kind } : { kind, rateKgPerWeek: rateNum };
    }
    const { goal: _g, bodyFatPct: _b, ...rest } = profile;
    const ok = await save({ ...rest, ...(goal ? { goal } : {}), ...(bodyFatPct !== undefined ? { bodyFatPct } : {}) });
    if (ok) setError(null);
  };

  const hint = 'text-xs text-slate-700 dark:text-slate-300';

  return (
    <section aria-labelledby="goal-h" className={section}>
      <h2 id="goal-h" className="text-lg font-semibold">Your goal</h2>
      <form onSubmit={(e) => void submit(e)} className="space-y-3">
        <fieldset className="space-y-1">
          <legend className="text-sm font-medium">What are you aiming for?</legend>
          {GOAL_CHOICES.map((c) => (
            <label key={c.value} className="flex min-h-11 items-start gap-3 py-2">
              <input type="radio" name="goal-kind" value={c.value} checked={kind === c.value} onChange={() => setKind(c.value)} className="mt-1 h-5 w-5" />
              <span>
                <span className="block text-base">{c.label}</span>
                <span className={`block ${hint}`}>{c.hint}</span>
              </span>
            </label>
          ))}
        </fieldset>

        {offsetKind && (
          <div className="space-y-2">
            <p className="text-sm">A rate is optional. Without one, the app does not invent a {word} for you.</p>
            <div>
              <label htmlFor="goal-rate" className="block text-sm font-medium">Rate (kg a week)</label>
              <input id="goal-rate" type="number" inputMode="decimal" step="any" value={rateText} onChange={(e) => onRate(e.target.value)} className={fieldClass} />
            </div>
            <div>
              <label htmlFor="goal-kcal" className="block text-sm font-medium">{`Daily ${word} (kcal)`}</label>
              <input id="goal-kcal" type="number" inputMode="decimal" step="any" value={kcalText} onChange={(e) => onKcal(e.target.value)} className={fieldClass} />
            </div>
            {rateNum !== undefined && Number.isFinite(rateNum) && rateNum > 0 && (
              <>
                <p className="text-sm">
                  {lastEdited === 'kcal' ? dailyToRatePhrase(offsetKind, parseNumber(kcalText)) : rateToDailyPhrase(offsetKind, rateNum)}
                </p>
              </>
            )}
            <p className={hint}>
              {CONVERSION_NOTE} {`The app's own maximum is ${MAX_GOAL_RATE_KG_PER_WEEK} kg a week; that is its own choice, not a published figure.`}
            </p>
          </div>
        )}

        <div>
          <label htmlFor="goal-bf" className="block text-sm font-medium">Body fat (%, optional)</label>
          <input id="goal-bf" type="number" inputMode="decimal" step="any" value={bfText} onChange={(e) => setBfText(e.target.value)} className={fieldClass} />
          <p className={hint}>
            {`Leave it blank if you do not know it: blank means unknown, not 0 %. A figure from ${BODY_FAT_MIN} to ${BODY_FAT_MAX} % lets the app estimate your resting energy from lean mass; otherwise it uses your height, weight, age and sex.`}
          </p>
        </div>

        {error && <p role="alert" className="text-sm text-red-800 dark:text-red-300">{error}</p>}
        <button type="submit" className="min-h-12 rounded-xl bg-yolk-400 px-4 text-ink">Save goal</button>
      </form>
      <TargetSources profile={profile} reported={reported} />
    </section>
  );
}

/** Says where each saved target came from. A figure the person typed is theirs: it never carries a citation. */
function TargetSources({ profile, reported }: { profile: Profile; reported: ReportedExpenditure | undefined }) {
  const t = computeTargets(profile, new Date(), reported?.kcal);
  const { basis } = t;
  const kind = profile.goal?.kind;
  const rate = profile.goal?.rateKgPerWeek;
  const hasRate = (kind === 'lose' || kind === 'gain') && typeof rate === 'number' && Number.isFinite(rate) && rate > 0;

  const protein =
    basis.protein === 'custom'
      ? 'Protein: your own figure, not calculated by the app.'
      : basis.protein === 'efsa-pri'
        ? 'Protein: 0.83 g per kg of body weight, the population reference intake for adults from EFSA (EFSA Journal 2012;10(2):2557). It is used for people who do not exercise.'
        : kind === 'lose'
          ? 'Protein: 2.0 g per kg of body weight, the top of the 1.4 to 2.0 g per kg range in the ISSN position stand (Jager et al., 2017). The app takes the top of the range for a weight-loss goal.'
          : profile.build === 'muscular'
          ? 'Protein: 2.0 g per kg of body weight, the top of the 1.4 to 2.0 g per kg range in the ISSN position stand (Jager et al., 2017). The app takes the top of the range because you said you are muscular.'
          : 'Protein: 1.7 g per kg of body weight, within the 1.4 to 2.0 g per kg range in the ISSN position stand (Jager et al., 2017). The app chose the middle of that range.';
  // One sentence, shared with the Missing screen, that reads the resting basis and the expenditure basis together.
  const energy = energySourceSentence(basis, profile.activityLevel, reported?.days, t.isGeneric);
  // With no usable weight the targets are the general-adult basis, not the person's: attributing a cited figure to them, or a
  // goal offset, would be false. Only a figure the person typed is still theirs.
  const lines: string[] = t.isGeneric
    ? [
        'Your targets use general adult guidelines, not figures worked out for you, because no usable weight is logged. Add your weight in the weight log to personalise them.',
        ...(basis.protein === 'custom' ? [protein] : []),
        energy,
        ...(kind === 'hold'
        ? ['Your goal is to hold, so it would not move your energy target either way.']
        : kind !== undefined
          ? ['Your goal cannot move your energy target until a weight is logged.']
          : []),
      ]
    : [protein, energy, ...(profile.overrides?.fatG === undefined && profile.overrides?.carbG === undefined ? ['Fat: 30% of your energy, the app’s own choice inside EFSA’s range of 20 to 35%. Carbohydrate: what is left of your energy after protein and fat.'] : [])];
  if (t.isGeneric) return <SourceList lines={lines} open />;
  if ((basis.energy === 'mifflin' || basis.energy === 'ten-haaf') && profile.bodyFatPct !== undefined) {
    const given = Number.isFinite(profile.bodyFatPct)
      ? `The body-fat percentage stored in your profile (${profile.bodyFatPct} %) is outside ${BODY_FAT_MIN} to ${BODY_FAT_MAX} %`
      : 'The body-fat value stored in your profile is not a usable number';
    lines.push(`${given}, so it was not used and resting energy comes from ${basis.energy === 'mifflin' ? 'the Mifflin-St Jeor equation' : 'the equation for people who train a lot'}. Enter it again to correct it.`);
  }

  if (basis.energy === 'custom') {
    if (kind === 'lose' || kind === 'gain') lines.push('Your own energy figure replaces anything your goal would have set.');
    // `basis.expenditure` still records 'reported' under a typed figure, so the burn the person typed in is read and then
    // not used for the energy target. Said here for the same reason the goal line is: nothing else on the screen says it.
    if (basis.expenditure === 'reported') lines.push('Your own energy figure replaces your reported energy burn as the energy target.');
  } else if (kind === 'hold') {
    lines.push('Your goal is to hold, so your energy target stays at maintenance.');
  } else if ((kind === 'lose' || kind === 'gain') && !hasRate) {
    const proteinMoved = kind === 'lose' && basis.protein === 'issn-range';
    lines.push(
      `Choosing ${kind} without a rate ${proteinMoved ? 'puts your protein target at 2.0 g per kg. Your' : 'does not move energy: your'} energy target stays at maintenance, because the app will not invent a ${offsetWord(kind)} you did not ask for. Add a rate to set one.`,
    );
  } else if (hasRate && t.goalCapped) {
    const cap = t.goalCapped;
    const parts = ['We could not give you the rate you asked for.'];
    if (cap === 'max-rate' || cap === 'both') {
      parts.push(`The app's own maximum is ${MAX_GOAL_RATE_KG_PER_WEEK} kg a week (its own choice, not a published figure), so a faster rate is reduced to that.`);
    }
    if (cap === 'floor' || cap === 'both') {
      parts.push(`The app does not set a target below your resting energy of ${fmtAmount(t.rmrKcal)} kcal a day (its own rule, not a published figure), so the target stops there.`);
    }
    parts.push(`Your energy target is ${fmtAmount(t.energyKcal)} kcal a day.`);
    lines.push(parts.join(' '));
  } else if (hasRate) {
    // What the target actually moved by, read from the computed energy rather than recomputed from the rate.
    const n = Math.abs(t.energyKcal - computeTargets({ ...profile, goal: undefined, overrides: undefined }, new Date(), reported?.kcal).energyKcal);
    lines.push(
      kind === 'lose'
        ? `Your goal takes ${fmtAmount(n)} kcal a day off your maintenance energy. ${CONVERSION_NOTE}`
        : `Your goal adds ${fmtAmount(n)} kcal a day to your maintenance energy. ${CONVERSION_NOTE}`,
    );
  }

  // Also shown with no goal when the person typed an energy figure: that state tightens or loosens four limits,
  // and before this it was the one state that explained nothing. Keyed on `energyKcal` rather than on
  // `basis.energy === 'custom'`, which is also set by a typed resting rate that does NOT move the energy target.
  const typedEnergy = Number.isFinite(profile.overrides?.energyKcal);
  if (hasRate || typedEnergy) {
    // A typed figure for one of the derived limits is the person's own, so the "worked out as shares" sentence must not cover it.
    const typed = (k: OverridableTargetKey): boolean => Number.isFinite(profile.overrides?.[k]);
    const own = [
      typed('satFatG') ? 'saturated fat' : null,
      typed('addedSugarsG') || typed('addedSugarsIdealG') ? 'added sugars' : null,
      typed('transFatG') ? 'trans fat' : null,
      typed('fibreG') ? 'fibre' : null,
    ].filter((n): n is string => n !== null);
    const ownNote = own.length > 0 ? ` Your own figures, not worked out by the app: ${own.join(', ')}.` : '';
    lines.push(
      (typedEnergy
        ? `Saturated fat, added sugars, trans fat and fibre are worked out as shares of your energy target, which is your own figure${hasRate ? ', so your goal no longer moves them' : ''} (fibre never falls below 30 g). Sodium is a fixed amount and does not move.`
        : 'Saturated fat, added sugars, trans fat and fibre are worked out as shares of your energy target, so they move when your goal changes it (fibre never falls below 30 g). Sodium is a fixed amount and does not move.') + ownNote,
    );
  }
  // Folded away, except when it holds something the person must know: that they did not get the rate they asked for.
  return <SourceList lines={lines} open={t.goalCapped !== undefined} />;
}

function SourceList({ lines, open }: { lines: string[]; open: boolean }) {
  return (
    <details open={open} className="rounded-xl bg-slate-100 dark:bg-slate-800 px-3">
      <summary className="min-h-11 cursor-pointer py-3 text-sm font-semibold">Where your targets come from</summary>
      <ul className="space-y-1 pb-3 text-sm">
        {lines.map((l) => <li key={l}>{l}</li>)}
      </ul>
    </details>
  );
}


function WeightLog({ profile, save }: { profile: Profile; save: SaveFn }) {
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [newDate, setNewDate] = useState('');
  const [newKg, setNewKg] = useState('');
  const [note, setNote] = useState<string | null>(null);
  const log = [...profile.weightLog].sort((a, b) => (a.date < b.date ? 1 : -1));

  const setKg = async (date: string, raw: string) => {
    const kg = parseNumber(raw);
    const problem = weightProblem(kg);
    if (problem) return setNote(problem);
    const weightLog = [...profile.weightLog.filter((w) => w.date !== date), { date, kg: Math.round(kg * 10) / 10 }];
    if (await save({ ...profile, weightLog })) {
      setNote(null);
      setDrafts((d) => {
        const { [date]: _gone, ...rest } = d;
        return rest;
      });
    }
  };
  const remove = async (date: string) => {
    if (profile.weightLog.length <= 1) return;
    await save({ ...profile, weightLog: profile.weightLog.filter((w) => w.date !== date) });
  };
  const add = async (e: FormEvent) => {
    e.preventDefault();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(newDate) || newDate > localDayKey(new Date())) return setNote('Enter a date that is not in the future.');
    await setKg(newDate, newKg);
    setNewDate('');
    setNewKg('');
  };

  return (
    <section aria-labelledby="weight-log-h" className={section}>
      <h2 id="weight-log-h" className="text-lg font-semibold">Weight log</h2>
      <p className="text-sm">Your latest weight is the one used for your targets. You can correct or remove any measurement.</p>
      <ul aria-label="Weight history" className="space-y-2">
        {log.map((w) => (
          <li key={w.date} className="flex flex-wrap items-end gap-2">
            <div className="flex-1">
              <label htmlFor={`w-${w.date}`} className="block text-xs text-slate-700 dark:text-slate-300">{`Weight on ${w.date} (kg)`}</label>
              <input
                id={`w-${w.date}`}
                type="number"
                inputMode="decimal"
                value={drafts[w.date] ?? String(w.kg)}
                onChange={(e) => setDrafts((d) => ({ ...d, [w.date]: e.target.value }))}
                className={fieldClass}
              />
            </div>
            <button type="button" aria-label={`Save weight on ${w.date}`} onClick={() => void setKg(w.date, drafts[w.date] ?? String(w.kg))} className={btn}>Save</button>
            <button
              type="button"
              aria-label={`Remove weight on ${w.date}`}
              disabled={profile.weightLog.length <= 1}
              onClick={() => void remove(w.date)}
              className={`${btn} disabled:opacity-50`}
            >
              Remove
            </button>
          </li>
        ))}
      </ul>
      {profile.weightLog.length <= 1 && <p className="text-xs text-slate-700 dark:text-slate-300">The only measurement cannot be removed, because targets need a weight.</p>}
      <form onSubmit={(e) => void add(e)} className="flex flex-wrap items-end gap-2">
        <div className="flex-1">
          <label htmlFor="new-w-date" className="block text-xs text-slate-700 dark:text-slate-300">New weight date</label>
          <input id="new-w-date" type="date" value={newDate} onChange={(e) => setNewDate(e.target.value)} className={fieldClass} />
        </div>
        <div className="flex-1">
          <label htmlFor="new-w-kg" className="block text-xs text-slate-700 dark:text-slate-300">New weight (kg)</label>
          <input id="new-w-kg" type="number" inputMode="decimal" value={newKg} onChange={(e) => setNewKg(e.target.value)} className={fieldClass} />
        </div>
        <button type="submit" className={btn}>Add weight</button>
      </form>
      {note && <p role="alert" className="text-sm text-red-800 dark:text-red-300">{note}</p>}
    </section>
  );
}

function FlagList({
  profile, save, field, heading, addLabel, help,
}: {
  profile: Profile;
  save: SaveFn;
  field: 'flaggedAllergens' | 'conditions';
  heading: string;
  addLabel: string;
  help: string;
}) {
  const [draft, setDraft] = useState('');
  const items = profile[field];
  const unknown = field === 'flaggedAllergens' ? new Set(unrecognisedAllergenFlags(items).map((s) => s.toLowerCase())) : new Set<string>();
  const id = `add-${field}`;

  const add = async (e: FormEvent) => {
    e.preventDefault();
    const v = draft.trim();
    if (v === '' || items.some((x) => x.toLowerCase() === v.toLowerCase())) {
      setDraft('');
      return;
    }
    if (await save({ ...profile, [field]: [...items, v] })) setDraft('');
  };

  return (
    <section aria-labelledby={`${id}-h`} className={section}>
      <h2 id={`${id}-h`} className="text-lg font-semibold">{heading}</h2>
      <p className="text-sm">{help}</p>
      {items.length > 0 && (
        <ul className="space-y-2">
          {items.map((it) => (
            <li key={it} className="space-y-1">
              <div className="flex items-center justify-between gap-2">
                <span className="text-base">{it}</span>
                <button type="button" aria-label={`Remove ${field === 'flaggedAllergens' ? 'allergen' : 'condition'} ${it}`} onClick={() => void save({ ...profile, [field]: items.filter((x) => x !== it) })} className={btn}>
                  Remove
                </button>
              </div>
              {unknown.has(it.toLowerCase()) && (
                <p className="text-sm text-amber-900 dark:text-amber-300">
                  {`The app has no tags for “${it}”, so foods are not checked against it. Each entry you log will say it could not check this, so read labels yourself.`}
                </p>
              )}
            </li>
          ))}
        </ul>
      )}
      <form onSubmit={(e) => void add(e)} className="space-y-2">
        <label htmlFor={id} className="block text-sm font-medium">{addLabel}</label>
        <input id={id} type="text" value={draft} onChange={(e) => setDraft(e.target.value)} autoComplete="off" className={fieldClass} />
        <button type="submit" className={btn}>{addLabel}</button>
      </form>
    </section>
  );
}

function Overrides({ profile, save, reported }: { profile: Profile; save: SaveFn; reported: ReportedExpenditure | undefined }) {
  const calculated = computeTargets({ ...profile, overrides: undefined }, new Date(), reported?.kcal);
  /**
   * What the field's placeholder promises: the figure this target would take if THIS field were left empty, with every
   * other typed figure still in force. The two differ now that amendment A3 makes the five share-derived limits shares
   * of a typed energy figure — clearing the saturated-fat field with an energy figure typed gives a share of that
   * figure, not of the energy the app would have calculated, and the placeholder must say the number the person will
   * actually get. `calculated` above is still the no-overrides basis, used for whether the profile is generic.
   */
  const ifLeftEmpty = (key: OverrideKey): number => {
    const rest = { ...(profile.overrides ?? {}) };
    delete rest[key];
    return computeTargets({ ...profile, overrides: rest }, new Date(), reported?.kcal)[key];
  };
  const [vals, setVals] = useState<Record<OverrideKey, string>>(() => {
    const o = profile.overrides ?? {};
    return Object.fromEntries(OVERRIDES.map(({ key }) => [key, o[key] !== undefined ? String(o[key]) : ''])) as Record<OverrideKey, string>;
  });
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const next: NonNullable<Profile['overrides']> = { ...(profile.overrides ?? {}) };
    for (const { key, label } of OVERRIDES) {
      const raw = vals[key].trim();
      if (raw === '') {
        delete next[key];
        continue;
      }
      const n = parseNumber(raw);
      if (!Number.isFinite(n) || n <= 0) return setError(`${label} override must be a number above zero, or left empty to use the calculated figure.`);
      next[key] = n;
    }
    const { overrides: _old, ...rest } = profile;
    const ok = await save(Object.keys(next).length > 0 ? { ...rest, overrides: next } : rest);
    if (ok) setError(null);
  };

  return (
    <section aria-labelledby="overrides-h" className={section}>
      <h2 id="overrides-h" className="text-lg font-semibold">Target overrides</h2>
      <p className="text-sm">
        Targets are calculated from your body data{calculated.isGeneric ? ' (currently general adult guidelines, as the data is incomplete)' : ''}. Set a figure only if you have a reason to use a different one;
        leave a field empty to use the calculated figure.
      </p>
      <form onSubmit={(e) => void submit(e)} className="space-y-2">
        {OVERRIDES.map(({ key, label, unit }) => (
          <div key={key}>
            <label htmlFor={`ov-${key}`} className="block text-sm font-medium">{`${label} override (${unit})`}</label>
            <input
              id={`ov-${key}`}
              type="number"
              inputMode="decimal"
              value={vals[key]}
              placeholder={`Calculated: ${ifLeftEmpty(key)}`}
              onChange={(e) => setVals((v) => ({ ...v, [key]: e.target.value }))}
              className={fieldClass}
            />
          </div>
        ))}
        {error && <p role="alert" className="text-sm text-red-800 dark:text-red-300">{error}</p>}
        <button type="submit" className="min-h-12 rounded-xl bg-yolk-400 px-4 text-ink">Save overrides</button>
      </form>
    </section>
  );
}
