import { useState, type PointerEvent } from 'react';
import type { ProjectedWeek } from '@/domain/weightProjection';

const W = 340;
const H = 210;
const LEFT = 34;
const RIGHT = 10;
const TOP = 10;
const BOTTOM = 22;
const DAY_MS = 86_400_000;

function noonOf(dayKey: string): number {
  const [y, m, d] = dayKey.split('-').map(Number);
  if (y === undefined || m === undefined || d === undefined) return Number.NaN;
  return new Date(y, m - 1, d, 12).getTime();
}
const day = (t: number, year = false): string => new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', ...(year ? { year: 'numeric' } : {}) });

/** Round marks for the kilogram axis: three to six of them, on halves, ones, twos, fives or tens. */
export function kgTicks(lo: number, hi: number): number[] {
  const step = [0.5, 1, 2, 5, 10, 20, 50].find((s) => (hi - lo) / s <= 5) ?? 100;
  const out: number[] = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi + 1e-9; v += step) out.push(Math.round(v * 10) / 10);
  return out;
}

/**
 * The logged weights over time, with the target when there is one, and where the measured rate leads.
 *
 * What was weighed is a solid line with a dot per weigh-in; what is projected is a dashed line inside a faded band and is
 * called an estimate underneath, because a picture is exactly where a guess gets mistaken for a measurement. Touching the
 * graph names the nearest weigh-in. `role="img"` with a sentence, since a line is nothing to a screen reader; the figures
 * themselves are in the list on the same page.
 */
export default function WeightChart({ log, projection, target, label }: {
  /** Any order; this sorts. */
  log: { date: string; kg: number }[];
  projection: ProjectedWeek[];
  target?: number;
  /** The sentence a screen reader hears in place of the picture. */
  label: string;
}) {
  const [at, setAt] = useState<number | null>(null);
  const points = log.map((w) => ({ t: noonOf(w.date), kg: w.kg })).filter((p) => Number.isFinite(p.kg) && Number.isFinite(p.t)).sort((a, b) => a.t - b.t);
  const last = points[points.length - 1];
  if (!last) return null;
  const ahead = projection.map((p) => ({ ...p, t: last.t + p.week * 7 * DAY_MS }));
  const endT = ahead[ahead.length - 1]?.t ?? last.t;
  // One weigh-in stands in the middle of a fortnight, so it reads as a point on a graph and not as a stray dot.
  const [from, to] = endT > points[0]!.t ? [points[0]!.t, endT] : [last.t - 7 * DAY_MS, last.t + 7 * DAY_MS];

  const kgs = [...points.map((p) => p.kg), ...ahead.flatMap((p) => [p.lowKg, p.highKg])].filter(Number.isFinite);
  let lo = Math.min(...kgs);
  let hi = Math.max(...kgs);
  // The target is on the graph when that leaves the weigh-ins readable; far away, its line would press them flat.
  const near = target !== undefined && Math.max(hi, target) - Math.min(lo, target) <= Math.max(12, (hi - lo) * 3);
  if (near) { lo = Math.min(lo, target); hi = Math.max(hi, target); }
  const room = Math.max(1 - (hi - lo) / 2, (hi - lo) * 0.08);
  lo -= room;
  hi += room;

  const x = (t: number): number => LEFT + ((t - from) / (to - from)) * (W - LEFT - RIGHT);
  const y = (kg: number): number => TOP + (1 - (kg - lo) / (hi - lo)) * (H - TOP - BOTTOM);
  const line = (p: { t: number; kg: number }[]): string => p.map((q) => `${x(q.t)},${y(q.kg)}`).join(' ');
  const pick = (e: PointerEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    if (r.width === 0) return;
    const px = ((e.clientX - r.left) / r.width) * W;
    setAt(points.reduce((best, p, i) => (Math.abs(x(p.t) - px) < Math.abs(x(points[best]!.t) - px) ? i : best), 0));
  };
  const shown = at === null ? undefined : points[Math.min(at, points.length - 1)];
  const before = shown && points[points.indexOf(shown) - 1];
  const r = points.length > 40 ? 2 : 4;

  return (
    <figure className="m-0">
      <p data-testid="weight-read" className="min-h-5 text-sm">
        {shown
          ? <><span className="font-semibold">{`${day(shown.t, true)}: ${shown.kg.toFixed(1)} kg`}</span>{before ? `, ${change(shown.kg - before.kg)} since ${day(before.t)}` : ''}</>
          : <span className="text-xs text-slate-600 dark:text-slate-400">Touch the graph for a weigh-in.</span>}
      </p>
      <svg role="img" aria-label={label} viewBox={`0 0 ${W} ${H}`} onPointerDown={pick} onPointerMove={pick} className="w-full touch-pan-y">
        {kgTicks(lo, hi).map((k) => (
          <g key={k}>
            <line x1={LEFT} x2={W - RIGHT} y1={y(k)} y2={y(k)} className="stroke-slate-200 dark:stroke-slate-800" strokeWidth="1" />
            <text x={LEFT - 6} y={y(k) + 3.5} textAnchor="end" fontSize="10" className="fill-slate-600 dark:fill-slate-400">{k}</text>
          </g>
        ))}
        {ahead.length > 0 && <polygon points={`${line([last])} ${ahead.map((p) => `${x(p.t)},${y(p.highKg)}`).join(' ')} ${[...ahead].reverse().map((p) => `${x(p.t)},${y(p.lowKg)}`).join(' ')}`} className="fill-sky-700/15 dark:fill-sky-400/15" />}
        {ahead.length > 0 && <polyline points={line([last, ...ahead])} fill="none" strokeDasharray="4 3" strokeWidth="1.5" className="stroke-sky-700/70 dark:stroke-sky-400/70" />}
        {near && (
          <g data-testid="target-line">
            <line x1={LEFT} x2={W - RIGHT} y1={y(target)} y2={y(target)} strokeDasharray="2 4" strokeWidth="2" className="stroke-emerald-700 dark:stroke-emerald-500" />
            <text x={W - RIGHT} y={y(target) - 5} textAnchor="end" fontSize="10" className="fill-slate-700 dark:fill-slate-300">{`Target ${target.toFixed(1)}`}</text>
          </g>
        )}
        {shown && <line x1={x(shown.t)} x2={x(shown.t)} y1={TOP} y2={H - BOTTOM} strokeWidth="1" className="stroke-slate-500" />}
        <polyline points={line(points)} fill="none" strokeWidth="2" strokeLinejoin="round" className="stroke-sky-700 dark:stroke-sky-400" />
        {points.map((p) => <circle key={p.t} cx={x(p.t)} cy={y(p.kg)} r={p === shown ? r + 2 : r} strokeWidth="1.5" className="fill-sky-700 stroke-white dark:fill-sky-400 dark:stroke-slate-900" />)}
        <text x={LEFT} y={H - 6} fontSize="10" className="fill-slate-600 dark:fill-slate-400">{day(from)}</text>
        {to - from > 20 * DAY_MS && <text x={(LEFT + W - RIGHT) / 2} y={H - 6} textAnchor="middle" fontSize="10" className="fill-slate-600 dark:fill-slate-400">{day((from + to) / 2)}</text>}
        <text x={W - RIGHT} y={H - 6} textAnchor="end" fontSize="10" className="fill-slate-600 dark:fill-slate-400">{day(to)}</text>
      </svg>
      {ahead.length > 0 && <figcaption className="text-xs text-slate-600 dark:text-slate-400">The solid line is what you weighed. The dashed line and the shade around it are an estimate of where this rate leads, not a measurement.</figcaption>}
    </figure>
  );
}

/** "0.4 kg less", "0.4 kg more" or "the same". */
export const change = (kg: number): string => (Math.abs(kg) < 0.05 ? 'the same' : `${Math.abs(kg).toFixed(1)} kg ${kg < 0 ? 'less' : 'more'}`);
