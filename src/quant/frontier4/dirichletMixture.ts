/** Dirichlet-process mixture of diagonal Gaussians, fitted by collapsed Gibbs sampling (Neal's algorithm 3), with truncated stick-breaking weights read off the posterior partition. */
import { seededRng } from "@/lib/quant/extreme/core";

export interface Options { alpha?: number; sigma2?: number; s02?: number; sweeps?: number; burn?: number; seed?: string; truncation?: number }
export const DEFAULTS = { alpha: 1, sigma2: 0.1, s02: 1, sweeps: 80, burn: 30, truncation: 10 };

const logN = (x: number, m: number, v: number) => -0.5 * (Math.log(2 * Math.PI * v) + (x - m) ** 2 / v);

interface Cluster { n: number; sum: number[] }
/** log of each existing cluster's n·p(x | cluster) followed by α·p(x | new cluster): the unnormalised Chinese-restaurant weights. */
function weights(x: number[], clusters: Cluster[], alpha: number, sigma2: number, s02: number): number[] {
  const out = clusters.map((c) => {
    const prec = 1 / s02 + c.n / sigma2, v = 1 / prec;
    return Math.log(c.n) + x.reduce((s, xd, d) => s + logN(xd, (c.sum[d] / sigma2) * v, v + sigma2), 0);
  });
  out.push(Math.log(alpha) + x.reduce((s, xd) => s + logN(xd, 0, s02 + sigma2), 0));
  return out;
}
function softmax(lw: number[]): number[] {
  const m = Math.max(...lw), e = lw.map((v) => Math.exp(v - m)), z = e.reduce((a, b) => a + b, 0);
  return e.map((v) => v / z);
}

export interface Dpmm {
  n: number; alpha: number;
  /** Posterior mean number of clusters over the retained sweeps, and the full distribution P(K = k), k = 1.. */
  kMean: number; kMode: number; kDist: number[];
  /** Truncated stick-breaking posterior-mean weights of the final partition (largest cluster first) and the mass left for unseen clusters. */
  weights: number[]; leftover: number;
  clusters: { size: number; mean: number[] }[];
  /** P(the target vector starts a new cluster), averaged over sweeps; null when no target was given. */
  orphan: number | null;
}

/** X holds n points of d features, already standardised. Features are assumed independent inside a cluster with known variance σ², and cluster centres drawn from N(0, s0²). */
export function fitDpmm(X: number[][], target?: number[], opts: Options = {}): Dpmm | null {
  const n = X.length, d = X[0]?.length ?? 0;
  const { alpha, sigma2, s02, sweeps, burn, truncation } = { ...DEFAULTS, ...opts };
  if (n < 2 || !d || alpha <= 0) return null;
  const rng = seededRng(opts.seed ?? "overbill-dpmm"), z = new Array<number>(n).fill(0);
  const clusters: Cluster[] = [{ n: n, sum: Array.from({ length: d }, (_, j) => X.reduce((s, r) => s + r[j], 0)) }];
  const kCount = new Map<number, number>(); let orphanSum = 0, kept = 0;
  for (let s = 0; s < sweeps; s++) {
    for (let i = 0; i < n; i++) {
      const c = clusters[z[i]]; c.n--; c.sum = c.sum.map((v, j) => v - X[i][j]);
      if (c.n === 0) { clusters.splice(z[i], 1); for (let m = 0; m < n; m++) if (z[m] > z[i]) z[m]--; }
      const pr = softmax(weights(X[i], clusters, alpha, sigma2, s02)); let u = rng(), k = 0;
      while (k < pr.length - 1 && u > pr[k]) { u -= pr[k]; k++; }
      if (k === clusters.length) clusters.push({ n: 0, sum: new Array(d).fill(0) });
      clusters[k].n++; clusters[k].sum = clusters[k].sum.map((v, j) => v + X[i][j]); z[i] = k;
    }
    if (s >= burn) {
      kept++; kCount.set(clusters.length, (kCount.get(clusters.length) ?? 0) + 1);
      if (target) { const pr = softmax(weights(target, clusters, alpha, sigma2, s02)); orphanSum += pr[pr.length - 1]; }
    }
  }
  const kMax = Math.max(...kCount.keys()), kDist = Array.from({ length: kMax }, (_, k) => (kCount.get(k + 1) ?? 0) / kept);
  const sizes = clusters.map((c, i) => ({ size: c.n, mean: c.sum.map((v) => v / c.n), i })).sort((a, b) => b.size - a.size || a.i - b.i);
  // Posterior mean of each stick V_k ~ Beta(1 + m_k, α + Σ_{j>k} m_j); weight_k = V_k Π_{j<k}(1 − V_j), cut at the truncation level.
  const tail = sizes.map((_, k) => sizes.slice(k + 1).reduce((a, b) => a + b.size, 0));
  let rest = 1; const w: number[] = [];
  sizes.slice(0, truncation).forEach((c, k) => { const v = (1 + c.size) / (1 + alpha + c.size + tail[k]); w.push(rest * v); rest *= 1 - v; });
  return { n, alpha, kMean: [...kCount].reduce((s, [k, c]) => s + (k * c) / kept, 0), kMode: kDist.indexOf(Math.max(...kDist)) + 1, kDist, weights: w, leftover: rest,
    clusters: sizes.map(({ size, mean }) => ({ size, mean })), orphan: target ? orphanSum / kept : null };
}
