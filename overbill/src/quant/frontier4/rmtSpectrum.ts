/** Random-matrix test: eigenvalues of a correlation matrix that stand above the Marchenko–Pastur noise bulk. */
import { welford } from "@/quant/level19/stable";
import { eigenvalues } from "@/quant/frontier2/rkhsMmd";

/** 95th percentile of the Tracy–Widom (β = 1) law that governs the largest noise eigenvalue. */
export const TW1_95 = 0.9793;

/** Columns scaled to mean 0 and variance 1 (divisor T). Constant columns carry no correlation and are dropped; `kept` lists the survivors. */
export function standardize(X: number[][]) {
  const T = X.length, p = X[0]?.length ?? 0, kept: number[] = [], cols: number[][] = [];
  for (let j = 0; j < p; j++) {
    const col = X.map((r) => r[j]), { mean: m, m2 } = welford(col), sd = Math.sqrt(m2 / T);
    if (sd > 1e-12) { kept.push(j); cols.push(col.map((v) => (v - m) / sd)); }
  }
  return { Z: X.map((_, t) => cols.map((c) => c[t])), kept };
}

/** C = ZᵀZ / T. */
export const correlation = (Z: number[][]) => {
  const T = Z.length, p = Z[0]?.length ?? 0;
  return Array.from({ length: p }, (_, a) => Array.from({ length: p }, (_, b) => Z.reduce((s, r) => s + r[a] * r[b], 0) / T));
};

/** Bulk edges λ± = σ²(1 ± √q)² for q = p/T. */
export function mpEdges(p: number, T: number, sigma2 = 1) {
  const q = p / T, r = Math.sqrt(q);
  return { q, lower: sigma2 * (1 - r) ** 2, upper: sigma2 * (1 + r) ** 2 };
}
/** λ₊ pushed out by the Tracy–Widom fluctuation of the top noise eigenvalue (Johnstone's centring and scale), so a finite sample does not flag noise. */
export function twEdge(p: number, T: number, sigma2 = 1, tw = TW1_95) {
  const a = Math.sqrt(T - 1), b = Math.sqrt(p);
  return (sigma2 * ((a + b) ** 2 + tw * (a + b) * (1 / a + 1 / b) ** (1 / 3))) / T;
}
/** Marchenko–Pastur density of the noise eigenvalues; integrates to 1 for q ≤ 1. */
export function mpDensity(x: number, q: number, sigma2 = 1) {
  const { lower, upper } = mpEdges(q, 1, sigma2);
  return x <= lower || x >= upper ? 0 : Math.sqrt((upper - x) * (x - lower)) / (2 * Math.PI * sigma2 * q * x);
}

/** Unit eigenvector of the largest eigenvalue by power iteration, signed so its entries sum to a positive number. */
export function leadingVector(C: number[][], iters = 500): number[] {
  const p = C.length;
  let v = C.map((_, i) => 1 + i / p);
  for (let k = 0; k < iters; k++) {
    const w = C.map((r) => r.reduce((s, c, j) => s + c * v[j], 0)), n = Math.hypot(...w) || 1;
    v = w.map((x) => x / n);
  }
  return v.reduce((a, b) => a + b, 0) < 0 ? v.map((x) => -x) : v;
}

export interface Spectrum {
  p: number; T: number; q: number; eigenvalues: number[]; kept: number[];
  edges: { lower: number; upper: number; twUpper: number };
  /** Eigenvalues above the plain λ₊. */
  aboveBulk: number;
  /** Eigenvalues above λ₊ after the Tracy–Widom allowance: the count reported as spikes. */
  spikes: number;
  /** Share of total variance (= p for a correlation matrix) held by the spikes. */
  spikeShare: number;
  loadings: number[];
}

/** X is T periods × p series. Needs T ≥ 4 and p ≥ 2 usable columns. */
export function analyzeSpectrum(X: number[][]): Spectrum | null {
  const { Z, kept } = standardize(X), T = X.length, p = kept.length;
  if (T < 4 || p < 2) return null;
  const C = correlation(Z), lam = eigenvalues(C), edges = mpEdges(p, T), tw = twEdge(p, T);
  const spikes = lam.filter((l) => l > tw).length;
  return { p, T, q: edges.q, eigenvalues: lam, kept, edges: { lower: edges.lower, upper: edges.upper, twUpper: tw },
    aboveBulk: lam.filter((l) => l > edges.upper).length, spikes, spikeShare: lam.slice(0, spikes).reduce((a, b) => a + b, 0) / p, loadings: leadingVector(C) };
}
