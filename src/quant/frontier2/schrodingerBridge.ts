/**
 * Discrete Schrödinger bridges between two sets of line amounts.
 * A martingale coupling only exists when both sides have the same total, so the difference in totals is reported on its own
 * (attributed to source lines by the unconstrained bridge) and the martingale bridge is solved after removing it.
 */
import { neumaierSum } from "@/quant/level19/stable";
import { sinkhorn } from "@/quant/frontier/optimalTransport";

export interface Bridge { plan: number[][]; rows: number; columns: number; martingale: number; iterations: number; converged: boolean }

const sum = (v: number[]) => neumaierSum(v);
const logSumExp = (v: number[]) => { const m = Math.max(...v); return m === -Infinity ? m : m + Math.log(sum(v.map((x) => Math.exp(x - m)))); };

/** Strassen's condition for equal weights and equal counts: y is at least as spread out as x, with the same mean. */
export function inConvexOrder(x: number[], y: number[], tol = 1e-9): boolean {
  if (x.length !== y.length) return false;
  const a = [...x].sort((p, q) => q - p), b = [...y].sort((p, q) => q - p);
  let s = 0;
  for (let i = 0; i < a.length; i++) { s += b[i] - a[i]; if (s < -tol) return false; }
  return Math.abs(s) <= tol;
}

/** Minimum KL to a Gaussian reference, with marginals mu0, mu1 and E[Y | X = x] = x. */
export function martingaleBridge(x: number[], mu0: number[], y: number[], mu1: number[], eps = 0.05, maxIter = 4000, tol = 1e-9): Bridge {
  const logR = x.map((a) => y.map((b) => -((a - b) ** 2) / (2 * eps)));
  const g = y.map(() => 0), h = x.map(() => 0);
  let plan: number[][] = [], rows = 0, columns = Infinity, martingale = 0, it = 0;
  while (it < maxIter) {
    it++;
    plan = x.map((a, i) => {
      const logits = (t: number) => y.map((b, j) => logR[i][j] + g[j] + t * (b - a));
      const drift = (t: number) => { const l = logits(t), z = logSumExp(l); return sum(l.map((v, j) => Math.exp(v - z) * (y[j] - a))); };
      let lo = h[i] - 1, hi = h[i] + 1;
      while (lo > -1e5 && drift(lo) > 0) lo -= hi - lo;
      while (hi < 1e5 && drift(hi) < 0) hi += hi - lo;
      for (let k = 0; k < 60; k++) { const mid = (lo + hi) / 2; if (drift(mid) > 0) hi = mid; else lo = mid; }
      h[i] = (lo + hi) / 2;
      const l = logits(h[i]), z = logSumExp(l);
      return l.map((v) => mu0[i] * Math.exp(v - z));
    });
    const col = y.map((_, j) => sum(plan.map((r) => r[j])));
    columns = Math.max(...col.map((c, j) => Math.abs(c - mu1[j])));
    rows = Math.max(...plan.map((r, i) => Math.abs(sum(r) - mu0[i])));
    martingale = Math.max(...plan.map((r, i) => Math.abs(sum(r.map((p, j) => p * (y[j] - x[i]))))));
    if (columns < tol && martingale < tol) break;
    col.forEach((c, j) => { g[j] += Math.log(mu1[j] / Math.max(c, 1e-300)); });
  }
  return { plan, rows, columns, martingale, iterations: it, converged: columns < 1e-6 && martingale < 1e-6 };
}

export const MAX_LINES = 16;
/** Largest amounts first; anything past the cap is added into the last one, so the total is unchanged. */
const capped = (v: number[]) => { const s = [...v].sort((a, b) => b - a); return s.length <= MAX_LINES ? s : [...s.slice(0, MAX_LINES - 1), sum(s.slice(MAX_LINES - 1))]; };

export interface Leakage { total: number; flows: { from: number; drift: number }[]; bridge: Bridge | null }

/** `before` are the usual line amounts, `after` the billed ones. `flows` add up to `total` = sum(after) - sum(before). */
export function leakage(before: number[], after: number[]): Leakage | null {
  if (!before.length || !after.length) return null;
  const a = capped(before), b = capped(after), n = Math.max(a.length, b.length);
  while (a.length < n) a.push(0);
  while (b.length < n) b.push(0);
  const unit = Math.max(...a.map(Math.abs), ...b.map(Math.abs)) || 1;
  const x = a.map((v) => v / unit), y = b.map((v) => v / unit), w = Array<number>(n).fill(1 / n);
  const total = sum(b) - sum(a);
  const { plan } = sinkhorn(w, w, x.map((u) => y.map((v) => (u - v) ** 2)), 0.05, 2000);
  const flows = plan.map((row, i) => ({ from: a[i], drift: sum(row.map((p, j) => p * (y[j] - x[i]))) * n * unit }));
  const shifted = y.map((v) => v - total / (n * unit));
  const sortedX = [...x].sort((p, q) => p - q), sortedShifted = [...shifted].sort((p, q) => p - q);
  const same = sortedX.every((v, i) => Math.abs(v - sortedShifted[i]) < 1e-9);
  let bridge: Bridge | null = null;
  if (same) {
    const taken = new Set<number>();
    const diag = x.map((u) => { const j = shifted.findIndex((v, k) => !taken.has(k) && Math.abs(u - v) < 1e-9); taken.add(j); return w.map((_, k) => (k === j ? 1 / n : 0)); });
    bridge = { plan: diag, rows: 0, columns: 0, martingale: 0, iterations: 0, converged: true };
  } else if (inConvexOrder(x, shifted)) bridge = martingaleBridge(x, w, shifted, w, 0.05, 1500);
  return { total, flows, bridge };
}
