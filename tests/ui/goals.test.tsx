import 'fake-indexeddb/auto';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { eraseEverything, getHealthDay, getProfile, mergeHealthDays, putProfile, saveWorkouts } from '@/data/db';
import { lastNDayKeys, localDayKey } from '@/domain/dayBoundary';
import { getGoals } from '@/state/goals';
import { hasHelper, isPaired } from '@/state/healthLink';
import * as fileBackup from '@/state/fileBackup';
import Overview from '@/ui/screens/Overview';
import Settings from '@/ui/screens/Settings';
import WeightView from '@/ui/screens/WeightView';
import DayHealthForm from '@/ui/components/DayHealthForm';
import HealthLinkPrompt from '@/ui/components/HealthLinkPrompt';
import HealthConnectSource from '@/ui/components/HealthConnectSource';
import SamsungSource from '@/ui/components/SamsungSource';

beforeEach(eraseEverything);
afterEach(() => { cleanup(); window.location.hash = ''; });

const today = localDayKey(new Date());
const press = async (name: string | RegExp) => { const b = await screen.findByRole('button', { name }); await act(async () => { fireEvent.click(b); }); };
const fill = (label: string | RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

describe('goals', () => {
  test('with nothing set or read in, it says so and shows no invented number', async () => {
    render(<Overview />);
    expect(await screen.findByText('No weight yet')).toBeInTheDocument();
    expect(screen.getByTestId('goal-steps')).toHaveTextContent('None recorded');
    expect(screen.getByTestId('goal-workouts')).toHaveTextContent(/Connect Hevy in Settings/);
    expect(screen.queryByRole('heading', { name: 'Workouts over time' })).toBeNull();
    await screen.findByLabelText('Target weight (kg)');
    fill('Target weight (kg)', '75');
    await press('Save goals');
    expect(screen.getByRole('alert')).toHaveTextContent(/Add your weight first, under Weight/);
  });

  test('a target counts from the weight on the day it was set, and says when the food targets do not follow it', async () => {
    await putProfile({ heightCm: 180, weightLog: [{ date: today, kg: 80 }], flaggedAllergens: [], conditions: [] });
    render(<Overview />);
    await screen.findByTestId('goal-weight');
    fill('Target weight (kg)', '75,5');
    fill('Workouts a week', '3');
    await press('Save goals');
    expect(getGoals()).toEqual({ weight: { targetKg: 75.5, startKg: 80, startDate: today }, workoutsPerWeek: 3 });
    expect(screen.getByTestId('goal-weight')).toHaveTextContent('4.5 kg to go');
    expect(screen.getByTestId('goal-workouts')).toHaveTextContent('0 of 3');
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
    render(<Overview />);
    await waitFor(() => expect(screen.getByTestId('goal-steps')).toHaveTextContent('9,000'));
    expect(screen.getByText('7 h 5 min')).toBeInTheDocument();
    expect(screen.getByText('100 kg × 5')).toBeInTheDocument();
    expect(screen.getByText(/Last: Leg day/)).toHaveTextContent('500 kg lifted in total');
  });
});

test('a count read before the day was over is left out of the average, and said', async () => {
  const [before, yesterday] = lastNDayKeys(new Date(), 3);
  await mergeHealthDays([{ date: before!, steps: 10_000 }, { date: yesterday!, steps: 800 }]);
  localStorage.setItem('fd.healthLink.last', new Date(`${yesterday}T09:00:00`).toISOString());
  render(<Overview />);
  await waitFor(() => expect(screen.getByTestId('goal-steps')).toHaveTextContent('10,000'));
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

test('the weight page says how far the target is, and the links lead where they say', async () => {
  await putProfile({ heightCm: 180, weightLog: [{ date: today, kg: 79 }], flaggedAllergens: [], conditions: [] });
  localStorage.setItem('fd.goals', JSON.stringify({ weight: { targetKg: 75, startKg: 80, startDate: today } }));
  render(<WeightView />);
  expect(await screen.findByTestId('weight-goal')).toHaveTextContent('4.0 kg to go');
  cleanup();
  const onWeight = vi.fn();
  const onConnect = vi.fn();
  render(<Overview onWeight={onWeight} onConnect={onConnect} />);
  await press('Weigh in');
  await press(/Connect Hevy/);
  expect(onWeight).toHaveBeenCalledTimes(1);
  expect(onConnect).toHaveBeenCalledTimes(1);
});

test('reconnecting forgets the app that was connected, keeps the figures, and the next one is asked about', async () => {
  await mergeHealthDays([{ date: today, steps: 100 }]);
  localStorage.setItem('fd.healthLink.paired', 'abcdefabcdef-123456');
  localStorage.setItem('fd.healthLink.last', new Date().toISOString());
  render(<HealthConnectSource />);
  expect(screen.getByText(/^Connected\. Last read/)).toBeInTheDocument();
  await press('Reconnect');
  expect(hasHelper()).toBe(false);
  expect(isPaired('abcdefabcdef-123456')).toBe(false);
  expect(screen.getByRole('status')).toHaveTextContent(/Ready to connect again\. Last read/);
  expect((await getHealthDay(today))?.steps).toBe(100);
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

test('the Settings card says connected as soon as the question is answered, without leaving the page', async () => {
  const Both = () => { const [, again] = useState(0); return <><HealthLinkPrompt onStored={() => again((n) => n + 1)} /><HealthConnectSource /></>; };
  render(<Both />);
  expect(screen.getByText(/^Not connected yet/)).toBeInTheDocument();
  await act(async () => {
    window.location.hash = `#health=abcdefabcdef-123456.${btoa(JSON.stringify({ v: 1, days: [[today, 100, null]], weights: [] })).replace(/=+$/, '')}`;
    window.dispatchEvent(new HashChangeEvent('hashchange'));
  });
  await press('Yes');
  expect(await screen.findByText(/^Connected\. Last read/)).toBeInTheDocument();
});

test('the last workout shows even when nothing at all was recorded in the chosen days', async () => {
  await saveWorkouts([{ id: 'hevy:b', title: 'Push day', startAt: new Date(Date.now() - 20 * 864e5).toISOString(), exercises: [] }]);
  render(<Overview />);
  expect(await screen.findByText(/Nothing recorded in the 7 days/)).toBeInTheDocument();
  expect(screen.getByText(/Last: Push day/)).toBeInTheDocument();
});

test('a backup that has stopped opens its closed section in Settings and says so on it', async () => {
  vi.spyOn(fileBackup, 'backupStatus').mockResolvedValue({ kind: 'blocked', name: 'diary.json', lastWrittenAt: null });
  render(<Settings />);
  const says = await screen.findByText('The automatic backup is not running');
  expect(says.closest('details')).toHaveAttribute('open');
  vi.restoreAllMocks();
});
