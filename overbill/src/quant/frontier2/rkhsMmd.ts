/** Kernel two-sample test: multi-scale RBF and rational-quadratic MMD, the centred Gram spectrum, and a wild bootstrap. */
import { neumaierSum } from "@/quant/level19/stable";
import { median, seededRng } from "@/lib/quant/extreme/core";

export type Vec = number[];
const sq = (a: Vec, b: Vec) => a.reduce((s, x, i) => s + (x - b[i]) ** 2, 0);
export function mixtureKernel(bandwidth: number, scales = [0.5, 1, 2], mix = 1) {
  return (a: Vec, b: Vec) => {
    const d = sq(a, b);
    return scales.reduce((s, k) => { const l = (k * bandwidth) ** 2; return s + Math.exp(-d / (2 * l)) + (1 + d / (2 * mix * l)) ** -mix; }, 0) / (2 * scales.length);
  };
}

/** Eigenvalues of a symmetric matrix (cyclic Jacobi), largest first. */
export function eigenvalues(m: number[][], sweeps = 50): number[] {
  const a = m.map((r) => [...r]), n = a.length;
  for (let s = 0; s < sweeps; s++) {
    let off = 0;
    for (let p = 0; p < n; p++) for (let q = p + 1; q < n; q++) off += a[p][q] ** 2;
    if (off < 1e-20) break;
    for (let p = 0; p < n; p++) for (let q = p + 1; q < n; q++) {
      if (Math.abs(a[p][q]) < 1e-15) continue;
      const th = (a[q][q] - a[p][p]) / (2 * a[p][q]);
      const t = Math.sign(th || 1) / (Math.abs(th) + Math.hypot(th, 1)), c = 1 / Math.hypot(t, 1), sn = t * c;
      for (let k = 0; k < n; k++) { const u = a[k][p], v = a[k][q]; a[k][p] = c * u - sn * v; a[k][q] = sn * u + c * v; }
      for (let k = 0; k < n; k++) { const u = a[p][k], v = a[q][k]; a[p][k] = c * u - sn * v; a[q][k] = sn * u + c * v; }
    }
  }
  return a.map((r, i) => r[i]).sort((x, y) => y - x);
}

export interface Mmd { unbiased: number; biased: number; p: number; spectrum: number[]; bandwidth: number }

/** `unbiased` is the U-statistic and can be slightly below 0 when the samples look alike; `biased` never is. */
export function mmdTest(x: Vec[], y: Vec[], { draws = 500, seed = "overbill-mmd" } = {}): Mmd | null {
  const m = x.length, n = y.length;
  if (m < 2 || n < 2) return null;
  const z = [...x, ...y], N = m + n;
  const dist = z.flatMap((a, i) => z.slice(i + 1).map((b) => Math.sqrt(sq(a, b)))).filter((d) => d > 0);
  const bandwidth = dist.length ? median(dist) : 1;
  const k = mixtureKernel(bandwidth), K = z.map((a) => z.map((b) => k(a, b)));
  const block = (r0: number, r1: number, c0: number, c1: number, diag: boolean) => {
    let s = 0;
    for (let i = r0; i < r1; i++) for (let j = c0; j < c1; j++) if (diag || i !== j) s += K[i][j];
    return s;
  };
  const xy = (2 * block(0, m, m, N, true)) / (m * n);
  const unbiased = block(0, m, 0, m, false) / (m * (m - 1)) + block(m, N, m, N, false) / (n * (n - 1)) - xy;
  const biased = Math.max(0, block(0, m, 0, m, true) / (m * m) + block(m, N, m, N, true) / (n * n) - xy);
  const row = K.map((r) => neumaierSum(r) / N), all = neumaierSum(row) / N;
  const C = K.map((r, i) => r.map((v, j) => v - row[i] - row[j] + all));
  const weight = z.map((_, i) => (i < m ? 1 / m : -1 / n));
  const form = (v: number[]) => v.reduce((s, vi, i) => s + vi * v.reduce((t, vj, j) => (i === j ? t : t + vj * C[i][j]), 0), 0);
  const observed = form(weight), rng = seededRng(seed);
  let above = 0;
  for (let b = 0; b < draws; b++) if (form(weight.map((w) => (rng() < 0.5 ? -w : w))) >= observed - 1e-12) above++;
  return { unbiased, biased, p: (1 + above) / (1 + draws), spectrum: eigenvalues(C).map((v) => v / N), bandwidth };
}
