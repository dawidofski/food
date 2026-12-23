import type { Finding, Side, Thing, Unit } from '@/domain/findings';
import { fmtAmount } from '@/ui/components/NutrientBar';
import { hoursText } from '@/ui/format';

/** A figure of one of the compared things, in words. */
export function sayValue(v: number, unit: Unit): string {
  switch (unit) {
    case 'kcal': return `${fmtAmount(v)} kcal`;
    case 'g': return `${fmtAmount(v)} g`;
    case 'mg': return `${fmtAmount(v)} mg`;
    case 'minutes': return hoursText(v);
    case 'clock': { const m = Math.round(v * 60); return `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`; }
    case 'count': return v.toFixed(1);
    case 'steps': return `${fmtAmount(v)} steps`;
    case 'bpm': return `${v.toFixed(1)} beats a minute`;
    case 'ms': return `${fmtAmount(v)} ms`;
    case 'points': return `${Math.round(v)} of 100`;
    case 'percent': return `${Math.round(v)}% of your usual`;
    case 'share': return `${Math.round(v * 100)}% of days`;
    // The food data counts cup equivalents; about 130 g each.
    case 'cups': return `about ${Math.round((v * 130) / 10) * 10} g`;
    case 'kg': return `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v).toFixed(1)} kg`;
  }
}

type Lag = Finding['lag'];

/** "After short nights", "On days with alcohol", "The day after you train". */
export function when(x: Thing, high: boolean, lag: Lag, y: Thing): string {
  if (lag === 'week') return `In weeks you ${x.id === 'trained' ? (high ? 'train more' : 'train less') : high ? x.more : x.less}`;
  const said = high ? x.high : x.low;
  const night = y.group === 'night';
  if (x.group === 'night') return `${night ? 'On' : 'After'} ${said}`;
  if (x.group === 'weekend') return lag === 1 ? `After ${high ? 'Saturdays and Sundays' : 'weekdays'}` : high ? 'At the weekend' : 'On weekdays';
  if (x.group === 'food') return lag === 0 ? `On days ${said}` : night ? `After days ${said}` : `The day after a day ${said}`;
  return lag === 0 ? `On days ${said}` : night ? `After days ${said}` : `The day after ${said}`;
}

/** The side a finding is told from: short nights rather than long ones, a big dinner rather than a light one. */
export const toldFromHigh = (f: Finding): boolean => f.x.fromLow !== true || f.lag === 'week';

export function outcome(f: Finding): string {
  const up = f.high.mean > f.low.mean;
  return (toldFromHigh(f) === up ? f.y.more : f.y.less) ?? '';
}

const list = (v: string[]): string => (v.length < 2 ? v.join('') : `${v.slice(0, -1).join(', ')} and ${v[v.length - 1]!}`);

/** What a person would want to hear first. Everything not named here comes after, strongest first. */
const FIRST = ['energyKcal', 'fatG', 'addedSugarsG', 'snackKcal', 'energyScore', 'sleepMinutes', 'awakeMinutes', 'steps', 'score'];
const place = (f: Finding): number => { const i = FIRST.indexOf(f.y.id); return i < 0 ? FIRST.length : i; };
export const inOrder = (fs: readonly Finding[]): Finding[] => [...fs].sort((a, b) => place(a) - place(b) || Math.abs(b.r) - Math.abs(a.r));

/** One sentence for findings that share a cause and a moment: at most three foods and two other things. */
export function sentence(all: readonly Finding[]): string {
  const fs = inOrder(all);
  const f = fs[0]!;
  /** Said with its food's name in a list of them: "eat more fat and sugar". */
  const listed = (x: Finding): boolean => [`eat more ${x.y.name}`, `eat less ${x.y.name}`, 'eat fewer calories'].includes(outcome(x));
  const eats = (word: 'more' | 'less'): string[] => fs.filter((x) => outcome(x) === `eat ${word} ${x.y.name}` || (word === 'less' && outcome(x) === 'eat fewer calories')).map((x) => x.y.name).slice(0, 3)
    // Its own "and" reads badly in the middle of a list.
    .sort((a, b) => Number(a.includes(' and ')) - Number(b.includes(' and ')));
  const more = eats('more');
  const less = eats('less');
  const fewer = less[0] === 'calories' ? less.slice(1) : less;
  const said = [
    ...(more.length > 0 ? [`eat more ${list(more)}`] : []),
    ...(less.length > fewer.length ? ['eat fewer calories'] : []),
    ...(fewer.length > 0 ? [`eat less ${list(fewer)}`] : []),
    ...fs.filter((x) => !listed(x)).map(outcome).slice(0, 2),
  ];
  return `${when(f.x, toldFromHigh(f), f.lag, f.y)}, you ${list(said)}.`;
}

/** What counted as the low or the high side, with how many days it was. */
export function sideText(f: Finding, side: 'low' | 'high'): string {
  const s: Side = f[side];
  const weeks = f.lag === 'week';
  const head = when(f.x, side === 'high', f.lag, f.y);
  const edge = f.x.yesNo && !weeks ? '' : f.x.id === 'trained' ? ` (${side === 'low' ? 'up to' : 'from'} ${(side === 'low' ? s.to : s.from).toFixed(1)} days a week)` : ` (${side === 'low' ? 'up to' : 'from'} ${sayValue(side === 'low' ? s.to : s.from, f.x.unit)})`;
  return `${head}${edge}, ${s.days} ${weeks ? 'weeks' : 'days'}`;
}

/** "sleep and calories the day after": for the links that were looked for, whatever came out. */
export const pairName = (p: { x: Thing; y: Thing; lag: Lag }): string => {
  const s = `${p.x.name} and ${p.y.name}${p.lag === 0 && p.x.group === 'night' && p.y.group === 'night' ? ' that night' : p.lag === 1 ? (p.y.group === 'night' && p.y.id !== 'restingHr' && p.y.id !== 'hrvMs' ? ' that night' : ' the day after') : p.lag === 'week' ? ', week by week' : ''}`;
  return `${s[0]!.toUpperCase()}${s.slice(1)}`;
};
