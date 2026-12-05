import { D } from "../../audit/money";
import { sha256Hex } from "../../state-ledger";

/** Money crosses into this folder as integer hundredths and leaves it the same way. Probabilities and states are floats. */
export function toCents(v: string | undefined): number {
  const n = D(v).times(100).toDecimalPlaces(0).toNumber();
  return Number.isSafeInteger(n) ? n : 0;
}
export const centsToString = (c: number): string => D(Math.round(c)).div(100).toFixed(2);

/** mulberry32 seeded from a SHA-256 of the seed text: the same inputs always give the same stream. */
export function seededRng(seed: string): () => number {
  let a = parseInt(sha256Hex(seed).slice(0, 8), 16) >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export const gaussian = (rng: () => number): number => Math.sqrt(-2 * Math.log(1 - rng())) * Math.cos(2 * Math.PI * rng());

export const mean = (x: number[]) => (x.length ? x.reduce((a, b) => a + b, 0) / x.length : 0);
export function quantile(sorted: number[], q: number): number {
  if (!sorted.length) return 0;
  const p = (sorted.length - 1) * q, lo = Math.floor(p), hi = Math.ceil(p);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (p - lo);
}
export const median = (x: number[]) => quantile([...x].sort((a, b) => a - b), 0.5);

/** Inverse standard normal CDF (Acklam's rational approximation, error about 1e-9). */
export function normInv(p: number): number {
  if (!(p > 0 && p < 1)) return p >= 1 ? 8 : -8;
  const a = [-39.69683028665376, 220.9460984245205, -275.9285104469687, 138.357751867269, -30.66479806614716, 2.506628277459239];
  const b = [-54.47609879822406, 161.5858368580409, -155.6989798598866, 66.80131188771972, -13.28068155288572];
  const c = [-0.007784894002430293, -0.3223964580411365, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783];
  const d = [0.007784695709041462, 0.3224671290700398, 2.445134137142996, 3.754408661907416];
  if (p < 0.02425 || p > 0.97575) {
    const q = Math.sqrt(-2 * Math.log(Math.min(p, 1 - p)));
    const v = (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
    return p < 0.5 ? v : -v;
  }
  const q = p - 0.5, r = q * q;
  return ((((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q) / (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
}

/** Upper tail of the chi-square distribution for whole degrees of freedom (exact recurrence). */
export function chiSquareSf(x: number, k: number): number {
  if (!(x > 0) || k < 1) return 1;
  const h = x / 2;
  let a = k % 2 ? 0.5 : 1;
  // Q(1/2,h) = erfc(√h); Q(1,h) = e^-h
  let q = k % 2 ? erfc(Math.sqrt(h)) : Math.exp(-h);
  let term = k % 2 ? Math.exp(-h) * Math.sqrt(h) / (Math.sqrt(Math.PI) / 2) : Math.exp(-h) * h;
  while (a < k / 2) { q += term; a += 1; term *= h / (a); }
  return Math.min(1, Math.max(0, q));
}
function erfc(x: number): number {
  const t = 1 / (1 + 0.5 * Math.abs(x));
  const r = t * Math.exp(-x * x - 1.26551223 + t * (1.00002368 + t * (0.37409196 + t * (0.09678418 + t * (-0.18628806 + t * (0.27886807 + t * (-1.13520398 + t * (1.48851587 + t * (-0.82215223 + t * 0.17087277)))))))));
  return x >= 0 ? r : 2 - r;
}
