import { welford } from "../level19/stable";
import { assertCents, mean, roundCents, studentCritical } from "../levels58/core";

/** Normal–Inverse-Gamma: the conjugate prior for a normal with unknown mean and variance. Units are cents and cents². */
export interface Nig { mu: number; kappa: number; alpha: number; beta: number }

/**
 * κₙ = κ₀+n · μₙ = (κ₀μ₀ + n·x̄)/κₙ · αₙ = α₀+n/2 · βₙ = β₀ + ½Σ(x−x̄)² + κ₀n(x̄−μ₀)²/(2κₙ)
 * Updating one bill at a time gives the same posterior as updating them all at once.
 */
export function nigUpdate(prior: Nig, cents: readonly number[]): Nig {
  assertCents(cents);
  const n = cents.length;
  if (!n) return { ...prior };
  const xbar = mean([...cents]), ss = welford(cents).m2, kappa = prior.kappa + n;
  return { mu: (prior.kappa * prior.mu + n * xbar) / kappa, kappa, alpha: prior.alpha + n / 2, beta: prior.beta + ss / 2 + (prior.kappa * n * (xbar - prior.mu) ** 2) / (2 * kappa) };
}

/** The assumed starting point: the vendor's first bill, give or take 10%, worth one bill of evidence. */
export function nigPrior(firstCents: number): Nig {
  assertCents([firstCents]);
  const s = Math.max(1, Math.abs(firstCents) * 0.1);
  return { mu: firstCents, kappa: 1, alpha: 2, beta: s * s };
}

export interface NigSummary { mean: number; /** Posterior expected charge variance β/(α−1), as a standard deviation in cents. */ sigma: number; lo: number; hi: number; df: number }

/** The next bill follows Student-t with 2α degrees of freedom, centre μ and scale² β(κ+1)/(ακ). */
export function nigSummary(p: Nig, level = 0.95): NigSummary {
  const df = 2 * p.alpha, half = studentCritical(1 - level, df) * Math.sqrt((p.beta * (p.kappa + 1)) / (p.alpha * p.kappa));
  return { mean: roundCents(p.mu), sigma: roundCents(Math.sqrt(p.beta / Math.max(p.alpha - 1, 0.5))), lo: roundCents(p.mu - half), hi: roundCents(p.mu + half), df };
}
