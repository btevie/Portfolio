/**
 * Small, deterministic statistics used to put an uncertainty on every figure the audit shows. Pure: no clock and no unseeded randomness (a seeded
 * generator is passed in), so the same bills always give the same intervals. These work on numbers for the statistics only. Money itself
 * stays in Decimal strings and is never produced by anything in this file.
 */

import { neumaierSum, welford } from "../../quant/level19/stable";

/** mulberry32: a tiny seeded generator. Same seed, same sequence, on every machine. */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
/** A seed from text, so the seed follows the data (a vendor id, an invoice id) and not the order things ran in. */
export function seedOf(text: string): number { let h = 2166136261; for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }

export const mean = (x: number[]): number => (x.length ? neumaierSum(x) / x.length : NaN);
export function median(x: number[]): number { if (!x.length) return NaN; const s = [...x].sort((a, b) => a - b), h = s.length >> 1; return s.length % 2 ? s[h] : (s[h - 1] + s[h]) / 2; }
export const mad = (x: number[]): number => { const m = median(x); return median(x.map((v) => Math.abs(v - m))); };
export const sd = (x: number[]): number => { if (x.length < 2) return NaN; return Math.sqrt(welford(x).m2 / (x.length - 1)); };
export function quantile(x: number[], p: number): number {
  if (!x.length) return NaN;
  const s = [...x].sort((a, b) => a - b), i = Math.min(Math.max(p, 0), 1) * (s.length - 1), lo = Math.floor(i), hi = Math.ceil(i);
  return s[lo] + (s[hi] - s[lo]) * (i - lo);
}

/** Standard normal CDF (Abramowitz and Stegun 7.1.26 on erf, absolute error under 1.5e-7). */
export function normCdf(z: number): number {
  const t = 1 / (1 + 0.3275911 * Math.abs(z) / Math.SQRT2), y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-(z * z) / 2);
  return z >= 0 ? 0.5 * (1 + y) : 0.5 * (1 - y);
}
export const twoSidedP = (z: number): number => 2 * (1 - normCdf(Math.abs(z)));

export interface Interval { lo: number; hi: number; level: number }

/**
 * Percentile bootstrap interval for any statistic. Needs at least `minN` observations: with fewer it returns null, which callers show as
 * "not enough bills" instead of a confident-looking number. Deterministic given `seed`.
 */
export function bootstrapCI(x: number[], stat: (s: number[]) => number = median, opts: { level?: number; reps?: number; seed?: number; minN?: number } = {}): Interval | null {
  const { level = 0.95, reps = 1000, seed = 1, minN = 4 } = opts;
  if (x.length < minN) return null;
  const r = rng(seed), n = x.length, out: number[] = [];
  for (let b = 0; b < reps; b++) { const s = new Array<number>(n); for (let i = 0; i < n; i++) s[i] = x[Math.floor(r() * n)]; const v = stat(s); if (Number.isFinite(v)) out.push(v); }
  if (!out.length) return null;
  const a = (1 - level) / 2;
  return { lo: quantile(out, a), hi: quantile(out, 1 - a), level };
}

/** Wilson score interval for a proportion (precision, recall, a concession rate). Behaves with 0 or n successes, unlike the textbook one. */
export function wilson(successes: number, n: number, z = 1.96): Interval {
  if (n <= 0) return { lo: 0, hi: 1, level: 0.95 };
  const p = successes / n, d = 1 + (z * z) / n, c = p + (z * z) / (2 * n), w = z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n));
  return { lo: Math.max(0, (c - w) / d), hi: Math.min(1, (c + w) / d), level: 0.95 };
}

/**
 * Benjamini-Hochberg false discovery control. Returns q-values in the input order: the lowest false-discovery rate at which each test
 * would still count as a discovery. Many checks run on every bill, and some will fire by chance; q says how many of the flags shown
 * together are expected to be chance.
 */
export function benjaminiHochberg(p: number[]): number[] {
  const m = p.length;
  if (!m) return [];
  const order = p.map((v, i) => [v, i] as const).sort((a, b) => a[0] - b[0]);
  const q = new Array<number>(m);
  let prev = 1;
  for (let k = m - 1; k >= 0; k--) { const [v, i] = order[k]; prev = Math.min(prev, (v * m) / (k + 1)); q[i] = Math.min(1, prev); }
  return q;
}

/**
 * Empirical-Bayes shrinkage of a vendor's mean log change toward its category's. A vendor with few bills leans on the category, a vendor
 * with many leans on itself. `priorWeight` is how many bills of evidence the category prior is worth.
 */
export function shrink(own: number[], categoryMean: number, priorWeight = 4): { mean: number; weight: number } {
  const n = own.length;
  if (!n) return { mean: categoryMean, weight: 0 };
  const w = n / (n + priorWeight);
  return { mean: w * mean(own) + (1 - w) * categoryMean, weight: w };
}

/** Prediction interval for the next value of a series of log changes, using a robust spread (1.4826 x MAD) so one odd month does not widen it. */
export function predictionInterval(level: number[], opts: { z?: number; floorSigma?: number; minN?: number } = {}): { point: number; lo: number; hi: number; n: number } | null {
  const { z = 1.96, floorSigma = 0.005, minN = 4 } = opts;
  if (level.length < minN) return null;
  const logs = level.map((v) => Math.log(v)), d: number[] = [];
  for (let i = 1; i < logs.length; i++) d.push(logs[i] - logs[i - 1]);
  const drift = median(d), sigma = Math.max(1.4826 * mad(d), floorSigma);
  // Spread grows with the standard error of the level too, so a short history gives a wider band.
  const se = sigma * Math.sqrt(1 + 1 / level.length);
  const base = logs[logs.length - 1] + drift;
  return { point: Math.exp(base), lo: Math.exp(base - z * se), hi: Math.exp(base + z * se), n: level.length };
}

/**
 * Most likely single level shift in a series, with a permutation p-value. Returns the index where the new level starts, the size of the
 * shift in log terms, and p: how often shuffling the same values gives a shift this large. A p-value (not just a threshold) lets the
 * result go through false discovery control with everything else. Deterministic given `seed`.
 */
export function levelShift(x: number[], opts: { seed?: number; perms?: number; minSeg?: number } = {}): { at: number; shift: number; p: number } | null {
  const { seed = 1, perms = 400, minSeg = 2 } = opts;
  const n = x.length;
  if (n < 2 * minSeg || x.some((v) => !(v > 0))) return null;
  const y = x.map(Math.log);
  const best = (s: number[]) => { let b = { at: -1, stat: 0, shift: 0 }; for (let k = minSeg; k <= s.length - minSeg; k++) { const a = mean(s.slice(0, k)), c = mean(s.slice(k)), st = Math.abs(c - a) * Math.sqrt((k * (s.length - k)) / s.length); if (st > b.stat) b = { at: k, stat: st, shift: c - a }; } return b; };
  const obs = best(y);
  if (obs.at < 0) return null;
  const r = rng(seed);
  let ge = 0;
  for (let t = 0; t < perms; t++) { const s = [...y]; for (let i = s.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [s[i], s[j]] = [s[j], s[i]]; } if (best(s).stat >= obs.stat - 1e-12) ge++; }
  return { at: obs.at, shift: obs.shift, p: (ge + 1) / (perms + 1) };
}

/** Chance of a chi-square this large or larger by luck alone (exact series for whole degrees of freedom). */
export function chiSquareP(x: number, df: number): number {
  if (!(x > 0)) return 1;
  const h = x / 2, odd = df % 2 === 1;
  let term = odd ? Math.sqrt(h) / (Math.sqrt(Math.PI) / 2) : 1, sum = 0;
  for (let i = 0; i < Math.floor(df / 2); i++) { sum += term; term *= h / (i + (odd ? 1.5 : 1)); }
  return Math.min(1, (odd ? twoSidedP(Math.sqrt(x)) : 0) + Math.exp(-h) * sum);
}
/** "p = 0.03", or "p < 0.001". */
export const pText = (p: number): string => (p < 0.001 ? "p < 0.001" : `p = ${p.toFixed(p < 0.01 ? 3 : 2)}`);
