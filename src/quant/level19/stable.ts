/**
 * Level 19: sums and variances that do not lose digits, and typed guard states for inputs that cannot support a figure.
 * For statistics only. Money stays in whole cents or Decimal strings.
 */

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

export type GuardState = "INSUFFICIENT_DATA" | "DEGENERATE_VARIANCE";
export type Guarded<T> = { state: "OK"; value: T } | { state: GuardState; n: number };

/** A spread this small next to the size of the values is rounding noise, not variation. */
const FLAT = 1e-12;

export function describeSample(values: readonly number[], minN = 2): Guarded<{ n: number; mean: number; sd: number }> {
  const n = values.length;
  if (n < Math.max(2, minN) || !values.every(Number.isFinite)) return { state: "INSUFFICIENT_DATA", n };
  const m = welford(values), sd = Math.sqrt(m.m2 / (n - 1));
  if (!Number.isFinite(sd) || !Number.isFinite(m.mean)) return { state: "INSUFFICIENT_DATA", n };
  return sd > FLAT * Math.max(1, Math.abs(m.mean)) ? { state: "OK", value: { n, mean: m.mean, sd } } : { state: "DEGENERATE_VARIANCE", n };
}

/** How many sample standard deviations `x` sits from its history. A flat history has no scale, so there is no score. */
export function zScore(x: number, history: readonly number[], minN = 3): Guarded<number> {
  const d = describeSample(history, minN);
  if (d.state !== "OK") return d;
  const z = (x - d.value.mean) / d.value.sd;
  return Number.isFinite(z) ? { state: "OK", value: z } : { state: "INSUFFICIENT_DATA", n: history.length };
}

/** True when every number reachable inside `value` is finite. `allow` names keys where Infinity is a documented answer. */
export function allFinite(value: unknown, allow: ReadonlySet<string> = new Set(), key = ""): boolean {
  if (typeof value === "number") return Number.isFinite(value) || (allow.has(key) && value === Infinity);
  if (value === null || typeof value !== "object") return true;
  if (value instanceof Map || value instanceof Set) return [...value.values()].every((v) => allFinite(v, allow, key));
  return Object.entries(value).every(([k, v]) => allFinite(v, allow, Array.isArray(value) ? key : k));
}

/** The boundary before a verdict: a result holding NaN or Infinity anywhere becomes a guard state and is never shown. */
export function guardResult<T>(value: T | null | undefined, n: number, allow?: ReadonlySet<string>): Guarded<T> {
  return value !== null && value !== undefined && allFinite(value, allow) ? { state: "OK", value } : { state: "INSUFFICIENT_DATA", n };
}

/** For screens that already word a missing result: a figure with NaN or Infinity in it reads as missing. */
export function sound<T>(value: T): T | null {
  return guardResult(value, 0).state === "OK" ? value : null;
}
