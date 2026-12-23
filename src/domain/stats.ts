/**
 * The arithmetic that decides whether two things a person recorded really go together. Everything runs on the device.
 *
 * Days are not independent draws: a restful week is seven restful days, and weekends repeat. Treating them as independent
 * is how a diary "finds" links that are not there. So each pair is freed of whatever the caller names first, the weekend
 * and a steady drift over time for a start, and the number of days is then marked down for how much each day resembles the ones before it.
 */

export const mean = (v: readonly number[]): number => v.reduce((a, b) => a + b, 0) / v.length;

/** Ranks from 1, with ties sharing their average. Ranks keep one feast from deciding a whole result. */
export function ranks(v: readonly number[]): number[] {
  const order = v.map((x, i) => [x, i] as const).sort((a, b) => a[0] - b[0]);
  const out = new Array<number>(v.length);
  for (let i = 0; i < order.length;) {
    let j = i;
    while (j + 1 < order.length && order[j + 1]![0] === order[i]![0]) j++;
    for (let k = i; k <= j; k++) out[order[k]![1]] = (i + j) / 2 + 1;
    i = j + 1;
  }
  return out;
}

/** Least squares with a whisper of ridge, so a column that never changes cannot divide by zero. The first column is the intercept. */
export function fit(rows: readonly (readonly number[])[], y: readonly number[], ridge = 1e-6): number[] {
  const p = rows[0]!.length;
  const a = Array.from({ length: p }, () => new Array<number>(p + 1).fill(0));
  rows.forEach((r, i) => {
    for (let j = 0; j < p; j++) {
      for (let k = 0; k < p; k++) a[j]![k]! += r[j]! * r[k]!;
      a[j]![p]! += r[j]! * y[i]!;
    }
  });
  for (let j = 1; j < p; j++) a[j]![j]! += ridge * rows.length;
  for (let c = 0; c < p; c++) {
    let pivot = c;
    for (let r = c + 1; r < p; r++) if (Math.abs(a[r]![c]!) > Math.abs(a[pivot]![c]!)) pivot = r;
    [a[c], a[pivot]] = [a[pivot]!, a[c]!];
    const d = a[c]![c]!;
    if (Math.abs(d) < 1e-12) continue;
    for (let r = 0; r < p; r++) {
      if (r === c) continue;
      const f = a[r]![c]! / d;
      if (f !== 0) for (let k = c; k <= p; k++) a[r]![k]! -= f * a[c]![k]!;
    }
  }
  return a.map((r, i) => (Math.abs(r[i]!) < 1e-12 ? 0 : r[p]! / r[i]!));
}

const dot = (a: readonly number[], b: readonly number[]): number => a.reduce((n, x, i) => n + x * b[i]!, 0);

/** What is left of `y` once the columns have explained what they can. */
export function residuals(y: readonly number[], columns: readonly (readonly number[])[]): number[] {
  const rows = y.map((_, i) => [1, ...columns.map((c) => c[i]!)]);
  const b = fit(rows, y);
  return y.map((v, i) => v - dot(rows[i]!, b));
}

export function correlation(a: readonly number[], b: readonly number[]): number {
  const ma = mean(a);
  const mb = mean(b);
  let ab = 0;
  let aa = 0;
  let bb = 0;
  for (let i = 0; i < a.length; i++) {
    const x = a[i]! - ma;
    const y = b[i]! - mb;
    ab += x * y;
    aa += x * x;
    bb += y * y;
  }
  return aa < 1e-9 || bb < 1e-9 ? 0 : ab / Math.sqrt(aa * bb);
}

/** How alike values 1 to `lags` days apart are, using only days that are really that far apart. `day` rises. */
function autocorrelations(v: readonly number[], day: readonly number[], lags: number): number[] {
  const m = mean(v);
  const all = v.reduce((n, x) => n + (x - m) ** 2, 0) / v.length;
  const sum = new Array<number>(lags + 1).fill(0);
  const n = new Array<number>(lags + 1).fill(0);
  for (let i = 0; i < v.length; i++) {
    for (let j = i + 1; j < v.length && day[j]! - day[i]! <= lags; j++) {
      const lag = day[j]! - day[i]!;
      sum[lag]! += (v[i]! - m) * (v[j]! - m);
      n[lag]!++;
    }
  }
  return sum.map((s, k) => (n[k]! < 8 || all < 1e-9 ? 0 : s / n[k]! / all));
}

/** How many independent days these are worth. Never more than there are. */
export function independentDays(a: readonly number[], b: readonly number[], day: readonly number[], lags = 7): number {
  const p = autocorrelations(a, day, lags);
  const q = autocorrelations(b, day, lags);
  let s = 0;
  for (let k = 1; k <= lags; k++) s += (1 - k / (lags + 1)) * p[k]! * q[k]!;
  return a.length / Math.max(1, 1 + 2 * s);
}

function logGamma(x: number): number {
  const c = [76.18009172947146, -86.50532032941677, 24.01409824083091, -1.231739572450155, 0.1208650973866179e-2, -0.5395239384953e-5];
  let y = x;
  const t = x + 5.5 - (x + 0.5) * Math.log(x + 5.5);
  let s = 1.000000000190015;
  for (const k of c) s += k / ++y;
  return -t + Math.log((2.5066282746310005 * s) / x);
}

/** The regularised incomplete beta function, by its continued fraction. */
function beta(x: number, a: number, b: number): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  if (x > (a + 1) / (a + b + 2)) return 1 - beta(1 - x, b, a);
  const front = Math.exp(logGamma(a + b) - logGamma(a) - logGamma(b) + a * Math.log(x) + b * Math.log(1 - x)) / a;
  const tiny = 1e-30;
  let c = 1;
  let d = 1 / Math.max(tiny, 1 - ((a + b) * x) / (a + 1));
  let h = d;
  for (let m = 1; m <= 200; m++) {
    for (const n of [(m * (b - m) * x) / ((a + 2 * m - 1) * (a + 2 * m)), (-(a + m) * (a + b + m) * x) / ((a + 2 * m) * (a + 2 * m + 1))]) {
      d = 1 + n * d;
      d = 1 / (Math.abs(d) < tiny ? tiny : d);
      c = 1 + n / c;
      if (Math.abs(c) < tiny) c = tiny;
      h *= d * c;
    }
    if (Math.abs(d * c - 1) < 1e-10) break;
  }
  return Math.min(1, front * h);
}

/** The chance of a `t` at least this far from zero, either way, when nothing is going on. */
export const chanceOfT = (t: number, freedom: number): number => (freedom <= 0 ? 1 : beta(freedom / (freedom + t * t), freedom / 2, 0.5));

export type Link = { r: number; /** The chance of a link this strong between two unrelated things, for this one pair. */ p: number };

/** Rank correlation with the weekend and the drift taken out, judged on the days it is worth. */
export function link(x: readonly number[], y: readonly number[], day: readonly number[], controls: readonly (readonly number[])[]): Link {
  const a = residuals(ranks(x), controls);
  const b = residuals(ranks(y), controls);
  const r = correlation(a, b);
  const freedom = independentDays(a, b, day) - 2 - controls.length;
  if (freedom < 3) return { r, p: 1 };
  return { r, p: chanceOfT(r * Math.sqrt(freedom / Math.max(1e-12, 1 - r * r)), freedom) };
}

/**
 * Benjamini and Hochberg's correction for asking many questions at once. Kept at 0.1, about one in ten of the links that
 * pass is expected to be luck, however many were tried.
 */
export function correctForMany(p: readonly number[]): number[] {
  const order = p.map((v, i) => [v, i] as const).sort((a, b) => b[0] - a[0]);
  const out = new Array<number>(p.length);
  let least = 1;
  order.forEach(([v, i], k) => {
    least = Math.min(least, (v * p.length) / (p.length - k));
    out[i] = least;
  });
  return out;
}

const spread = (v: readonly number[], m: number): number => Math.sqrt(v.reduce((n, x) => n + (x - m) ** 2, 0) / v.length) || 1;

/**
 * The learning part: learns from four fifths of the days and guesses the fifth it has not seen, five times over, once
 * with `x` and once without. The answer is the share of the guessing error that knowing `x` takes away; at or below 0,
 * `x` helped it guess nothing.
 */
export function helpsPredict(x: readonly number[], y: readonly number[], controls: readonly (readonly number[])[], folds = 5): number {
  const n = y.length;
  let without = 0;
  let withX = 0;
  for (let f = 0; f < folds; f++) {
    const from = Math.floor((f * n) / folds);
    const to = Math.floor(((f + 1) * n) / folds);
    const seen = y.map((_, i) => i).filter((i) => i < from || i >= to);
    // Scaled by the days it learns from only, so nothing about the hidden days leaks in.
    const scaled = [...controls, x].map((c) => {
      const known = seen.map((i) => c[i]!);
      const m = mean(known);
      const s = spread(known, m);
      return c.map((v) => Math.max(-3, Math.min(3, (v - m) / s)));
    });
    const row = (i: number, cols: number): number[] => [1, ...scaled.slice(0, cols).map((c) => c[i]!)];
    const learn = (cols: number): number[] => fit(seen.map((i) => row(i, cols)), seen.map((i) => y[i]!), 0.05);
    const base = learn(controls.length);
    const more = learn(controls.length + 1);
    for (let i = from; i < to; i++) {
      without += (y[i]! - dot(row(i, controls.length), base)) ** 2;
      withX += (y[i]! - dot(row(i, controls.length + 1), more)) ** 2;
    }
  }
  return without === 0 ? 0 : 1 - withX / without;
}
