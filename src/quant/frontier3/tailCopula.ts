/** Archimedean copulas fitted by inverting Kendall's τ, with their tail-dependence coefficients. */
import { seededRng } from "@/lib/quant/extreme/core";

export type Family = "gumbel" | "clayton" | "frank";
const MAX_THETA = 50;

export const pseudoObservations = (x: number[]) => x.map((v) => x.filter((o) => o <= v).length / (x.length + 1));

/** Kendall's τ-b (ties corrected); null when either series never varies. */
export function kendallTau(x: number[], y: number[]): number | null {
  let s = 0, nx = 0, ny = 0;
  for (let i = 0; i < x.length; i++) for (let j = i + 1; j < x.length; j++) {
    const a = Math.sign(x[i] - x[j]), b = Math.sign(y[i] - y[j]);
    s += a * b; nx += a * a; ny += b * b;
  }
  return nx && ny ? Math.max(-1, Math.min(1, s / Math.sqrt(nx * ny))) : null;
}

/** Debye function D₁(θ) by Simpson's rule. */
function debye(t: number): number {
  const f = (x: number) => (Math.abs(x) < 1e-12 ? 1 : x / Math.expm1(x)), n = 200, h = t / n;
  let s = f(0) + f(t);
  for (let i = 1; i < n; i++) s += (i % 2 ? 4 : 2) * f(i * h);
  return (s * h) / 3 / t;
}
export const frankTau = (theta: number) => (Math.abs(theta) < 1e-6 ? theta / 9 : 1 - (4 / theta) * (1 - debye(theta)));

/** Gumbel and Clayton only describe positive dependence: τ ≤ 0 maps to independence (θ = 1 and θ = 0). */
export const gumbelTheta = (tau: number) => (tau <= 0 ? 1 : Math.min(MAX_THETA, 1 / Math.max(1e-9, 1 - tau)));
export const claytonTheta = (tau: number) => (tau <= 0 ? 0 : Math.min(MAX_THETA, (2 * tau) / Math.max(1e-9, 1 - tau)));
export function frankTheta(tau: number): number {
  let lo = -MAX_THETA, hi = MAX_THETA;
  for (let i = 0; i < 60; i++) { const mid = (lo + hi) / 2; if (frankTau(mid) < tau) lo = mid; else hi = mid; }
  return (lo + hi) / 2;
}

export const upperTail = (family: Family, theta: number) => (family === "gumbel" ? Math.max(0, Math.min(1, 2 - 2 ** (1 / theta))) : 0);
export const lowerTail = (family: Family, theta: number) => (family === "clayton" && theta > 0 ? 2 ** (-1 / theta) : 0);

export function logDensity(family: Family, theta: number, u: number, v: number): number {
  if (family === "clayton") return theta < 1e-8 ? 0 : Math.log1p(theta) - (1 + theta) * Math.log(u * v) - (2 + 1 / theta) * Math.log(u ** -theta + v ** -theta - 1);
  if (family === "gumbel") {
    const a = -Math.log(u), b = -Math.log(v), s = a ** theta + b ** theta, w = s ** (1 / theta);
    return -w + a + b + (theta - 1) * Math.log(a * b) + (1 / theta - 2) * Math.log(s) + Math.log(w + theta - 1);
  }
  if (Math.abs(theta) < 1e-6) return 0;
  const g = -Math.expm1(-theta);
  // The denominator g − (1−e^{−θu})(1−e^{−θv}) is rewritten as a sum of two same-sign terms (as in hFunction), so strong dependence cannot cancel it to zero.
  const p = Math.exp(-theta * u) * Math.expm1(-theta * v), q = Math.exp(-theta * v) * Math.expm1(-theta * (1 - v));
  return Math.log(theta * g) - theta * (u + v) - 2 * Math.log(Math.abs(p + q));
}

export interface Fit { family: Family; theta: number; logLik: number; lambdaU: number; lambdaL: number }
export interface TailPair { tau: number; fits: Fit[]; best: Fit; gumbelLambdaU: number }

export function fitPair(x: number[], y: number[]): TailPair | null {
  const tau = kendallTau(x, y);
  if (x.length < 8 || x.length !== y.length || tau === null) return null;
  const u = pseudoObservations(x), v = pseudoObservations(y);
  const fits = ([["gumbel", gumbelTheta(tau)], ["clayton", claytonTheta(tau)], ["frank", frankTheta(tau)]] as [Family, number][])
    .map(([family, theta]) => ({ family, theta, logLik: u.reduce((s, a, i) => s + logDensity(family, theta, a, v[i]), 0), lambdaU: upperTail(family, theta), lambdaL: lowerTail(family, theta) }));
  return { tau, fits, best: fits.reduce((a, b) => (b.logLik > a.logLik ? b : a)), gumbelLambdaU: fits[0].lambdaU };
}

/** ∂C/∂u: the distribution of v once u is known. */
export function hFunction(family: Family, theta: number, v: number, u: number): number {
  let out = v;
  // Written in logs, and for Frank as P / (P + Q), so strong dependence neither overflows nor cancels.
  if (family === "clayton" && theta > 1e-8) { const p = -theta * Math.log(u), q = -theta * Math.log(v), m = Math.max(p, q); out = Math.exp((1 + 1 / theta) * p - (1 + 1 / theta) * (m + Math.log(Math.exp(p - m) + Math.exp(q - m) - Math.exp(-m)))); }
  if (family === "gumbel") { const a = -Math.log(u), b = -Math.log(v), m = Math.max(a, b), w = m * ((a / m) ** theta + (b / m) ** theta) ** (1 / theta); out = Math.exp(a - w + (theta - 1) * Math.log(a / w)); }
  if (family === "frank" && Math.abs(theta) > 1e-6) { const p = Math.exp(-theta * u) * Math.expm1(-theta * v), q = Math.exp(-theta * v) * Math.expm1(-theta * (1 - v)); out = p / (p + q); }
  return Math.min(1 - 1e-10, Math.max(1e-10, out));
}
export function hInverse(family: Family, theta: number, p: number, u: number): number {
  let lo = 1e-10, hi = 1 - 1e-10;
  for (let i = 0; i < 45; i++) { const mid = (lo + hi) / 2; if (hFunction(family, theta, mid, u) < p) lo = mid; else hi = mid; }
  return (lo + hi) / 2;
}

export interface Vine { root: number; edges: [Fit, Fit, Fit]; jointSurge: number; level: number }

/** Three-variable C-vine: the variable most tied to the others is the root. `jointSurge` = P(both others above `level` | root above it), by seeded simulation. */
export function fitVine(x: [number[], number[], number[]], { level = 0.9, draws = 4000, seed = "overbill-vine" } = {}): Vine | null {
  const ties = x.map((a, i) => x.reduce((s, b, j) => (i === j ? s : s + Math.abs(kendallTau(a, b) ?? 0)), 0));
  const root = ties.indexOf(Math.max(...ties)), [a, b] = [0, 1, 2].filter((i) => i !== root);
  const ra = fitPair(x[root], x[a]), rb = fitPair(x[root], x[b]);
  if (!ra || !rb) return null;
  const u = x.map(pseudoObservations);
  const given = (i: number, f: Fit) => u[i].map((v, k) => hFunction(f.family, f.theta, v, u[root][k]));
  const last = fitPair(given(a, ra.best), given(b, rb.best));
  if (!last) return null;
  const rng = seededRng(`${seed}:${x.flat().join(",")}`), c = last.best;
  let both = 0;
  for (let n = 0; n < draws; n++) {
    const r = Math.min(1 - 1e-10, level + (1 - level) * rng()), w = rng(), t = hInverse(c.family, c.theta, rng(), w);
    if (hInverse(ra.best.family, ra.best.theta, w, r) > level && hInverse(rb.best.family, rb.best.theta, t, r) > level) both++;
  }
  return { root, edges: [ra.best, rb.best, c], jointSurge: both / draws, level };
}
