import 'fake-indexeddb/auto';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { useEffect, useState } from 'react';
import { addEntry, entriesBetween, eraseEverything, getProfile, putHealthDay, putProfile } from '@/data/db';
import { lastNDayKeys, localDayKey, localDayRange } from '@/domain/dayBoundary';
import { computeTargets } from '@/domain/targets';
import type { Rule } from '@/rules/types';
import type { DatasetFood } from '@/types/food';
import { defaultDeps, useEntryFlow, type FlowDeps } from '@/state/useEntryFlow';
import ProfileSettings from '@/ui/screens/ProfileSettings';
import type { DiaryEntry } from '@/types/diary';
import type { ClassificationFlags } from '@/types/nutrients';
import type { Profile } from '@/types/profile';
import { loadReportedEnergy } from '@/data/reportedEnergy';
import type { ReportedExpenditure } from '@/domain/expenditure';
import { dayTotals } from '@/domain/totals';
import DayFigures from '@/ui/components/DayFigures';
import { ownerProfile } from '../fixtures/profile';

beforeEach(async () => {
  await eraseEverything();
});
afterEach(cleanup);

const flags: ClassificationFlags = {
  processedMeat: false, redMeat: false, sweetDrink: false, alcohol: false, novaGroup: 1,
  refinedGrain: false, vegetable: false, fruit: false, legume: false, oilyFish: false,
};

async function seedEntry(over: Partial<DiaryEntry> = {}): Promise<void> {
  await addEntry({
    id: globalThis.crypto.randomUUID(),
    at: new Date().toISOString(),
    rawText: 'a meal',
    resolution: 'local',
    items: [{ source: 'dataset', foodId: 'x', grams: 100, classification: flags }],
    nutrients: { energyKcal: 500, proteinG: 20, fibreG: 5 },
    coverage: { energyKcal: 'known', proteinG: 'known', fibreG: 'known' },
    classification: flags,
    fped: { vegCupEq: 0, fruitCupEq: 0, wholeGrainOzEq: 0 },
    warningsShown: [],
    userAction: 'added',
    state: 'active',
    ...over,
  });
}

/** The day's figures, loaded the way the diary loads them. */
function Shown() {
  const [got, setGot] = useState<{ entries: DiaryEntry[]; profile: Profile | null; reported: ReportedExpenditure | undefined } | null>(null);
  useEffect(() => {
    const { fromISO, toISO } = localDayRange(localDayKey(new Date()));
    void Promise.all([entriesBetween(fromISO, toISO), getProfile(), loadReportedEnergy(new Date())]).then(([entries, profile, reported]) => setGot({ entries, profile, reported }));
  }, []);
  if (!got) return null;
  return (
    <DayFigures
      totals={dayTotals(got.entries, localDayKey(new Date()))}
      targets={computeTargets(got.profile, new Date(), got.reported?.kcal)}
      {...(got.profile?.activityLevel ? { activityLevel: got.profile.activityLevel } : {})}
      {...(got.reported?.days !== undefined ? { reportedDays: got.reported.days } : {})}
      emptyText="Nothing logged."
    />
  );
}

describe('a figure that is only partly known', () => {
  test('a partially covered nutrient shows a floor, not a clean total', async () => {
    await seedEntry({ nutrients: { energyKcal: 200, addedSugarsG: 10 }, coverage: { energyKcal: 'known', addedSugarsG: 'known' } });
    await seedEntry({ nutrients: { energyKcal: 300 }, coverage: { energyKcal: 'known' } });
    render(<Shown />);
    const bar = await screen.findByTestId('bar-addedSugarsG');
    expect(within(bar).getByText(/at least 10 g/i)).toBeInTheDocument();
  });

  test('the floor shows even when the unknown entry has no energy figure (share reads 1.0)', async () => {
    await seedEntry({ nutrients: { energyKcal: 200, addedSugarsG: 10 }, coverage: { energyKcal: 'known', addedSugarsG: 'known' } });
    await seedEntry({ nutrients: { proteinG: 5 }, coverage: { proteinG: 'known' } });
    render(<Shown />);
    const bar = await screen.findByTestId('bar-addedSugarsG');
    expect(within(bar).getByText(/at least 10 g/i)).toBeInTheDocument();
  });

  test('a nutrient nobody knew today has no figure at all', async () => {
    await seedEntry({ nutrients: { energyKcal: 200 }, coverage: { energyKcal: 'known' } });
    render(<Shown />);
    const bar = await screen.findByTestId('bar-sodiumMg');
    expect(within(bar).getByText(/no sodium data/i)).toBeInTheDocument();
  });

  test('a fully known total is a plain figure with the target marked', async () => {
    await seedEntry();
    render(<Shown />);
    const bar = await screen.findByTestId('bar-proteinG');
    expect(within(bar).getByText(/^20 g$/)).toBeInTheDocument();
    expect(within(bar).queryByText(/at least/i)).not.toBeInTheDocument();
    expect(within(bar).getByRole('progressbar')).toBeInTheDocument();
  });
});

describe('the energy and fibre targets are labelled as the app\'s own', () => {
  test('the screen says the energy and fibre targets are not a published recommendation, and names the sources of the protein targets', async () => {
    await putProfile(ownerProfile);
    render(<Shown />);
    const note = await screen.findByTestId('own-targets-note');
    expect(note.textContent).toMatch(/own working figures[^.]*not a published recommendation/i);
    expect(note.textContent).toMatch(/WHO advises at least 25 g of fibre/i);
    expect(note.textContent).toMatch(/Any goal offset is added to the energy target/);
    expect(note.textContent).toMatch(/goal offset and the fibre rule are this app.s own working figures/i);
    expect(note.textContent).toMatch(/EFSA[^.]*0\.83 g/);
    expect(note.textContent).toMatch(/International Society of Sports Nutrition[^.]*1\.4 to 2\.0 g/);
    expect(note.textContent).toMatch(/this app uses the middle, 1\.7 g, and the top, 2\.0 g, when your goal is to lose weight/);
    expect(note.textContent).not.toMatch(/1\.2 g/);
  });
});

describe('for general targets the screen accounts for the energy figure and claims no goal offset', () => {
  test('a profile with no usable weight names the equation and the activity factor, and never says an offset is applied', async () => {
    await putProfile({ ...ownerProfile, weightLog: [], goal: { kind: 'lose', rateKgPerWeek: 0.5 } });
    render(<Shown />);
    const source = (await screen.findByTestId('energy-source')).textContent ?? '';
    expect(source).toMatch(/Mifflin-St Jeor equation/);
    expect(source).toMatch(/light activity factor of 1\.375 \(this app.s own working figure/);
    expect(source).not.toMatch(/offset|goal/i);
    const note = screen.getByTestId('own-targets-note').textContent ?? '';
    expect(note).toMatch(/activity factor and the fibre rule are this app.s own working figures/i);
    expect(note).not.toMatch(/goal offset/i);
    expect(screen.getByText(/general adult guidelines until your profile is set up/i)).toBeTruthy();
  });

  test('Settings says the same sentence for the same general targets', async () => {
    await putProfile({ ...ownerProfile, weightLog: [], goal: { kind: 'lose', rateKgPerWeek: 0.5 } });
    render(<Shown />);
    const onScreen = (await screen.findByTestId('energy-source')).textContent;
    cleanup();
    render(<ProfileSettings />);
    const line = await screen.findByText(/^Energy:/);
    expect(line.textContent).toBe(onScreen);
  });
});

describe('a ceiling is never framed as a target, and a floor below the target is shown', () => {
  const fullDay = {
    nutrients: { energyKcal: 500, proteinG: 20, fibreG: 5, sodiumMg: 800, satFatG: 5, addedSugarsG: 10 },
    coverage: { energyKcal: 'known', proteinG: 'known', fibreG: 'known', sodiumMg: 'known', satFatG: 'known', addedSugarsG: 'known' },
  } as const;

  test('no ceiling on the screen is described as a target', async () => {
    await putProfile({ ...ownerProfile, activityLevel: 'moderate' });
    await seedEntry({ nutrients: { ...fullDay.nutrients }, coverage: { ...fullDay.coverage } });
    render(<Shown />);
    for (const key of ['sodiumMg', 'satFatG', 'addedSugarsG'] as const) {
      const bar = await screen.findByTestId(`bar-${key}`);
      expect(bar.textContent).toMatch(/limit \d/i);
      expect(bar.textContent).not.toMatch(/target/i);
      expect(bar.getAttribute('aria-label') ?? '').not.toMatch(/target/i);
      expect(within(bar).getByRole('progressbar').getAttribute('aria-label')).not.toMatch(/target/i);
      expect(within(bar).getByRole('progressbar').getAttribute('aria-valuetext')).not.toMatch(/target/i);
    }
  });

  test('protein shows the EFSA floor as a second mark below its target, labelled as the EFSA reference intake', async () => {
    await putProfile({ ...ownerProfile, activityLevel: 'moderate' }); // 80 kg: target 1.7 g/kg = 136 g, floor 0.83 g/kg = 66 g
    await seedEntry({ nutrients: { ...fullDay.nutrients }, coverage: { ...fullDay.coverage } });
    render(<Shown />);
    const bar = await screen.findByTestId('bar-proteinG');
    expect(bar.querySelector('[data-mark="second"]')).not.toBeNull();
    expect(bar.textContent).toMatch(/EFSA reference intake for adults, 0\.83 g per kg: 66 g/);
    expect(bar.textContent).toMatch(/target 136 g/);
  });

  test('added sugars shows WHO\'s stricter conditional figure as a second mark, not as another limit', async () => {
    await putProfile({ ...ownerProfile, activityLevel: 'moderate' });
    await seedEntry({ nutrients: { ...fullDay.nutrients }, coverage: { ...fullDay.coverage } });
    render(<Shown />);
    const bar = await screen.findByTestId('bar-addedSugarsG');
    expect(bar.querySelector('[data-mark="second"]')).not.toBeNull();
    expect(bar.textContent).toMatch(/WHO's stricter, conditional advice, 5% of energy: \d+ g/);
    expect(bar.textContent).toMatch(/limit \d+ g/);
    expect(bar.textContent).not.toMatch(/target/i);
  });

  test('no second mark is drawn when the floor equals the target (a person who does not exercise)', async () => {
    await putProfile({ ...ownerProfile, activityLevel: 'sedentary' });
    await seedEntry({ nutrients: { ...fullDay.nutrients }, coverage: { ...fullDay.coverage } });
    render(<Shown />);
    const bar = await screen.findByTestId('bar-proteinG');
    expect(bar.querySelector('[data-mark="second"]')).toBeNull();
  });

  test('no second mark when an overridden protein target sits within a gram of the floor', async () => {
    await putProfile({ ...ownerProfile, activityLevel: 'moderate', overrides: { proteinG: 67 } }); // floor is 66 g
    await seedEntry({ nutrients: { ...fullDay.nutrients }, coverage: { ...fullDay.coverage } });
    render(<Shown />);
    const bar = await screen.findByTestId('bar-proteinG');
    expect(bar.textContent).toMatch(/target 67 g/);
    expect(bar.querySelector('[data-mark="second"]')).toBeNull();
  });
});

describe('the screens and the warning engine agree about the energy figure', () => {
  async function seedBurn(kcal: number, count: number) {
    const t = new Date();
    const keys = lastNDayKeys(new Date(t.getFullYear(), t.getMonth(), t.getDate() - 1, 12), 7).reverse();
    for (const date of keys.slice(0, count)) await putHealthDay({ date, energyBurnedKcal: kcal });
  }

  /** The energy target the rules receive through useEntryFlow's path, captured by a rule that stays silent. */
  async function targetSeenByRules(): Promise<number> {
    const seen: number[] = [];
    const probe: Rule = {
      id: 'probe', title: 'Probe', category: 'nutrition', level: (ctx) => { seen.push(ctx.targets.energyKcal); return null; },
      concern: 'c', cause: 'c', horizon: 'both', portionNote: () => '', requiresNutrients: [], scope: 'entry',
      evidence: { strength: 'strong', body: 'B', summary: 's', isAssociational: false, citation: { title: 't', publisher: 'B', year: 2020, url: 'https://example.org', conclusion: 'c' } },
    };
    const food: DatasetFood = {
      id: 'apple', name: 'apple', synonyms: [], per100g: { energyKcal: 52 }, portions: [{ label: 'one', grams: 100 }], allergens: [],
      classification: { ...flags, fruit: true },
    };
    const deps: FlowDeps = {
      ...defaultDeps, rules: [probe], loadData: async () => undefined, isDataReady: () => true,
      lookup: { search: (q) => (q.includes('apple') ? [{ source: 'dataset' as const, food, score: 0.03 }] : []), get: (_s, id) => (id === 'apple' ? food : undefined) },
    };
    function Harness() {
      const flow = useEntryFlow(deps);
      return <button onClick={() => void flow.submit('an apple')}>go</button>;
    }
    render(<Harness />);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'go' })); });
    await waitFor(() => expect(seen.length).toBeGreaterThan(0));
    cleanup();
    return seen[0]!;
  }

  test('the warning engine sees the same energy target the screen shows', async () => {
    await putProfile(ownerProfile);
    await seedBurn(3000, 5);
    const reported = computeTargets(ownerProfile, new Date(), 3000).energyKcal;
    expect(reported).not.toBe(computeTargets(ownerProfile, new Date()).energyKcal);

    expect(await targetSeenByRules()).toBe(reported);

    render(<Shown />);
    // The energy bar's own mark, not the figure appearing somewhere on the page: it is the thing drawn against.
    const bar = await screen.findByTestId('bar-energyKcal');
    const formula = computeTargets(ownerProfile, new Date()).energyKcal;
    expect(within(bar).getByText(`goal ${reported.toLocaleString('en-US')} kcal`)).toBeInTheDocument();
    expect(within(bar).queryByText(`goal ${formula.toLocaleString('en-US')} kcal`)).toBeNull();
  });

  test('with too few reported days the rules fall back to the formula figure', async () => {
    await putProfile(ownerProfile);
    await seedBurn(3000, 3);
    expect(await targetSeenByRules()).toBe(computeTargets(ownerProfile, new Date()).energyKcal);
  });

  test('a raw figure no day produces reaches neither the rules nor the screen', async () => {
    await putProfile(ownerProfile);
    await seedBurn(1e308, 7);
    expect(await targetSeenByRules()).toBe(computeTargets(ownerProfile, new Date()).energyKcal);
  });

  // Findings 1-3: the note keys on what produced the figure, not on whether the profile is generic.
  describe('the own-figures note credits only what produced the figures on screen', () => {
    test('a typed energy figure claims no goal offset, because the goal moves it by nothing', async () => {
      await putProfile({ ...ownerProfile, goal: { kind: 'lose', rateKgPerWeek: 0.5 }, overrides: { energyKcal: 2000 } });
      await seedEntry();
      render(<Shown />);
      const note = (await screen.findByTestId('own-targets-note')).textContent ?? '';
      expect(note).not.toMatch(/goal offset/i);
      // Nothing in the note claims anything was added to, or worked out from, the energy target: the person set it.
      expect(note).not.toMatch(/energy target/i);
      // The energy sentence and the note now give one account: the figure is the person's own, and nothing moved it.
      expect((screen.getByTestId('energy-source')).textContent).toBe('Energy: your own figure, not calculated by the app.');
    });

    /**
     * Amendment A3 (2026-11-17). The share-derived limits are now shares of the energy target shown, so a typed figure
     * of 2,000 gives a saturated-fat limit of 22 g whether or not a goal is set. The clause that used to say which other
     * energy they came from is gone with the mismatch it described, and the activity factor is no longer credited here:
     * it reached the energy target, the person replaced that, and nothing else on the screen came through it.
     *
     * The goal is on in the first case on purpose. It is the state the owner saw: the limits were shares of the
     * goal-adjusted 1,863 (21 g) while the screen said the target was his own 2,000.
     */
    test('a typed energy figure with a goal gives limits that are shares of it, not of the goal-adjusted figure', async () => {
      await putProfile({ ...ownerProfile, goal: { kind: 'lose', rateKgPerWeek: 0.5 }, overrides: { energyKcal: 2000 } });
      await seedEntry();
      render(<Shown />);
      const note = (await screen.findByTestId('own-targets-note')).textContent ?? '';
      // The limit the person actually reads: a share of their own 2,000, not of the goal-adjusted 1,863 (21 g).
      expect(within(await screen.findByTestId('bar-satFatG')).getByText('limit 22 g')).toBeInTheDocument();
      // Nothing says which other energy the limits came from, because they came from the one on screen.
      expect(note).not.toMatch(/saturated fat, added sugars, trans fat and fibre limits/i);
      // The factor produced nothing left on screen, so crediting it would be an orphaned credit.
      expect(note).not.toMatch(/activity factor/i);
      expect(note).toMatch(/The fibre rule is this app.s own working figure, not a published recommendation\./);
      // Never a claim that something moved the energy target: the person set it.
      expect(note).not.toMatch(/energy target/i);
      expect((screen.getByTestId('energy-source')).textContent).toBe('Energy: your own figure, not calculated by the app.');
    });

    test('a typed energy figure with no goal gives the same limit, because the same figure is shown', async () => {
      await putProfile({ ...ownerProfile, overrides: { energyKcal: 2000 } });
      await seedEntry();
      render(<Shown />);
      const note = (await screen.findByTestId('own-targets-note')).textContent ?? '';
      // The calculated energy here is the 2,413 maintenance, which would give 27 g. The typed figure gives 22 g, and
      // the goal case above gives 22 g too: where the energy came from no longer changes how the limits relate to it.
      expect(within(await screen.findByTestId('bar-satFatG')).getByText('limit 22 g')).toBeInTheDocument();
      expect(note).not.toMatch(/activity factor/i);
      expect(note).toMatch(/The fibre rule is this app.s own working figure, not a published recommendation\./);
    });

    test('a typed energy figure with a reported burn credits no activity factor, because none was used', async () => {
      await putProfile({ ...ownerProfile, overrides: { energyKcal: 2000 } });
      await seedBurn(3000, 5);
      await seedEntry();
      render(<Shown />);
      const note = (await screen.findByTestId('own-targets-note')).textContent ?? '';
      expect(note).not.toMatch(/activity factor/i);
      // The clause is withheld here too: the energy behind these limits is the mean of burn figures the person reported
      // themselves, so "the energy the app calculated rather than from your own figure" would deny them their own figure.
      expect(note).not.toMatch(/saturated fat, added sugars, trans fat and fibre limits/i);
      expect(note).toMatch(/The fibre rule is this app.s own working figure, not a published recommendation\./);
    });

    test('a reported burn does not credit an activity factor, which it replaced', async () => {
      await putProfile(ownerProfile);
      await seedBurn(3000, 5);
      await seedEntry();
      render(<Shown />);
      const note = (await screen.findByTestId('own-targets-note')).textContent ?? '';
      expect(note).not.toMatch(/activity factor/i);
      expect(note).toMatch(/The goal offset and the fibre rule are this app.s own working figures/);
      expect((screen.getByTestId('energy-source')).textContent).toMatch(/used in place of an activity level/);
    });

    test('a formula figure still credits the one factor the sentence above it names', async () => {
      await putProfile(ownerProfile);
      await seedEntry();
      render(<Shown />);
      const note = (await screen.findByTestId('own-targets-note')).textContent ?? '';
      expect(note).toMatch(/The activity factor, the goal offset and the fibre rule are this app.s own working figures/);
      expect(note).not.toMatch(/activity factors/i);
    });
  });

  test('the screen and Settings say the same sentence about the energy source', async () => {
    await putProfile(ownerProfile);
    await seedBurn(3000, 5);
    render(<Shown />);
    const onScreen = (await screen.findByTestId('energy-source')).textContent;
    cleanup();
    render(<ProfileSettings />);
    const line = await screen.findByText(/^Energy:/);
    expect(onScreen).toBe(line.textContent);
    expect(onScreen).toMatch(/5 of the last 7 days/);
  });

  // Finding 5's clause is in the shared wording module, so it must be byte-identical on both screens like the rest of it.
  test('the two screens say the same thing while the burn is still being collected', async () => {
    await putProfile(ownerProfile);
    await seedBurn(3000, 2);
    render(<Shown />);
    const onScreen = (await screen.findByTestId('energy-source')).textContent;
    expect(onScreen).toContain('once 4 of the last 7 days, ending yesterday, carry a figure; 2 do so far.');
    cleanup();
    render(<ProfileSettings />);
    const line = await screen.findByText(/^Energy:/);
    expect(onScreen).toBe(line.textContent);
  });
});
