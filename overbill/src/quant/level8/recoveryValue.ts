import { neumaierSum } from "../level19/stable";
import { assertCents, gaussian, quantile, rng, roundCents, seedOf } from "../levels58/core";

/** Marsaglia–Tsang gamma sampler; shapes under 1 use the boost Γ(a) = Γ(a+1)·U^(1/a). */
function gamma(a: number, r: () => number): number {
  if (a < 1) return gamma(a + 1, r) * (1 - r()) ** (1 / a);
  const d = a - 1 / 3, c = 1 / Math.sqrt(9 * d);
  for (;;) {
    const x = gaussian(r), v = (1 + c * x) ** 3;
    if (v > 0 && Math.log(1 - r()) < 0.5 * x * x + d - d * v + d * Math.log(v)) return d * v;
  }
}
export function sampleBeta(a: number, b: number, r: () => number): number { const x = gamma(a, r), y = gamma(b, r); return x + y > 0 ? x / (x + y) : 0.5; }

export interface RecoveryInput {
  claimCents: number;
  /** Closed cases with this vendor that paid something, and that were refused. */
  wins: number; losses: number;
  /** Share of the claim that came back in each paid case, 0 to 1. */
  shares: number[];
  /** Assumed chance before any case of your own, worth four cases. */
  priorWin: number;
  seed?: string; sims?: number;
}
export interface RecoveryValue { claimCents: number; ev: number; winMean: number; winLo: number; winHi: number; shareMean: number; p10: number; p50: number; p90: number; nothing: number; sims: number; cases: number }

const PRIOR_WEIGHT = 4, PRIOR_SHARE = 0.9;

/**
 * Win chance π ~ Beta(4π₀ + wins, 4(1−π₀) + losses). Share returned if won s ~ Beta(3.6 + Σs, 0.4 + Σ(1−s)).
 * EV = claim · E[π] · E[s] (they are independent). Percentiles come from simulating π, then won or not, then s.
 */
export function recoveryValue(input: RecoveryInput): RecoveryValue | null {
  const { claimCents, wins, losses, shares, seed = "overbill-ev", sims = 20000 } = input;
  assertCents([claimCents]);
  if (claimCents <= 0) return null;
  const prior = Math.min(0.99, Math.max(0.01, input.priorWin)), clamp = (s: number) => Math.min(1, Math.max(0, s));
  const a = PRIOR_WEIGHT * prior + Math.max(0, wins), b = PRIOR_WEIGHT * (1 - prior) + Math.max(0, losses);
  const c = PRIOR_WEIGHT * PRIOR_SHARE + neumaierSum(shares.map(clamp)), d = PRIOR_WEIGHT * (1 - PRIOR_SHARE) + neumaierSum(shares.map((v) => 1 - clamp(v)));
  const r = rng(seedOf(seed)), odds: number[] = [], out: number[] = [];
  for (let i = 0; i < sims; i++) {
    const p = sampleBeta(a, b, r), won = r() < p, s = sampleBeta(c, d, r);
    odds.push(p); out.push(won ? roundCents(claimCents * s) : 0);
  }
  const winMean = a / (a + b), shareMean = c / (c + d);
  return { claimCents, ev: roundCents(claimCents * winMean * shareMean), winMean, winLo: quantile(odds, 0.05), winHi: quantile(odds, 0.95), shareMean,
    p10: roundCents(quantile(out, 0.1)), p50: roundCents(quantile(out, 0.5)), p90: roundCents(quantile(out, 0.9)), nothing: out.filter((v) => v === 0).length / sims, sims, cases: wins + losses };
}
