/** Kernelized Stein discrepancy against a normal or gamma reference, and Cornish–Fisher tail quantiles that keep skew and excess kurtosis. */
import { gaussian, normInv, seededRng } from "@/lib/quant/extreme/core";

export type Ref = { kind: "normal"; mu: number; sigma: number } | { kind: "gamma"; shape: number; scale: number };

/** ∇ₓ log p₀(x): −(x − μ)/σ² for the normal, (k − 1)/x − 1/θ for the gamma (support x > 0). */
export const score = (r: Ref, x: number) => (r.kind === "normal" ? -(x - r.mu) / r.sigma ** 2 : (r.shape - 1) / x - 1 / r.scale);

const mean = (x: number[]) => x.reduce((a, b) => a + b, 0) / (x.length || 1);
const variance = (x: number[]) => { const m = mean(x); return x.reduce((a, b) => a + (b - m) ** 2, 0) / Math.max(1, x.length - 1); };

/** Moment fit of the reference family; null when the data cannot be that family (gamma needs positive values with spread). */
export function fitRef(x: number[], kind: Ref["kind"]): Ref | null {
  const m = mean(x), v = variance(x);
  if (!(v > 1e-18)) return null;
  if (kind === "normal") return { kind, mu: m, sigma: Math.sqrt(v) };
  return m > 0 && x.every((a) => a > 0) ? { kind, shape: (m * m) / v, scale: v / m } : null;
}

/** Median pairwise distance, the usual bandwidth. */
export function medianBandwidth(x: number[]): number {
  const d: number[] = [];
  for (let i = 0; i < x.length; i++) for (let j = i + 1; j < x.length; j++) d.push(Math.abs(x[i] - x[j]));
  d.sort((a, b) => a - b);
  return d.length ? Math.max(d[Math.floor(d.length / 2)], 1e-9) : 1;
}

/** Stein kernel uₚ(x,y) for the RBF kernel k = exp(−(x−y)²/2h²) in one dimension: sₓ s_y k + sₓ ∂_y k + s_y ∂ₓ k + ∂ₓ∂_y k. */
export function steinKernel(r: Ref, x: number, y: number, h: number): number {
  const k = Math.exp(-((x - y) ** 2) / (2 * h * h)), sx = score(r, x), sy = score(r, y), d = x - y;
  return (sx * sy + (sx * d) / (h * h) - (sy * d) / (h * h) + 1 / (h * h) - (d * d) / h ** 4) * k;
}
/** Unbiased (U-statistic, off-diagonal) estimate of KSD²(Q, P₀); it can dip below zero for a close fit. */
export function ksd2(x: number[], r: Ref, h = medianBandwidth(x)): number | null {
  const n = x.length;
  if (n < 2 || (r.kind === "gamma" && x.some((a) => !(a > 0)))) return null;
  let s = 0;
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) if (i !== j) s += steinKernel(r, x[i], x[j], h);
  return s / (n * (n - 1));
}

/** Marsaglia–Tsang gamma sampler. */
export function gammaDraw(rng: () => number, shape: number, scale: number): number {
  if (shape < 1) return gammaDraw(rng, shape + 1, scale) * rng() ** (1 / shape);
  const d = shape - 1 / 3, c = 1 / Math.sqrt(9 * d);
  for (;;) {
    const z = gaussian(rng), v = (1 + c * z) ** 3;
    if (v > 0 && Math.log(1 - rng()) < 0.5 * z * z + d - d * v + d * Math.log(v)) return d * v * scale;
  }
}

export interface Ksd { kind: Ref["kind"]; ref: Ref; ksd2: number; /** Parametric bootstrap with the reference refitted each time. */ p: number; n: number }
export function ksdTest(x: number[], kind: Ref["kind"], { draws = 200, seed = "overbill-ksd" } = {}): Ksd | null {
  const ref = fitRef(x, kind), obs = ref && ksd2(x, ref);
  if (!ref || obs === null) return null;
  const rng = seededRng(`${seed}:${kind}`); let atLeast = 0, used = 0;
  for (let b = 0; b < draws; b++) {
    const sim = Array.from({ length: x.length }, () => (ref.kind === "normal" ? ref.mu + ref.sigma * gaussian(rng) : gammaDraw(rng, ref.shape, ref.scale)));
    const rb = fitRef(sim, kind), v = rb && ksd2(sim, rb);
    if (v === null || v === undefined) continue;
    used++; if (v >= obs) atLeast++;
  }
  return { kind, ref, ksd2: obs, p: (1 + atLeast) / (1 + used), n: x.length };
}

/** z + (z²−1)γ₁/6 + (z³−3z)γ₂/24 − (2z³−5z)γ₁²/36. */
export const cfPoly = (z: number, g1: number, g2: number) => z + ((z * z - 1) * g1) / 6 + ((z ** 3 - 3 * z) * g2) / 24 - ((2 * z ** 3 - 5 * z) * g1 * g1) / 36;
/** The expansion is only a quantile function while it is increasing on [0, z]; beyond that the Gaussian z is kept. */
export function cornishFisher(alpha: number, skew: number, exKurt: number) {
  const z = normInv(alpha);
  let valid = true;
  for (let i = 0; i <= 40; i++) { const s = (z * i) / 40; if (1 + (s * skew) / 3 + ((s * s - 1) * exKurt) / 8 - ((6 * s * s - 5) * skew * skew) / 36 <= 0) { valid = false; break; } }
  return { z, zcf: valid ? cfPoly(z, skew, exKurt) : z, valid };
}

export interface Tail { n: number; mean: number; sd: number; skew: number; exKurt: number; alpha: number; z: number; zcf: number; valid: boolean; varNormal: number; varCf: number }
/** Upper-tail value at level α from the sample's own mean, standard deviation, skewness and excess kurtosis. */
export function tailVar(x: number[], alpha = 0.95): Tail | null {
  const n = x.length, m = mean(x), v = variance(x);
  if (n < 8 || !(v > 1e-18)) return null;
  const pop = x.reduce((a, b) => a + (b - m) ** 2, 0) / n, skew = x.reduce((a, b) => a + (b - m) ** 3, 0) / n / pop ** 1.5, exKurt = x.reduce((a, b) => a + (b - m) ** 4, 0) / n / pop ** 2 - 3;
  const sd = Math.sqrt(v), cf = cornishFisher(alpha, skew, exKurt);
  return { n, mean: m, sd, skew, exKurt, alpha, ...cf, varNormal: m + sd * cf.z, varCf: m + sd * cf.zcf };
}
