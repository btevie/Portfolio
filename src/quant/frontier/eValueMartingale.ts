/**
 * Anytime-valid sequential testing. Null hypothesis: a vendor's bills are exchangeable (this one could have come in any order).
 * Each bill gets a conformal p-value for being unusually high, turned into an e-value, and bet on. By Ville's inequality
 * P(wealth ever reaches 1/alpha) <= alpha under the null, so looking after every bill is allowed.
 */
export interface Step { value: number; p: number; e: number; lambda: number; wealth: number }

/** Share of bills so far at least this high. Ties count fully, which only makes the test more cautious. */
export const conformalP = (seen: number[], x: number) => (seen.filter((v) => v >= x).length) / seen.length;
/** p-to-e calibrator 1/(2 sqrt p): its expectation under a uniform p is exactly 1. */
export const calibrate = (p: number) => 0.5 / Math.sqrt(p);

export const MIN_BET = 0.05, MAX_BET = 0.5;
/** GRAPA-style bet: the fraction that would have grown past wealth fastest. Uses earlier e-values only, so it is predictable. */
export function grapaBet(past: number[]): number {
  const slope = (l: number) => past.reduce((s, e) => s + (e - 1) / (1 + l * (e - 1)), 0);
  if (!past.length || slope(MIN_BET) <= 0) return MIN_BET;
  if (slope(MAX_BET) >= 0) return MAX_BET;
  let lo = MIN_BET, hi = MAX_BET;
  for (let i = 0; i < 50; i++) { const mid = (lo + hi) / 2; if (slope(mid) > 0) lo = mid; else hi = mid; }
  return lo;
}

/** `values` in the order the bills arrived. */
export function eProcess(values: number[]): Step[] {
  const past: number[] = [];
  let wealth = 1;
  return values.map((value, t) => {
    const p = conformalP(values.slice(0, t + 1), value), e = calibrate(p), lambda = grapaBet(past);
    wealth *= 1 + lambda * (e - 1);
    past.push(e);
    return { value, p, e, lambda, wealth };
  });
}

export const everCrossed = (steps: Step[], alpha = 0.05) => steps.findIndex((s) => s.wealth >= 1 / alpha);

/** e-BH: across many vendors, rejecting these keeps the false discovery rate at most alpha, whatever the dependence. Returns indices. */
export function eBH(e: number[], alpha = 0.05): number[] {
  const order = e.map((v, i) => [v, i] as const).sort((a, b) => b[0] - a[0]);
  let k = 0;
  order.forEach(([v], n) => { if (v >= e.length / (alpha * (n + 1))) k = n + 1; });
  return order.slice(0, k).map(([, i]) => i);
}
