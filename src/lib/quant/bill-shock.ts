/**
 * Peaks-over-threshold: how often a bill comes in far above that vendor's usual, from a generalised Pareto fit to the tail.
 * Each bill is divided by the median of the same vendor's earlier bills, so vendors can be pooled. Probability-weighted moments
 * (Hosking and Wallis 1987). Statistics, not money: floats are fine here.
 */
import { isSimulated } from "../evidence";
import type { Currency, Invoice } from "../types";

export const MIN_EXCEEDANCES = 10;

export function billRatios(invoices: Invoice[], currency: Currency): number[] {
  const seen = new Map<string, number[]>(), out: number[] = [];
  for (const i of invoices.filter((x) => x.currency === currency && !x.isCredit && !x.voided && !isSimulated(x) && Number(x.total) > 0).sort((a, b) => a.date.localeCompare(b.date) || a.createdAt - b.createdAt)) {
    const past = seen.get(i.vendorId) ?? [];
    if (past.length >= 2) { const s = [...past].sort((a, b) => a - b), mid = s.length >> 1; out.push(Number(i.total) / (s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2)); }
    seen.set(i.vendorId, [...past, Number(i.total)]);
  }
  return out;
}

export interface Tail { n: number; k: number; threshold: number; shape: number; scale: number; /** P(a bill is above `ratio` × usual). */ above: (ratio: number) => number }

export function fitTail(values: number[], quantile = 0.75): { fit: Tail } | { fit: null; n: number; k: number } {
  const sorted = [...values].filter(Number.isFinite).sort((a, b) => a - b), n = sorted.length;
  const threshold = n ? sorted[Math.floor(quantile * (n - 1))] : 0;
  const y = sorted.filter((v) => v > threshold).map((v) => v - threshold), k = y.length;
  if (k < MIN_EXCEEDANCES) return { fit: null, n, k };
  const b0 = y.reduce((s, v) => s + v, 0) / k;
  const a1 = y.reduce((s, v, i) => s + (v * (k - 1 - i)) / (k - 1), 0) / k;
  const d = b0 - 2 * a1;
  if (!(d > 0)) return { fit: null, n, k };
  const shape = 2 - b0 / d, scale = (2 * b0 * a1) / d;
  const above = (ratio: number) => {
    if (ratio <= threshold) return sorted.filter((v) => v > ratio).length / n;
    const x = (ratio - threshold) / scale;
    const s = Math.abs(shape) < 1e-9 ? Math.exp(-x) : 1 + shape * x > 0 ? (1 + shape * x) ** (-1 / shape) : 0;
    return (k / n) * s;
  };
  return { fit: { n, k, threshold, shape, scale, above } };
}
