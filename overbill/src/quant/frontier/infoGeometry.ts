/** Fisher information, Fisher-Rao distance and natural-gradient steps for the Gaussian and Beta / Dirichlet families. */
import { neumaierSum, welford } from "@/quant/level19/stable";
export interface Gaussian { mu: number; sigma: number }
export interface Beta { a: number; b: number }

export function digamma(x: number): number {
  let r = 0;
  while (x < 6) { r -= 1 / x; x++; }
  const f = 1 / (x * x);
  return r + Math.log(x) - 0.5 / x - f * (1 / 12 - f * (1 / 120 - f * (1 / 252 - f * (1 / 240 - f / 132))));
}
export function trigamma(x: number): number {
  let r = 0;
  while (x < 6) { r += 1 / (x * x); x++; }
  const f = 1 / (x * x);
  return r + 1 / x + f / 2 + (f / x) * (1 / 6 - f * (1 / 30 - f * (1 / 42 - f / 30)));
}

export const fisherGaussian = ({ sigma }: Gaussian) => [[1 / sigma ** 2, 0], [0, 2 / sigma ** 2]];
export const fisherDirichlet = (alpha: number[]) => { const t = trigamma(neumaierSum(alpha)); return alpha.map((a, i) => alpha.map((_, j) => (i === j ? trigamma(a) : 0) - t)); };
export const fisherBeta = ({ a, b }: Beta) => fisherDirichlet([a, b]);

/** Closed form: the Gaussian family with this metric is a scaled hyperbolic half-plane. */
export function fisherRaoGaussian(p: Gaussian, q: Gaussian): number {
  return Math.SQRT2 * Math.acosh(1 + ((p.mu - q.mu) ** 2 / 2 + (p.sigma - q.sigma) ** 2) / (2 * p.sigma * q.sigma));
}

/** No closed form for Beta: the geodesic is found numerically by shortening a path in (log a, log b). */
export function fisherRaoBeta(p: Beta, q: Beta, segments = 12, rounds = 150): number {
  if (p.a > q.a || (p.a === q.a && p.b > q.b)) [p, q] = [q, p]; // one canonical direction, so the answer is exactly symmetric
  const at = (t: number) => [Math.log(p.a) + t * Math.log(q.a / p.a), Math.log(p.b) + t * Math.log(q.b / p.b)];
  const path = Array.from({ length: segments + 1 }, (_, i) => at(i / segments));
  const sq = (u: number[], v: number[]) => {
    const a = Math.exp((u[0] + v[0]) / 2), b = Math.exp((u[1] + v[1]) / 2), g = fisherBeta({ a, b });
    const d = [(v[0] - u[0]) * a, (v[1] - u[1]) * b];
    return Math.max(0, d[0] * d[0] * g[0][0] + 2 * d[0] * d[1] * g[0][1] + d[1] * d[1] * g[1][1]);
  };
  for (let r = 0; r < rounds; r++) for (let i = 1; i < segments; i++) {
    const energy = (pt: number[]) => sq(path[i - 1], pt) + sq(pt, path[i + 1]);
    for (const k of [0, 1]) {
      const h = 1e-4, move = (d: number) => { const v = [...path[i]]; v[k] += d; return v; };
      const mid = energy(path[i]), hi = energy(move(h)), lo = energy(move(-h));
      const curve = (hi - 2 * mid + lo) / (h * h);
      if (curve <= 0) continue;
      const next = move(Math.max(-0.2, Math.min(0.2, -(hi - lo) / (2 * h) / curve)));
      if (energy(next) < mid) path[i] = next;
    }
  }
  return path.slice(1).reduce((s, v, i) => s + Math.sqrt(sq(path[i], v)), 0);
}

const mean = (v: number[]) => neumaierSum(v) / v.length;

/** theta + eta * g^-1 * grad(mean log-likelihood). Sigma may at most halve or triple in one step. */
export function naturalStepGaussian(t: Gaussian, data: number[], eta = 0.2): Gaussian {
  const mu = t.mu + eta * mean(data.map((x) => x - t.mu));
  const sigma = t.sigma + (eta * mean(data.map((x) => (x - t.mu) ** 2 - t.sigma ** 2))) / (2 * t.sigma);
  return { mu, sigma: Math.min(3 * t.sigma, Math.max(t.sigma / 2, sigma)) };
}

export function naturalStepBeta(t: Beta, data: number[], eta = 0.2): Beta {
  const grad = [mean(data.map(Math.log)) - digamma(t.a) + digamma(t.a + t.b), mean(data.map((x) => Math.log(1 - x))) - digamma(t.b) + digamma(t.a + t.b)];
  const g = fisherBeta(t), det = g[0][0] * g[1][1] - g[0][1] ** 2;
  const da = (g[1][1] * grad[0] - g[0][1] * grad[1]) / det, db = (g[0][0] * grad[1] - g[0][1] * grad[0]) / det;
  let k = eta;
  while (t.a + k * da <= t.a / 2 || t.b + k * db <= t.b / 2) k /= 2; // stay inside the family
  return { a: t.a + k * da, b: t.b + k * db };
}

/** Method-of-moments Beta fit for shares in (0, 1). Null when they do not vary. */
export function fitBeta(shares: number[]): Beta | null {
  const v = shares.filter((x) => x > 0 && x < 1);
  if (v.length < 3) return null;
  const { mean: m, m2 } = welford(v), s2 = m2 / v.length;
  if (s2 < 1e-6) return null;
  const k = (m * (1 - m)) / s2 - 1;
  return k > 0 ? { a: m * k, b: (1 - m) * k } : null;
}
