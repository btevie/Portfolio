/** Principal Component Pursuit (Candès, Li, Ma, Wright) by ADMM: min ‖L‖* + λ‖S‖₁ subject to L + S = M. */
export type Matrix = number[][];
const zip = (a: Matrix, f: (v: number, i: number, j: number) => number) => a.map((r, i) => r.map((v, j) => f(v, i, j)));
const transpose = (a: Matrix) => (a[0] ?? []).map((_, j) => a.map((r) => r[j]));
export const frobenius = (a: Matrix) => Math.sqrt(a.reduce((s, r) => s + r.reduce((t, v) => t + v * v, 0), 0));
export const softThreshold = (x: number, t: number) => Math.sign(x) * Math.max(0, Math.abs(x) - t);

/** One-sided Jacobi SVD (Hestenes): m = Σ s[k] · u[k] v[k]ᵀ, singular values largest first. */
export function svd(m: Matrix): { s: number[]; u: Matrix; v: Matrix } {
  if ((m[0]?.length ?? 0) > m.length) { const t = svd(transpose(m)); return { s: t.s, u: t.v, v: t.u }; }
  const cols = transpose(m), n = cols.length;
  const v = cols.map((_, i) => cols.map((_, j) => (i === j ? 1 : 0)));
  const rotate = (x: number[], y: number[], c: number, s: number) => { for (let k = 0; k < x.length; k++) { const a = x[k], b = y[k]; x[k] = c * a - s * b; y[k] = s * a + c * b; } };
  for (let sweep = 0; sweep < 60; sweep++) {
    let turned = false;
    for (let p = 0; p < n; p++) for (let q = p + 1; q < n; q++) {
      let a = 0, b = 0, g = 0;
      for (let k = 0; k < cols[p].length; k++) { a += cols[p][k] ** 2; b += cols[q][k] ** 2; g += cols[p][k] * cols[q][k]; }
      if (!(Math.abs(g) > 1e-14 * Math.sqrt(a * b))) continue;
      turned = true;
      const z = (b - a) / (2 * g), t = Math.sign(z || 1) / (Math.abs(z) + Math.hypot(z, 1)), c = 1 / Math.hypot(t, 1);
      rotate(cols[p], cols[q], c, t * c); rotate(v[p], v[q], c, t * c);
    }
    if (!turned) break;
  }
  const parts = cols.map((c, k) => ({ s: Math.hypot(...c), c, v: v[k] })).sort((x, y) => y.s - x.s);
  return { s: parts.map((p) => p.s), u: parts.map((p) => p.c.map((x) => (p.s > 0 ? x / p.s : 0))), v: parts.map((p) => p.v) };
}

/** Singular value thresholding: the proximal step of the nuclear norm. */
export function svt(m: Matrix, t: number): { out: Matrix; s: number[] } {
  const d = svd(m), s = d.s.map((x) => Math.max(0, x - t));
  return { s, out: zip(m, (_, i, j) => s.reduce((a, x, k) => (x > 0 ? a + x * d.u[k][i] * d.v[k][j] : a), 0)) };
}

export interface Rpca { L: Matrix; S: Matrix; rank: number; lambda: number; residual: number; iterations: number; converged: boolean }

export function rpca(M: Matrix, { lambda = 0, tol = 1e-9, maxIter = 1000 } = {}): Rpca {
  const m = M.length, n = M[0]?.length ?? 0, lam = lambda || 1 / Math.sqrt(Math.max(m, n, 1));
  const norm = frobenius(M), l1 = M.reduce((s, r) => s + r.reduce((t, v) => t + Math.abs(v), 0), 0);
  let L = zip(M, () => 0), S = zip(M, () => 0), Y = zip(M, () => 0);
  if (!(norm > 0)) return { L, S, rank: 0, lambda: lam, residual: 0, iterations: 0, converged: true };
  let mu = (m * n) / (4 * l1), rank = 0, residual = 1, it = 0;
  const cap = mu * 1e7;
  while (it < maxIter && residual > tol) {
    it++;
    const low = svt(zip(M, (v, i, j) => v - S[i][j] + Y[i][j] / mu), 1 / mu);
    L = low.out; rank = low.s.filter((x) => x > 0).length;
    S = zip(M, (v, i, j) => softThreshold(v - L[i][j] + Y[i][j] / mu, lam / mu));
    const gap = zip(M, (v, i, j) => v - L[i][j] - S[i][j]);
    Y = zip(Y, (v, i, j) => v + mu * gap[i][j]);
    residual = frobenius(gap) / norm;
    mu = Math.min(cap, mu * 1.05);
  }
  return { L, S, rank, lambda: lam, residual, iterations: it, converged: residual <= tol };
}
