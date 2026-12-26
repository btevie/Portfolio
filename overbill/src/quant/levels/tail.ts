/**
 * Level 10: peaks over threshold. Each value is a bill in basis points of that vendor's usual (15000 = 1.5×). The generalised
 * Pareto fit is the existing one in lib/quant/bill-shock; this adds the value at risk and expected shortfall read off it.
 */
import { fitTail } from "../../lib/quant/bill-shock";
import { assertCents } from "./cents";

export interface ShockTail {
  n: number; exceedances: number; shape: number; scale: number; thresholdBp: number;
  varBp: number; /** Null when the fitted tail is too heavy to have a mean (shape ≥ 1). */ esBp: number | null;
  /** Chance that a bill comes in above this many basis points of usual. */ above: (bp: number) => number;
}

export function shockTail(ratiosBp: number[], level = 0.95): ShockTail | null {
  assertCents(ratiosBp);
  const { fit } = fitTail(ratiosBp.map((v) => v / 10_000));
  if (!fit) return null;
  const { n, k, threshold: u, shape: xi, scale } = fit, odds = (n / k) * (1 - level);
  // Below the threshold the fit says nothing, so a level that shallow is read straight off the history.
  const sorted = [...ratiosBp].sort((a, b) => a - b);
  const q = odds >= 1 ? sorted[Math.ceil(level * n) - 1] / 10_000 : u + (Math.abs(xi) < 1e-9 ? -scale * Math.log(odds) : (scale / xi) * (odds ** -xi - 1));
  const es = xi < 1 ? (q + scale - xi * u) / (1 - xi) : null;
  return {
    n, exceedances: k, shape: xi, scale, thresholdBp: Math.round(u * 10_000), varBp: Math.round(q * 10_000),
    esBp: es === null ? null : Math.round(Math.max(es, q) * 10_000), above: (bp) => fit.above(bp / 10_000),
  };
}
