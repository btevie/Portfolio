import { assertCents, mad, median } from "../levels58/core";

export interface Regime { n: number; /** P(fee-creep) after each monthly change. */ path: number[]; creep: number; state: "stable" | "fee-creep" }

/** Assumed, not fitted: a state persists from one month to the next with 0.9; creep drifts 3% of the usual amount a month. */
export const REGIME = { stay: 0.9, drift: 0.03, threshold: 0.7 } as const;

/**
 * Two-state Markov switching, filtered forward (Hamilton 1989): yₜ = change / usual amount, y ~ N(0, σ²) when stable and
 * N(δ, σ²) when creeping. y is capped at ±2δ and σ is at least δ, so no single month decides on its own. Needs 6 months.
 */
export function feeCreep(monthly: readonly number[]): Regime | null {
  assertCents(monthly);
  if (monthly.length < 6) return null;
  const usual = Math.abs(median([...monthly])) || 1, d = REGIME.drift;
  const y = monthly.slice(1).map((v, i) => Math.max(-2 * d, Math.min(2 * d, (v - monthly[i]) / usual)));
  const sigma = Math.max(d, 1.4826 * mad(y)), dens = (v: number, m: number) => Math.exp(-((v - m) ** 2) / (2 * sigma * sigma));
  let p = 0.1;
  const path = y.map((v) => {
    const prior = p * REGIME.stay + (1 - p) * (1 - REGIME.stay), a = prior * dens(v, d), b = (1 - prior) * dens(v, 0);
    return (p = a / (a + b));
  });
  return { n: monthly.length, path, creep: p, state: p > REGIME.threshold ? "fee-creep" : "stable" };
}
