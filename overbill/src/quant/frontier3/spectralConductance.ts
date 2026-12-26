/** Normalised graph Laplacian, Fiedler pair by deflated power iteration, and a sweep cut for Cheeger conductance. */
export type Adjacency = number[][];
const dot = (a: number[], b: number[]) => a.reduce((s, v, i) => s + v * b[i], 0);

export const degrees = (A: Adjacency) => A.map((r) => r.reduce((s, v) => s + v, 0));
export function normalizedLaplacian(A: Adjacency): number[][] {
  const d = degrees(A);
  return A.map((r, i) => r.map((v, j) => (i === j && d[i] > 0 ? 1 : 0) - (d[i] > 0 && d[j] > 0 ? v / Math.sqrt(d[i] * d[j]) : 0)));
}

export function components(A: Adjacency): number[][] {
  const seen = new Set<number>(), out: number[][] = [];
  for (let s = 0; s < A.length; s++) {
    if (seen.has(s)) continue;
    const group = [s]; seen.add(s);
    for (let k = 0; k < group.length; k++) A[group[k]].forEach((v, j) => { if (v > 0 && !seen.has(j)) { seen.add(j); group.push(j); } });
    out.push(group.sort((a, b) => a - b));
  }
  return out.sort((a, b) => b.length - a.length);
}

export function conductance(A: Adjacency, side: Set<number>): number {
  const d = degrees(A);
  let cut = 0, inside = 0, outside = 0;
  A.forEach((r, i) => { if (side.has(i)) inside += d[i]; else outside += d[i]; r.forEach((v, j) => { if (side.has(i) && !side.has(j)) cut += v; }); });
  const small = Math.min(inside, outside);
  return small > 0 ? cut / small : 1;
}

export interface Fiedler { lambda2: number; vector: number[]; lower: number; upper: number; conductance: number; cluster: number[] }

/** For a connected graph: λ₂/2 ≤ h(G) ≤ sweep-cut conductance ≤ √(2λ₂). */
export function fiedler(A: Adjacency, { maxIter = 20000, tol = 1e-9 } = {}): Fiedler | null {
  const n = A.length;
  if (n < 2 || components(A).length !== 1) return null;
  const d = degrees(A), L = normalizedLaplacian(A);
  const norm = Math.sqrt(d.reduce((a, b) => a + b, 0)), first = d.map((v) => Math.sqrt(v) / norm);
  const unit = (x: number[]) => { const p = dot(x, first), y = x.map((v, i) => v - p * first[i]), s = Math.sqrt(dot(y, y)); return y.map((v) => v / (s || 1)); };
  // The shift must exceed 2, the largest possible eigenvalue: with exactly 2 a two-vertex graph's target eigenspace would be removed.
  const SHIFT = 2.05;
  let x = unit(d.map((_, i) => Math.sin(i * 12.9898 + 1))), lambda2 = 2, converged = false;
  for (let it = 0; it < maxIter; it++) {
    const Lx = L.map((r) => dot(r, x)), next = dot(x, Lx);
    // Stop on the eigen-residual: a slowly moving estimate is not yet an eigenvector.
    const done = it > 20 && Math.hypot(...x.map((v, i) => Lx[i] - next * v)) < tol;
    lambda2 = next;
    if (done) { converged = true; break; }
    x = unit(x.map((v, i) => SHIFT * v - Lx[i]));
  }
  if (!converged) return null; // the bounds hold only for a converged eigenpair
  lambda2 = Math.max(0, lambda2);
  const order = x.map((_, i) => i).sort((a, b) => x[a] / Math.sqrt(d[a]) - x[b] / Math.sqrt(d[b]) || a - b);
  let best = Infinity, cluster: number[] = [];
  const side = new Set<number>();
  for (const i of order.slice(0, -1)) {
    side.add(i);
    const h = conductance(A, side);
    if (h < best) { best = h; cluster = [...side]; }
  }
  if (cluster.length > n / 2) cluster = order.filter((i) => !cluster.includes(i));
  return { lambda2, vector: x, lower: lambda2 / 2, upper: Math.sqrt(2 * lambda2), conductance: best, cluster: cluster.sort((a, b) => a - b) };
}
