/** Hurst exponent from a detrended variogram and from bias-corrected rescaled range, plus the AR(1)/OU half-life of what is left after the trend. */
import { neumaierSum, welford } from "@/quant/level19/stable";

const mean = (x: number[]) => neumaierSum(x) / (x.length || 1);

function ols(x: number[], y: number[]) {
  const mx = mean(x), my = mean(y);
  let sxx = 0, sxy = 0, syy = 0;
  for (let i = 0; i < x.length; i++) { sxx += (x[i] - mx) ** 2; sxy += (x[i] - mx) * (y[i] - my); syy += (y[i] - my) ** 2; }
  const slope = sxx > 0 ? sxy / sxx : 0;
  return { slope, intercept: my - slope * mx, r2: sxx > 0 && syy > 0 ? (sxy * sxy) / (sxx * syy) : 0 };
}

/** Straight-line trend removed; `slope` is per step. */
export function detrend(x: number[]) {
  const t = x.map((_, i) => i), { slope, intercept } = ols(t, x);
  return { resid: x.map((v, i) => v - (intercept + slope * i)), slope, intercept };
}

/** E|X(t+τ) − X(t)|^q ∝ τ^(qH): H is the log–log slope over lags 1..maxLag divided by q. */
export function hurstVariogram(x: number[], { maxLag = Math.min(10, Math.floor(x.length / 4)), q = 2 } = {}) {
  const lags: number[] = [], v: number[] = [];
  for (let tau = 1; tau <= maxLag; tau++) {
    let s = 0; const m = x.length - tau;
    for (let t = 0; t < m; t++) s += Math.abs(x[t + tau] - x[t]) ** q;
    if (m > 0 && s > 0) { lags.push(Math.log(tau)); v.push(Math.log(s / m)); }
  }
  if (lags.length < 3) return null;
  const f = ols(lags, v);
  return { H: f.slope / q, r2: f.r2, lags: lags.length };
}

function logGamma(z: number): number {
  const g = [676.5203681218851, -1259.1392167224028, 771.32342877765313, -176.61502916214059, 12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7];
  if (z < 0.5) return Math.log(Math.PI / Math.sin(Math.PI * z)) - logGamma(1 - z);
  z -= 1;
  let a = 0.99999999999980993; const t = z + 7.5;
  g.forEach((c, i) => { a += c / (z + i + 1); });
  return 0.5 * Math.log(2 * Math.PI) + (z + 0.5) * Math.log(t) - t + Math.log(a);
}
/** Anis–Lloyd expected R/S of n independent steps; subtracting it removes the upward bias of R/S in short samples. */
export function expectedRS(n: number): number {
  let s = 0;
  for (let i = 1; i < n; i++) s += Math.sqrt((n - i) / i);
  return Math.exp(logGamma((n - 1) / 2) - 0.5 * Math.log(Math.PI) - logGamma(n / 2)) * s;
}

/** Mean R/S over the non-overlapping blocks of length n. R is the range of the cumulated deviations; S the block's standard deviation. */
function rescaledRange(steps: number[], n: number): number | null {
  const out: number[] = [];
  for (let b = 0; b + n <= steps.length; b += n) {
    const blk = steps.slice(b, b + n), { mean: m, m2 } = welford(blk), S = Math.sqrt(m2 / blk.length);
    let c = 0, hi = 0, lo = 0;
    for (const v of blk) { c += v - m; hi = Math.max(hi, c); lo = Math.min(lo, c); }
    if (S > 1e-12) out.push((hi - lo) / S);
  }
  return out.length ? mean(out) : null;
}
/** H = 0.5 + slope of log(R/S) − log E[R/S] against log n, so independent steps give 0.5 on average. Works on the increments of the level series. */
export function hurstRS(level: number[]) {
  const steps = level.slice(1).map((v, i) => v - level[i]), N = steps.length, sizes: number[] = [];
  for (let n = 4; n <= N; n = Math.max(n + 1, Math.round(n * 1.5))) sizes.push(n);
  const pts = sizes.flatMap((n) => { const rs = rescaledRange(steps, n); return rs ? [[Math.log(n), Math.log(rs) - Math.log(expectedRS(n))]] : []; });
  if (pts.length < 3) return null;
  const f = ols(pts.map((p) => p[0]), pts.map((p) => p[1]));
  return { H: 0.5 + f.slope, r2: f.r2, sizes: pts.length };
}

/** φ = Σ rₜrₜ₊₁ / Σ rₜ² over the same pairs: the exact least-squares AR(1) coefficient through the origin. */
export function ar1(r: number[]): number | null {
  let a = 0, b = 0;
  for (let t = 0; t < r.length - 1; t++) { a += r[t] * r[t + 1]; b += r[t] * r[t]; }
  return b > 1e-18 ? a / b : null;
}

export type Texture = "anti-persistent" | "diffusive" | "persistent";
export const BAND = 0.05;
export const classify = (H: number): Texture => (H < 0.5 - BAND ? "anti-persistent" : H > 0.5 + BAND ? "persistent" : "diffusive");

export interface Roughness {
  n: number; H: number; texture: Texture; hVariogram: number; hRS: number;
  /** Straight-line drift per step. */
  slope: number; phi: number;
  /** Steps for a gap from the trend line to halve; null when the gap does not shrink. */
  halfLife: number | null;
  /** Expected change in the level over the next k steps: trend plus the part of today's gap that reverts. */
  drift: (k: number) => number;
}
/** Needs 16 points. The levels are the series itself (e.g. a unit price per bill), not its changes. */
export function roughness(level: number[]): Roughness | null {
  const n = level.length;
  if (n < 16) return null;
  const { resid, slope } = detrend(level), v = hurstVariogram(resid), rs = hurstRS(resid), raw = ar1(resid);
  if (!v || !rs || raw === null) return null;
  const clip = (h: number) => Math.min(0.99, Math.max(0.01, h)), phi = Math.max(-0.99, Math.min(0.99, raw)), H = clip((v.H + rs.H) / 2), last = resid[n - 1];
  return { n, H, texture: classify(H), hVariogram: clip(v.H), hRS: clip(rs.H), slope, phi, halfLife: phi > 0 ? Math.log(0.5) / Math.log(phi) : null, drift: (k) => slope * k + (phi ** k - 1) * last };
}
