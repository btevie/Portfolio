import { neumaierSum } from "../level19/stable";
import { assertCents, mean, median, roundCents } from "../levels58/core";

export interface MonthPoint { month: string; cents: number }
export const monthIndex = (m: string): number => Number(m.slice(0, 4)) * 12 + Number(m.slice(5, 7)) - 1;

/** The unbroken run of months that ends the series. */
export function trailingRun(series: readonly MonthPoint[]): MonthPoint[] {
  let i = series.length - 1;
  while (i > 0 && monthIndex(series[i].month) - monthIndex(series[i - 1].month) === 1) i--;
  return series.slice(Math.max(i, 0));
}

export interface Decomposition { months: string[]; trend: number[]; seasonal: number[]; remainder: number[]; /** Calendar month "01".."12" to its usual extra, in cents. */ index: Record<string, number> }

/**
 * Classical additive decomposition x = T + S + R. T is the centred 2×12 moving average, S the median detrended value of each
 * calendar month (re-centred to sum to zero), R what is left. Needs 24 consecutive months; otherwise null.
 * At the two ends, where the moving average does not exist, T is the mean of the deseasonalised months within six of it.
 */
export function decompose(series: readonly MonthPoint[]): Decomposition | null {
  assertCents(series.map((p) => p.cents));
  const run = trailingRun(series), n = run.length;
  if (n < 24) return null;
  const x = run.map((p) => p.cents);
  const ma = x.map((_, t) => (t < 6 || t >= n - 6 ? null : (x[t - 6] / 2 + neumaierSum(x.slice(t - 5, t + 6)) + x[t + 6] / 2) / 12));
  const groups = new Map<string, number[]>();
  ma.forEach((v, t) => { if (v !== null) { const m = run[t].month.slice(5, 7); groups.set(m, [...(groups.get(m) ?? []), x[t] - v]); } });
  const raw = new Map([...groups].map(([m, v]) => [m, median(v)])), centre = mean([...raw.values()]);
  const index = Object.fromEntries([...raw].map(([m, v]) => [m, roundCents(v - centre)]));
  const seasonal = run.map((p) => index[p.month.slice(5, 7)] ?? 0), flat = x.map((v, t) => v - seasonal[t]);
  const trend = ma.map((v, t) => roundCents(v ?? mean(flat.slice(Math.max(0, t - 6), t + 7))));
  return { months: run.map((p) => p.month), trend, seasonal, remainder: x.map((v, t) => v - trend[t] - seasonal[t]), index };
}
