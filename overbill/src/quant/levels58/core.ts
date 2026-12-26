/** Shared pieces for levels 5 to 8. Money goes in and comes out as safe-integer cents; floats exist only inside the statistics. No dependencies beyond the dependency-free stats core. */
export { rng, seedOf, mean, median, sd, mad, quantile, normCdf, benjaminiHochberg, chiSquareP, pText } from "../../lib/quant/stats-core";

export function assertCents(x: readonly number[]): void {
  for (const v of x) if (!Number.isSafeInteger(v)) throw new RangeError(`not an integer number of cents: ${v}`);
}
/** Half away from zero, so a credit rounds like a charge. */
export const roundCents = (v: number): number => (v < 0 ? -Math.round(-v) : Math.round(v)) + 0;

export function gaussian(r: () => number): number { return Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r()); }

function lgamma(x: number): number {
  const c = [76.18009172947146, -86.50532032941677, 24.01409824083091, -1.231739572450155, 0.001208650973866179, -0.000005395239384953];
  let y = x, ser = 1.000000000190015;
  const t = x + 5.5 - (x + 0.5) * Math.log(x + 5.5);
  for (const k of c) ser += k / ++y;
  return -t + Math.log((2.5066282746310005 * ser) / x);
}
/** Regularised incomplete beta I_x(a, b), by Lentz's continued fraction. */
export function betaInc(x: number, a: number, b: number): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  if (x > (a + 1) / (a + b + 2)) return 1 - betaInc(1 - x, b, a);
  const tiny = 1e-30;
  let c = 1, d = 1 - ((a + b) * x) / (a + 1);
  d = 1 / (Math.abs(d) < tiny ? tiny : d);
  let h = d;
  for (let m = 1; m <= 300; m++) {
    const steps = [(m * (b - m) * x) / ((a + 2 * m - 1) * (a + 2 * m)), (-(a + m) * (a + b + m) * x) / ((a + 2 * m) * (a + 2 * m + 1))];
    let delta = 1;
    for (const s of steps) {
      d = 1 + s * d; d = 1 / (Math.abs(d) < tiny ? tiny : d);
      c = 1 + s / c; if (Math.abs(c) < tiny) c = tiny;
      delta = d * c; h *= delta;
    }
    if (Math.abs(delta - 1) < 1e-12) break;
  }
  return (Math.exp(lgamma(a + b) - lgamma(a) - lgamma(b) + a * Math.log(x) + b * Math.log(1 - x)) * h) / a;
}
export const studentTwoSidedP = (t: number, df: number): number => betaInc(df / (df + t * t), df / 2, 0.5);
/** t such that P(|T| > t) = alpha. */
export function studentCritical(alpha: number, df: number): number {
  let lo = 0, hi = 1;
  while (studentTwoSidedP(hi, df) > alpha && hi < 1e8) hi *= 2;
  for (let i = 0; i < 80; i++) { const mid = (lo + hi) / 2; if (studentTwoSidedP(mid, df) > alpha) lo = mid; else hi = mid; }
  return hi;
}
