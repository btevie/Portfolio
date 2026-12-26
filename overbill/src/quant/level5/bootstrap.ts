import { assertCents, mean, median, quantile, rng, roundCents, seedOf } from "../levels58/core";

export interface CentsInterval { point: number; lo: number; hi: number; n: number; reps: number; level: number; /** False below 4 observations: the interval is only indicative. */ reliable: boolean }

/**
 * Percentile bootstrap: resample n bills with replacement `reps` times and take the α/2 and 1−α/2 quantiles of the statistic.
 * The input is sorted first, so the same bills in any order give the same interval. Needs 2 bills. Percentile intervals
 * under-cover on small samples, so read them as a lower bound on the uncertainty.
 */
export function bootstrapCents(cents: readonly number[], opts: { stat?: "median" | "mean"; level?: number; reps?: number; seed?: string } = {}): CentsInterval | null {
  assertCents(cents);
  const { stat = "median", level = 0.95, reps = 2000, seed = "overbill-boot" } = opts, n = cents.length;
  if (n < 2) return null;
  const x = [...cents].sort((a, b) => a - b), f = stat === "mean" ? mean : median, r = rng(seedOf(seed)), out: number[] = [];
  for (let b = 0; b < reps; b++) out.push(f(Array.from({ length: n }, () => x[Math.floor(r() * n)])));
  const a = (1 - level) / 2;
  return { point: roundCents(f(x)), lo: roundCents(quantile(out, a)), hi: roundCents(quantile(out, 1 - a)), n, reps, level, reliable: n >= 4 };
}
