import { chiSquareSf, normInv } from "./core";

export const FEATURES = ["unitPrice", "quantity", "taxRate", "feeRatio", "discountPct"] as const;
export type Feature = (typeof FEATURES)[number];
export type FeatureRow = Record<Feature, number>;
export const MIN_ROWS = 8;
const SHRINK = 0.1;

export interface CopulaResult {
  /** 0–100: how far into the joint tail this bill sits. */
  score: number;
  pValue: number;
  distance: number;
  /** Rank of each varying feature among earlier bills, 0..1. */
  ranks: Partial<Record<Feature, number>>;
  /** Features that never varied before but do now. They are one-number anomalies and are left out of the joint score. */
  brokeConstant: Feature[];
  /** True when no single number is extreme yet the combination is. */
  jointAnomaly: boolean;
  /** The pair that contributes most to the surprise. */
  pair: [Feature, Feature] | null;
  sample: number;
}

/** Lower-triangular Cholesky factor, or null when the matrix is not positive definite. */
export function cholesky(a: number[][]): number[][] | null {
  const L = a.map((r) => r.map(() => 0));
  for (let i = 0; i < a.length; i++) for (let j = 0; j <= i; j++) {
    let s = a[i][j];
    for (let k = 0; k < j; k++) s -= L[i][k] * L[j][k];
    if (i === j) { if (!(s > 1e-10)) return null; L[i][i] = Math.sqrt(s); } else L[i][j] = s / L[j][j];
  }
  return L;
}
function mahalanobis(R: number[][], z: number[]): number | null {
  const L = cholesky(R);
  if (!L) return null;
  const y: number[] = [];
  for (let i = 0; i < z.length; i++) { let s = z[i]; for (let k = 0; k < i; k++) s -= L[i][k] * y[k]; y.push(s / L[i][i]); }
  return y.reduce((a, v) => a + v * v, 0);
}

const rankOf = (sorted: number[], v: number) => { let less = 0, eq = 0; for (const s of sorted) { if (s < v) less++; else if (s === v) eq++; } return { less, eq }; };

/** Gaussian copula on empirical ranks: normal scores, shrunk correlation, chi-square tail of the Mahalanobis distance. */
export function copulaScore(history: FeatureRow[], current: FeatureRow): CopulaResult | null {
  const rows = history.slice(-500), n = rows.length;
  if (n < MIN_ROWS) return null;
  const active: Feature[] = [], brokeConstant: Feature[] = [], cols: number[][] = [], z: number[] = [];
  const ranks: Partial<Record<Feature, number>> = {};
  for (const f of FEATURES) {
    const col = rows.map((r) => r[f]);
    if (col.every((v) => v === col[0])) { if (current[f] !== col[0]) brokeConstant.push(f); continue; }
    const sorted = [...col].sort((a, b) => a - b);
    active.push(f);
    cols.push(col.map((v) => { const { less, eq } = rankOf(sorted, v); return normInv((less + (eq + 1) / 2) / (n + 1)); }));
    const { less, eq } = rankOf(sorted, current[f]);
    const u = (less + eq / 2 + 0.5) / (n + 1);
    ranks[f] = u; z.push(normInv(u));
  }
  const none: CopulaResult = { score: 0, pValue: 1, distance: 0, ranks, brokeConstant, jointAnomaly: false, pair: null, sample: n };
  if (!active.length) return none;
  const norm = cols.map((c) => { const m = c.reduce((a, b) => a + b, 0) / n; const d = c.map((v) => v - m); const s = Math.sqrt(d.reduce((a, v) => a + v * v, 0)); return d.map((v) => v / (s || 1)); });
  const R = norm.map((a, i) => norm.map((b, j) => (i === j ? 1 : (1 - SHRINK) * a.reduce((s, v, k) => s + v * b[k], 0))));
  const distance = mahalanobis(R, z);
  if (distance === null) return none;
  const pValue = chiSquareSf(distance, active.length);
  let pair: [Feature, Feature] | null = null, worst = 0;
  for (let i = 0; i < active.length; i++) for (let j = i + 1; j < active.length; j++) {
    const d2 = mahalanobis([[1, R[i][j]], [R[j][i], 1]], [z[i], z[j]]) ?? 0;
    const surplus = d2 - (z[i] ** 2 + z[j] ** 2);
    if (surplus > worst) { worst = surplus; pair = [active[i], active[j]]; }
  }
  const singleExtreme = active.some((f, i) => { const col = rows.map((r) => r[f]); return current[f] > Math.max(...col) || current[f] < Math.min(...col) || Math.abs(z[i]) > 2.2; });
  return { score: Math.round((1 - pValue) * 100), pValue, distance, ranks, brokeConstant, pair, sample: n, jointAnomaly: pValue < 0.01 && !singleExtreme && pair !== null };
}
