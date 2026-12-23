import 'fake-indexeddb/auto';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { eraseEverything, getProfile, lsKey, mergeHealthDays, putActivities, putProfile, saveWorkouts } from '@/data/db';
import { lastNDayKeys, localDayKey } from '@/domain/dayBoundary';
import { workoutFromApi } from '@/domain/hevy';
import type { Workout } from '@/types/health';
import Diary from '@/ui/screens/Diary';
import HealthProfile from '@/ui/screens/HealthProfile';
import Overview from '@/ui/screens/Overview';
import { ownerProfile } from '../fixtures/profile';

const keys = lastNDayKeys(new Date(), 70);
const back = (n: number) => keys[keys.length - 1 - n]!;
const at = (day: string, time: string) => new Date(`${day}T${time}`).toISOString();
const push = (id: string, day: string, kg: number): Workout => ({ id, title: 'Push day', startAt: at(day, '18:00:00'), endAt: at(day, '19:00:00'), exercises: [{ title: 'Bench Press', sets: [{ type: 'normal', weightKg: kg, reps: 5 }, { type: 'normal', weightKg: kg, reps: 5 }] }] });
const press = async (name: string | RegExp) => { const b = await screen.findByRole('button', { name }); await act(async () => { fireEvent.click(b); }); };
const goTo = (day: string) => {
  const [y, m, d] = day.split('-').map(Number);
  const label = new Date(y!, m! - 1, d!).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric' });
  fireEvent.click(within(screen.getByRole('navigation', { name: 'Days' })).getByRole('button', { name: new RegExp(`^${label}`) }));
};

beforeEach(eraseEverything);
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('the first page', () => {
  test('shows today’s workout with its time, total weight and record, and never one from another day', async () => {
    await saveWorkouts([push('old', back(4), 80), push('new', back(0), 85), push('yesterday', back(1), 70)]);
    render(<Diary />);
    const row = await screen.findByTestId('workout');
    expect(row).toHaveTextContent('18:00, 60 min, 2 sets, 850 kg lifted');
    expect(within(row).getByTestId('records')).toHaveTextContent('New record: Bench Press 85 kg × 5, was 80');
    goTo(back(2));
    await waitFor(() => expect(screen.queryByTestId('workout')).toBeNull());
    goTo(back(1));
    expect(await screen.findByTestId('workout')).toHaveTextContent('700 kg lifted');
    expect(screen.queryByTestId('records')).toBeNull();
  });

  test('another day takes nothing from today, and the way back stands where the title was', async () => {
    await mergeHealthDays([{ date: back(0), steps: 1111 }, { date: back(1), steps: 2222, sleepMinutes: 450, bedAt: 690, wakeAt: 440, deepMinutes: 90, lightMinutes: 240, remMinutes: 120, awakeMinutes: 20 }]);
    render(<Diary />);
    await screen.findByText('1,111');
    expect(screen.queryByTestId('sleep')).toBeNull();
    const line = screen.getByLabelText('Go to a day').parentElement!.parentElement!;
    expect(within(line).getByRole('heading', { name: 'Diary' })).not.toHaveClass('sr-only');
    goTo(back(1));
    await screen.findByText('2,222');
    expect(screen.queryByText('1,111')).toBeNull();
    // The way back is on the line of the date, first, where the title stood.
    expect(line).toContainElement(screen.getByLabelText('Go to a day'));
    expect(within(line).getAllByRole('button')[0]).toHaveTextContent('Today');
    expect(within(line).getByRole('heading', { name: 'Diary' })).toHaveClass('sr-only');
    const sleep = screen.getByTestId('sleep');
    expect(sleep).toHaveTextContent('23:30 to 07:20');
    for (const s of ['Deep1 h 30 m', 'Light4 h', 'REM2 h', 'Awake20 m']) expect(sleep).toHaveTextContent(s);
    await press('Today');
    await screen.findByText('1,111');
  });

  test('nothing asks to type sleep, steps, energy or hunger', async () => {
    render(<Diary />);
    await screen.findByLabelText('Go to a day');
    await waitFor(() => expect(screen.queryByText('Loading…')).toBeNull());
    expect(screen.queryByText(/hunger/i)).toBeNull();
    expect(screen.queryByLabelText(/sleep score|^steps|energy burned/i, { selector: 'input' })).toBeNull();
  });
});

test('a Hevy workout belongs to the day it began here, not the day it was written down or the day in another zone', () => {
  const api = (start: string) => workoutFromApi({ id: '1', title: 'x', start_time: start, end_time: start, created_at: '2026-12-24T10:00:00Z', updated_at: '2026-12-24T10:00:00Z', exercises: [] })!;
  for (const t of ['2026-12-20T23:30:00Z', '2026-12-20T23:30:00+00:00', '2026-12-20T23:30:00', '2026-12-21T00:30:00+01:00']) {
    expect(new Date(api(t).startAt).toISOString()).toBe('2026-12-20T23:30:00.000Z');
    expect(localDayKey(new Date(api(t).startAt))).toBe(localDayKey(new Date('2026-12-20T23:30:00Z')));
  }
});

test('the question about muscle comes with regular training, says what changes, and is asked once', async () => {
  const profile = { ...ownerProfile };
  delete (profile as { build?: unknown }).build;
  await putProfile(profile);
  await saveWorkouts(Array.from({ length: 9 }, (_, i) => push(`w${i}`, back(i * 3), 60)));
  const { unmount } = render(<Diary />);
  expect(await screen.findByTestId('build-prompt')).toHaveTextContent(/9 workouts in the last four weeks/);
  await press('Yes, adjust my targets');
  await waitFor(async () => expect((await getProfile())!.build).toBe('muscular'));
  expect(screen.queryByTestId('build-prompt')).toBeNull();
  unmount();
  render(<Diary />);
  await screen.findByTestId('workout');
  expect(screen.queryByTestId('build-prompt')).toBeNull();
});

test('each period is held against the one before it, and too little to compare is said', async () => {
  await mergeHealthDays(keys.slice(0, -1).map((date, i) => ({ date, steps: i >= keys.length - 8 ? 9000 : 6000, ...(i >= keys.length - 8 ? { sleepMinutes: 450 } : {}) })));
  render(<Overview />);
  const steps = await screen.findByTestId('versus-steps');
  expect(steps).toHaveTextContent('9,000 steps');
  expect(steps).toHaveTextContent('3,000 steps more than the 7 days before');
  expect(screen.getByTestId('versus-sleepMinutes')).toHaveTextContent('too little known of the 7 days before');
  await press('30 days');
  await waitFor(() => expect(screen.getByTestId('versus-steps')).toHaveTextContent('700 steps more than the 30 days before'));
});

describe('the health profile', () => {
  test('with nothing known it says what is missing and shows no invented figure', async () => {
    render(<HealthProfile />);
    expect(await screen.findByTestId('profile-score')).toHaveTextContent('No finished day with food in it');
    expect(screen.getByTestId('profile-missing')).toHaveTextContent('Heart rate, from your watch through Samsung Health');
    expect(screen.queryByTestId('profile-heart')).toBeNull();
    expect(screen.queryByTestId('profile-sleep')).toBeNull();
  });
  test('body, heart, sleep and movement from what was read in, and the waist can be added', async () => {
    await putProfile({ ...ownerProfile, build: 'muscular', heightCm: 180, weightLog: [{ date: back(0), kg: 90 }] });
    await mergeHealthDays(keys.slice(0, -1).map((date, i) => ({ date, steps: 8000, sleepMinutes: 400, bedAt: 690, wakeAt: 420, restingHr: i < 41 ? 60 : 55, systolic: 118, diastolic: 68 })));
    await putActivities([{ id: 'a', type: 79, startAt: at(back(1), '18:00:00'), endAt: at(back(1), '19:00:00') }]);
    render(<HealthProfile />);
    const body = await screen.findByTestId('profile-body');
    expect(body).toHaveTextContent('BMI27.8');
    expect(body).toHaveTextContent('BMI counts muscle as if it were fat');
    expect(screen.getByTestId('profile-heart')).toHaveTextContent('Resting heart rate55 a minute5 lower than the four weeks before');
    expect(screen.getByTestId('profile-heart')).toHaveTextContent('118 / 68Not elevated');
    expect(screen.getByTestId('profile-sleep')).toHaveTextContent('Usual night23:30 to 07:00');
    expect(screen.getByTestId('profile-movement')).toHaveTextContent('Steps a day8,000');
    fireEvent.change(screen.getByLabelText(/^Waist/), { target: { value: '900' } });
    await press('Save waist');
    expect(await screen.findByRole('alert')).toHaveTextContent('between 40 and 250');
    fireEvent.change(screen.getByLabelText(/^Waist/), { target: { value: '86,4' } });
    await press('Save waist');
    await waitFor(() => expect(screen.getByTestId('profile-body')).toHaveTextContent('Waist against height0.4886.4 cm: healthy'));
    expect((await getProfile())!.waistCm).toBe(86.4);
  });
});

test('the fold with every vitamin and mineral stays the way it was left', async () => {
  render(<Diary />);
  const fold = await screen.findByTestId('all-nutrients');
  fireEvent.click(within(fold).getByText(/^All macros, vitamins and minerals/));
  await waitFor(() => expect(fold).toHaveTextContent('Zinc'));
  for (const x of ['Carbohydrate', 'Fat', 'Fibre', 'Sodium', 'Vitamin A', 'Vitamin B1', 'Vitamin B2', 'Vitamin B3', 'Vitamin B6', 'Vitamin B12', 'Vitamin C', 'Vitamin D', 'Vitamin E', 'Vitamin K', 'Folate', 'Calcium', 'Iron', 'Magnesium', 'Potassium', 'Phosphorus', 'Selenium', 'Copper', 'Omega-3']) expect(fold).toHaveTextContent(new RegExp(x, 'i'));
  expect(localStorage.getItem(lsKey('allNutrients.open'))).toBe('1');
});
