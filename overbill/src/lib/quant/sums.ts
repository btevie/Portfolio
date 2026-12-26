/** Sums and variances that do not lose digits. For statistics only: money stays in whole cents or Decimal strings. */

/** Neumaier compensated summation: the rounding lost at each step is kept and added back at the end. */
export function neumaierSum(values: Iterable<number>): number {
  let sum = 0, lost = 0;
  for (const v of values) {
    const next = sum + v;
    lost += Math.abs(sum) >= Math.abs(v) ? sum - next + v : v - next + sum;
    sum = next;
  }
  // After an overflow or a non-finite input the correction is NaN; the plain sum says what happened.
  return Number.isFinite(lost) ? sum + lost : sum;
}

export interface Moments { n: number; mean: number; /** Sum of squared deviations from the mean. */ m2: number }

/** Welford's running mean and sum of squares: never subtracts two large near-equal totals. */
export function welford(values: Iterable<number>): Moments {
  let n = 0, mean = 0, m2 = 0;
  for (const v of values) {
    n++;
    const d = v - mean;
    mean += d / n;
    m2 += d * (v - mean);
  }
  return { n, mean, m2 };
}
