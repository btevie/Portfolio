/** Entropy-regularised optimal transport (Sinkhorn-Knopp, in the log domain so a small epsilon cannot underflow). */
export interface Transport { plan: number[][]; cost: number; iterations: number }

const logSumExp = (v: number[]) => { const m = Math.max(...v); return m === -Infinity ? m : m + Math.log(v.reduce((s, x) => s + Math.exp(x - m), 0)); };

export function sinkhorn(a: number[], b: number[], C: number[][], eps = 0.01, maxIter = 300, tol = 1e-9): Transport {
  const f = a.map(() => 0), g = b.map(() => 0);
  let it = 0;
  for (; it < maxIter; it++) {
    for (let i = 0; i < a.length; i++) f[i] = eps * (Math.log(a[i]) - logSumExp(g.map((gj, j) => (gj - C[i][j]) / eps)));
    for (let j = 0; j < b.length; j++) g[j] = eps * (Math.log(b[j]) - logSumExp(f.map((fi, i) => (fi - C[i][j]) / eps)));
    if (it % 10 === 9 && a.every((ai, i) => Math.abs(g.reduce((s, gj, j) => s + Math.exp((f[i] + gj - C[i][j]) / eps), 0) - ai) < tol)) break;
  }
  const plan = round(a.map((_, i) => b.map((__, j) => Math.exp((f[i] + g[j] - C[i][j]) / eps))), a, b);
  return { plan, cost: plan.reduce((s, row, i) => s + row.reduce((t, p, j) => t + p * C[i][j], 0), 0), iterations: it };
}

/** Altschuler-Weed-Rigollet rounding: the returned plan meets both marginals to machine precision, even if the loop stopped early. */
function round(P: number[][], a: number[], b: number[]): number[][] {
  const rows = P.map((row, i) => { const s = row.reduce((x, y) => x + y, 0); const k = s > a[i] ? a[i] / s : 1; return row.map((p) => p * k); });
  const colScale = b.map((bj, j) => { const s = rows.reduce((x, row) => x + row[j], 0); return s > bj ? bj / s : 1; });
  const Q = rows.map((row) => row.map((p, j) => p * colScale[j]));
  const ea = a.map((ai, i) => Math.max(0, ai - Q[i].reduce((x, y) => x + y, 0)));
  const eb = b.map((bj, j) => Math.max(0, bj - Q.reduce((x, row) => x + row[j], 0)));
  const total = ea.reduce((x, y) => x + y, 0);
  return total > 0 ? Q.map((row, i) => row.map((p, j) => p + (ea[i] * eb[j]) / total)) : Q;
}

const uniform = (n: number) => Array<number>(n).fill(1 / n);
const squared = (x: number[], y: number[]) => x.map((u) => y.map((v) => (u - v) ** 2));

/** Evenly spaced order statistics, so a long history stays cheap without randomness. */
export function thin(x: number[], max = 40): number[] {
  const s = [...x].sort((p, q) => p - q);
  return s.length <= max ? s : Array.from({ length: max }, (_, i) => s[Math.round((i * (s.length - 1)) / (max - 1))]);
}

/** Debiased entropic 2-Wasserstein distance between two samples, with the transport plan between them. Zero for identical samples. */
export function wasserstein2(x: number[], y: number[], eps = 0.01): { distance: number; plan: number[][]; from: number[]; to: number[] } {
  const from = thin(x), to = thin(y);
  const cross = sinkhorn(uniform(from.length), uniform(to.length), squared(from, to), eps);
  const self = (s: number[]) => sinkhorn(uniform(s.length), uniform(s.length), squared(s, s), eps).cost;
  return { distance: Math.sqrt(Math.max(0, cross.cost - (self(from) + self(to)) / 2)), plan: cross.plan, from, to };
}

/** Unregularised W2 in one dimension (quantile coupling): the value the entropic one approximates. */
export function exactW2(x: number[], y: number[]): number {
  const a = [...x].sort((p, q) => p - q), b = [...y].sort((p, q) => p - q);
  let i = 0, j = 0, done = 0, sum = 0;
  while (i < a.length && j < b.length) {
    const ni = (i + 1) / a.length, nj = (j + 1) / b.length, next = Math.min(ni, nj);
    sum += (next - done) * (a[i] - b[j]) ** 2;
    done = next;
    if (ni <= next + 1e-12) i++;
    if (nj <= next + 1e-12) j++;
  }
  return Math.sqrt(sum);
}

export interface Drift { distance: number; exact: number; limit: number; drifted: boolean; plan: number[][]; from: number[]; to: number[] }

/**
 * Shape change in line amounts (log scale). The yardstick is the vendor's own variation: each earlier bill against the others.
 * Needs 4 earlier bills. `floor` ignores shifts too small to matter (about 5%).
 */
export function billingDrift(current: number[], history: number[][], floor = 0.05): Drift | null {
  const log = (v: number[]) => v.filter((n) => n > 0).map(Math.log);
  const past = history.map(log).filter((v) => v.length).slice(-12), now = log(current);
  if (past.length < 4 || !now.length) return null;
  const w = wasserstein2(now, past.flat());
  const own = past.map((h, k) => wasserstein2(h, past.filter((_, n) => n !== k).flat()).distance);
  const limit = Math.max(floor, ...own);
  return { ...w, exact: exactW2(now, past.flat()), limit, drifted: w.distance > limit };
}
