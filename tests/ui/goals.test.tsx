import 'fake-indexeddb/auto';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { eraseEverything, getHealthDay, getProfile, mergeHealthDays, putProfile, saveWorkouts } from '@/data/db';
import { lastNDayKeys, localDayKey } from '@/domain/dayBoundary';
import { getGoals } from '@/state/goals';
import Goals from '@/ui/screens/Goals';
import DayHealthForm from '@/ui/components/DayHealthForm';
import HealthLinkPrompt from '@/ui/components/HealthLinkPrompt';
import SamsungSource from '@/ui/components/SamsungSource';

beforeEach(eraseEverything);
afterEach(() => { cleanup(); window.location.hash = ''; });

const today = localDayKey(new Date());
const press = async (name: string | RegExp) => { const b = await screen.findByRole('button', { name }); await act(async () => { fireEvent.click(b); }); };
const fill = (label: string | RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

describe('goals', () => {
  test('with nothing set or read in, it says so and shows no invented number', async () => {
    render(<Goals />);
    expect(await screen.findByText(/No weight yet/)).toBeInTheDocument();
    expect(screen.getAllByText('None recorded')).toHaveLength(2);
    expect(screen.queryByRole('heading', { name: 'Training' })).toBeNull();
    await screen.findByLabelText('Target weight (kg)');
    fill('Target weight (kg)', '75');
    await press('Save goals');
    expect(screen.getByRole('alert')).toHaveTextContent(/Add your weight above first/);
  });

  test('a target counts from the weight on the day it was set, and says when the food targets do not follow it', async () => {
    await putProfile({ heightCm: 180, weightLog: [{ date: today, kg: 80 }], flaggedAllergens: [], conditions: [] });
    render(<Goals />);
    await screen.findByTestId('weight-goal');
    fill('Target weight (kg)', '75,5');
    fill('Workouts a week', '3');
    await press('Save goals');
    expect(getGoals()).toEqual({ weight: { targetKg: 75.5, startKg: 80, startDate: today }, workoutsPerWeek: 3 });
    expect(screen.getByTestId('weight-goal')).toHaveTextContent('4.5 kg to go');
    expect(screen.getByTestId('plan-differs')).toHaveTextContent(/profile has no weight goal/);
    expect(screen.queryByTestId('low-target')).toBeNull();
    fill('Target weight (kg)', '55');
    await press('Save goals');
    expect(screen.getByTestId('low-target')).toHaveTextContent('17.0');
  });

  test('shows training, steps and sleep that were brought in', async () => {
    const yesterday = lastNDayKeys(new Date(), 2)[0]!;
    await mergeHealthDays([{ date: yesterday, steps: 9000, sleepMinutes: 425 }, { date: today, steps: 12 }]);
    const at = new Date(Date.now() - 60_000).toISOString();
    await saveWorkouts([{ id: 'hevy:a', title: 'Leg day', startAt: at, exercises: [{ title: 'Squat', sets: [{ type: 'normal', weightKg: 100, reps: 5 }] }] }]);
    render(<Goals />);
    expect(await screen.findByText('9,000')).toBeInTheDocument();
    expect(screen.getByText('7 h 5 min')).toBeInTheDocument();
    expect(screen.getByText('100 kg × 5')).toBeInTheDocument();
    expect(screen.getByText(/Last: Leg day/)).toHaveTextContent('500 kg lifted in total');
  });
});

test('a count read before the day was over is left out of the average, and said', async () => {
  const [before, yesterday] = lastNDayKeys(new Date(), 3);
  await mergeHealthDays([{ date: before!, steps: 10_000 }, { date: yesterday!, steps: 800 }]);
  localStorage.setItem('fd.healthLink.last', new Date(`${yesterday}T09:00:00`).toISOString());
  render(<Goals />);
  expect(await screen.findByText('10,000')).toBeInTheDocument();
  expect(screen.getByText(/read before the day was over/)).toBeInTheDocument();
});

test('figures that arrive while a day is being filled in do not wipe what is typed', async () => {
  await mergeHealthDays([{ date: today, steps: 100 }]);
  const at = (n: number) => <DayHealthForm dayKey={today} profile={null} reloadToken={n} />;
  const { rerender } = render(at(0));
  fireEvent.change(await screen.findByLabelText(/^Sleep score/), { target: { value: '81' } });
  await mergeHealthDays([{ date: today, steps: 900, sleepMinutes: 420 }]);
  rerender(at(1));
  await waitFor(() => expect(screen.getByLabelText('Steps')).toHaveValue(900));
  expect(screen.getByLabelText(/^Sleep score/)).toHaveValue(81);
  await press(/Save this day/);
  await waitFor(async () => expect(await getHealthDay(today)).toEqual({ date: today, steps: 900, sleepMinutes: 420, sleepScore: 81, typed: ['sleepScore'] }));
});

describe('the Health Connect helper', () => {
  const send = (steps: number) => `#health=abcdefabcdef-123456.${btoa(JSON.stringify({ v: 1, days: [[today, steps, null]], weights: [] })).replace(/=+$/, '')}`;

  test('asks once, then takes figures in quietly', async () => {
    window.location.hash = send(100);
    render(<HealthLinkPrompt onStored={() => undefined} />);
    expect(screen.getByTestId('health-link')).toHaveTextContent(/Show your Samsung Health figures here/);
    expect(await getHealthDay(today)).toBeUndefined();
    await press('Yes');
    await waitFor(async () => expect((await getHealthDay(today))?.steps).toBe(100));
    expect(screen.queryByTestId('health-link')).toBeNull();
    await act(async () => { window.location.hash = send(250); window.dispatchEvent(new HashChangeEvent('hashchange')); });
    await waitFor(async () => expect((await getHealthDay(today))?.steps).toBe(250));
    expect(screen.queryByTestId('health-link')).toBeNull();
  });

  test('no means nothing is kept', async () => {
    window.location.hash = send(100);
    render(<HealthLinkPrompt onStored={() => undefined} />);
    await press('No');
    expect(await getHealthDay(today)).toBeUndefined();
    expect(window.location.hash).toBe('');
  });
});

test('a Samsung file is shown before anything is saved, and says what it replaces', async () => {
  const [day] = lastNDayKeys(new Date(), 3);
  await putProfile({ weightLog: [], flaggedAllergens: [], conditions: [] });
  await mergeHealthDays([{ date: day!, steps: 10, sleepScore: 66 }]);
  render(<SamsungSource onChanged={() => undefined} />);
  const type = 'com.samsung.shealth.tracker.pedometer_day_summary';
  const text = `${type},1,1\nstep_count,day_time,deviceuuid\n7000,${day} 00:00:00.000,VfS0qUERdZ,\n`;
  await act(async () => { fireEvent.change(screen.getByLabelText('Choose files'), { target: { files: [new File([text], `${type}.${today.replaceAll('-', '')}101010.csv`)] } }); });
  const preview = await screen.findByTestId('samsung-preview');
  expect(preview).toHaveTextContent(/steps: 1 day/);
  expect(preview).toHaveTextContent(/1 of these days already have a different figure/);
  expect((await getHealthDay(day!))?.steps).toBe(10);
  await act(async () => { fireEvent.click(within(preview).getByRole('button', { name: 'Save these' })); });
  await waitFor(async () => expect(await getHealthDay(day!)).toEqual({ date: day, steps: 7000, sleepScore: 66 }));
  expect((await getProfile())!.weightLog).toEqual([]);
});
