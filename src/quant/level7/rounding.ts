import { assertCents } from "../levels58/core";

export interface RoundingProfile {
  n: number;
  /** Share ending in .00. */
  wholeShare: number;
  /** Share ending in .00 or .50. */
  halfShare: number;
  /** Identical amounts seen three or more times, most frequent first. */
  repeated: { cents: number; count: number }[];
}

/** Round and repeated fee amounts. A flat fee is normally round and repeated, so this describes; it never accuses. */
export function roundingProfile(fees: readonly number[]): RoundingProfile | null {
  assertCents(fees);
  const x = fees.filter((v) => v > 0), n = x.length;
  if (!n) return null;
  const counts = new Map<number, number>();
  for (const v of x) counts.set(v, (counts.get(v) ?? 0) + 1);
  return { n, wholeShare: x.filter((v) => v % 100 === 0).length / n, halfShare: x.filter((v) => v % 50 === 0).length / n,
    repeated: [...counts].filter(([, c]) => c >= 3).map(([cents, count]) => ({ cents, count })).sort((a, b) => b.count - a.count || b.cents - a.cents) };
}
