/** Two unsupervised scores for one bill against earlier bills. Both run in the browser; neither changes a finding or an amount. */
import type { Invoice } from "../../types";
import { features } from "../extreme/inputs";
import { mean, seededRng } from "../extreme/core";

export const MIN_HISTORY = 8;
export const FEATURE_NAMES = ["bill total", "unit price", "quantity", "tax rate", "fee share", "discount", "day of month", "cent ending", "cent-ending entropy"];

/** Shannon entropy, in bits, of the last two digits of the line totals. 0 = every line ends the same way. */
export function centEntropy(inv: Invoice): number {
  const counts = new Map<string, number>();
  for (const l of inv.lineItems) { const c = (l.total.split(".")[1] ?? "").padEnd(2, "0").slice(0, 2); counts.set(c, (counts.get(c) ?? 0) + 1); }
  const n = inv.lineItems.length;
  return n ? [...counts.values()].reduce((a, k) => a - (k / n) * Math.log2(k / n), 0) : 0;
}

export function vectorOf(i: Invoice): number[] {
  const f = features(i), total = Number(i.total);
  return [Math.log1p(Math.abs(total)), f.unitPrice, f.quantity, f.taxRate, f.feeRatio, f.discountPct, Number(i.date.slice(8, 10)), Math.round(Math.abs(total) * 100) % 100, centEntropy(i)];
}

/** Average path length of an unsuccessful binary-search-tree lookup over n points (Liu, Ting and Zhou, 2008). */
const c = (n: number) => (n <= 1 ? 0 : n === 2 ? 1 : 2 * (Math.log(n - 1) + 0.5772156649015329) - (2 * (n - 1)) / n);

type Node = { size: number } | { f: number; at: number; lo: Node; hi: Node };

function grow(rows: number[][], depth: number, limit: number, rng: () => number): Node {
  if (depth >= limit || rows.length <= 1) return { size: rows.length };
  const open = rows[0].map((_, f) => f).filter((f) => rows.some((r) => r[f] !== rows[0][f]));
  if (!open.length) return { size: rows.length };
  const f = open[Math.floor(rng() * open.length)];
  let min = Infinity, max = -Infinity;
  for (const r of rows) { min = Math.min(min, r[f]); max = Math.max(max, r[f]); }
  const at = min + rng() * (max - min);
  return { f, at, lo: grow(rows.filter((r) => r[f] < at), depth + 1, limit, rng), hi: grow(rows.filter((r) => r[f] >= at), depth + 1, limit, rng) };
}

const pathLength = (node: Node, x: number[], depth: number): number =>
  "size" in node ? depth + c(node.size) : pathLength(x[node.f] < node.at ? node.lo : node.hi, x, depth + 1);

/**
 * s(x) = 2^(−E[h(x)] / c(ψ)). Near 1 is isolated quickly (unusual); about 0.5 or less is ordinary.
 * The bill is part of the forest's data, as in the original method: a tree grown without it cannot split on a value it never saw.
 */
export function isolationScore(history: number[][], x: number[], seed = "overbill", trees = 200): number | null {
  if (history.length < MIN_HISTORY) return null;
  const rng = seededRng(`iforest:${seed}`), others = history.slice(-512), psi = Math.min(256, others.length + 1), limit = Math.ceil(Math.log2(psi));
  let total = 0;
  for (let t = 0; t < trees; t++) {
    const pool = [...others], sample = [x];
    while (sample.length < psi) sample.push(pool.splice(Math.floor(rng() * pool.length), 1)[0]);
    total += pathLength(grow(sample, 0, limit, rng), x, 0);
  }
  return 2 ** (-(total / trees) / c(psi));
}

export interface Reconstruction {
  /** Root-mean-square error of rebuilding this bill from the history's main components, in standard deviations. */
  error: number;
  /** Share of earlier bills, each left out in turn, that were rebuilt more accurately. */
  percentile: number;
  worst: string;
}

function fit(rows: number[][], k: number) {
  const dims = rows[0].length;
  const mu = Array.from({ length: dims }, (_, j) => mean(rows.map((r) => r[j])));
  // The floor keeps a column that never changed from dividing by zero, while still making a first change stand out.
  const sd = mu.map((m, j) => Math.max(Math.sqrt(mean(rows.map((r) => (r[j] - m) ** 2))), Math.abs(m) * 0.01, 0.01));
  const z = (r: number[]) => r.map((v, j) => (v - mu[j]) / sd[j]);
  const data = rows.map(z);
  const cov = mu.map((_, a) => mu.map((__, b) => mean(data.map((r) => r[a] * r[b]))));
  const basis: number[][] = [];
  for (let n = 0; n < k; n++) {
    let v = cov.map((_, j) => 1 / (j + 1 + n)), size = 0;
    for (let it = 0; it < 100; it++) {
      const next = cov.map((row) => row.reduce((a, x, j) => a + x * v[j], 0));
      for (const u of basis) { const dot = next.reduce((a, x, j) => a + x * u[j], 0); u.forEach((x, j) => (next[j] -= dot * x)); }
      size = Math.hypot(...next);
      if (size < 1e-9) break;
      v = next.map((x) => x / size);
    }
    if (size < 1e-9) break;
    basis.push(v);
  }
  return (x: number[]) => {
    const s = z(x), back = s.map(() => 0);
    for (const u of basis) { const dot = s.reduce((a, v, j) => a + v * u[j], 0); u.forEach((v, j) => (back[j] += dot * v)); }
    return s.map((v, j) => Math.abs(v - back[j]));
  };
}

const rms = (r: number[]) => Math.sqrt(mean(r.map((v) => v * v)));

/** A linear autoencoder with a k-number bottleneck; its optimal weights span the first k principal components, so it is solved directly. */
export function reconstruction(history: number[][], x: number[], k = 2): Reconstruction | null {
  if (history.length < MIN_HISTORY) return null;
  const residual = fit(history, k)(x), error = rms(residual);
  const loo = history.map((row, i) => rms(fit(history.filter((_, j) => j !== i), k)(row)));
  return { error, percentile: loo.filter((e) => e < error - 1e-9).length / loo.length, worst: FEATURE_NAMES[residual.indexOf(Math.max(...residual))] };
}

