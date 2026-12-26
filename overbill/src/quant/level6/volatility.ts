import { neumaierSum } from "../level19/stable";
import { assertCents, roundCents } from "../levels58/core";
import { decompose, type MonthPoint } from "./decompose";

/** σ²ₜ = λσ²ₜ₋₁ + (1−λ)e²ₜ₋₁. Returns the variance to use for each step, then one more for the next. */
export function ewmaVariance(errors: readonly number[], lambda = 0.94): number[] {
  if (!errors.length) return [];
  let s = errors[0] ** 2;
  const out = [s];
  for (const e of errors) { s = lambda * s + (1 - lambda) * e * e; out.push(s); }
  return out;
}

export interface Garch { alpha: number; beta: number; omega: number; next: number }

/**
 * A light GARCH(1,1): σ²ₜ = ω + α e²ₜ₋₁ + β σ²ₜ₋₁ with ω fixed by variance targeting, (1−α−β)·mean(e²), and (α, β) picked on a
 * coarse grid by Gaussian likelihood. Needs 24 errors: with fewer the two parameters cannot be told apart, so null.
 */
export function garch11(errors: readonly number[]): Garch | null {
  const n = errors.length, v = neumaierSum(errors.map((e) => e * e)) / (n || 1);
  if (n < 24 || !(v > 0)) return null;
  let best: Garch | null = null, bestLL = -Infinity;
  for (let a = 1; a <= 6; a++) for (let b = 10; b <= 18; b++) {
    const alpha = a / 20, beta = b / 20;
    if (alpha + beta >= 0.999) continue;
    const omega = (1 - alpha - beta) * v;
    let s = v, ll = 0;
    for (const e of errors) { ll -= Math.log(s) + (e * e) / s; s = omega + alpha * e * e + beta * s; }
    if (ll > bestLL) { bestLL = ll; best = { alpha, beta, omega, next: s }; }
  }
  return best;
}

export interface Forecast { month: string; actual: number; point: number; sigma: number; seasonal: number }

/**
 * One-step-ahead forecasts using only earlier months: level (exponential smoothing of the deseasonalised totals, weight 0.3 on the
 * newest) plus that calendar month's usual extra once 24 consecutive earlier months exist. σ is EWMA of the earlier forecast
 * errors, never below 1% of the level (or 1 cent), so a perfectly flat history does not flag a one-cent change.
 */
export function walkForward(series: readonly MonthPoint[], lambda = 0.94, from = 3): { rows: Forecast[]; errors: number[] } {
  assertCents(series.map((p) => p.cents));
  const rows: Forecast[] = [], errors: number[] = [];
  let variance: number | null = null;
  for (let t = 1; t < series.length; t++) {
    const past = series.slice(0, t), index = decompose(past)?.index ?? {};
    const adj = (p: MonthPoint) => p.cents - (index[p.month.slice(5, 7)] ?? 0);
    let level = adj(past[0]);
    for (const p of past.slice(1)) level = 0.7 * level + 0.3 * adj(p);
    const seasonal = index[series[t].month.slice(5, 7)] ?? 0, point = level + seasonal, e = series[t].cents - point;
    if (t >= from) rows.push({ month: series[t].month, actual: series[t].cents, point: roundCents(point), sigma: roundCents(Math.max(1, Math.abs(level) * 0.01, Math.sqrt(variance ?? 0))), seasonal });
    variance = variance === null ? e * e : lambda * variance + (1 - lambda) * e * e;
    errors.push(e);
  }
  return { rows, errors };
}

export type BillShape = "usual" | "seasonal" | "above" | "below";
export interface Band { shape: BillShape; latest: Forecast; lo: number; hi: number; garch: { alpha: number; beta: number; lo: number; hi: number } | null }

/** The latest month against the 95% band built from the months before it. "seasonal" means it looks high, but this calendar month usually is. */
export function volatilityBand(series: readonly MonthPoint[]): Band | null {
  const { rows, errors } = walkForward(series);
  const latest = rows[rows.length - 1];
  if (!latest) return null;
  const half = 1.96 * latest.sigma, lo = roundCents(latest.point - half), hi = roundCents(latest.point + half);
  const g = garch11(errors.slice(0, -1)), gh = g ? 1.96 * Math.sqrt(g.next) : 0;
  const before = series.slice(-13, -1), usual = before.reduce((a, p) => a + p.cents, 0) / before.length;
  const shape: BillShape = latest.actual > hi ? "above" : latest.actual < lo ? "below" : latest.seasonal > 0 && latest.actual > usual * 1.1 ? "seasonal" : "usual";
  return { shape, latest, lo, hi, garch: g ? { alpha: g.alpha, beta: g.beta, lo: roundCents(latest.point - gh), hi: roundCents(latest.point + gh) } : null };
}
