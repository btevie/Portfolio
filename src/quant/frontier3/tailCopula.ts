/** Archimedean copulas fitted by inverting Kendall's τ, with their tail-dependence coefficients. */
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
  return Math.log(theta * g) - theta * (u + v) - 2 * Math.log(Math.abs(g - Math.expm1(-theta * u) * Math.expm1(-theta * v)));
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
