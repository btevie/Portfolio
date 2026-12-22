import { normalizeDescription, normalizeVendor } from "../audit/normalize";
import type { Invoice } from "../types";

/** P = b0 + b1·quantity + b2·tier for one vendor's product. Statistics only: these numbers never become money in the ledger. */
const TIERS: [RegExp, number][] = [[/\b(basic|starter|lite|basis)\b/, 1], [/\b(standard|plus|comfort)\b/, 2], [/\b(pro|professional)\b/, 3], [/\b(premium|business)\b/, 4], [/\b(enterprise|ultimate)\b/, 5]];
export const tierOf = (d: string) => TIERS.find(([re]) => re.test(d.toLowerCase()))?.[1] ?? 0;
const stemOf = (d: string) => TIERS.reduce((s, [re]) => s.replace(new RegExp(re, "g"), " "), normalizeDescription(d)).replace(/\b\d+\b/g, " ").replace(/\s+/g, " ").trim();

export const MIN_TRAIN = 8;
/** Two-sided 95% t values for 1 to 30 degrees of freedom. */
const T = [12.71, 4.3, 3.18, 2.78, 2.57, 2.45, 2.36, 2.31, 2.26, 2.23, 2.2, 2.18, 2.16, 2.14, 2.13, 2.12, 2.11, 2.1, 2.09, 2.09, 2.08, 2.07, 2.07, 2.06, 2.06, 2.06, 2.05, 2.05, 2.05, 2.04];

function invert(a: number[][]): number[][] | null {
  const n = a.length, m = a.map((r, i) => [...r, ...Array.from({ length: n }, (_, j) => +(i === j))]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(m[r][c]) > Math.abs(m[p][c])) p = r;
    if (Math.abs(m[p][c]) < 1e-9) return null;
    [m[c], m[p]] = [m[p], m[c]];
    const d = m[c][c];
    m[c] = m[c].map((v) => v / d);
    for (let r = 0; r < n; r++) if (r !== c) { const f = m[r][c]; m[r] = m[r].map((v, j) => v - f * m[c][j]); }
  }
  return m.map((r) => r.slice(n));
}

export interface Obs { quantity: number; tier: number; price: number }
export interface Fit { predicted: number; lo: number; hi: number; perUnit: number | null; perTier: number | null; n: number }

/** Fits on `train` and gives the 95% prediction interval at `x`. A column that never varies is dropped; null when nothing can be estimated. */
export function predict(train: Obs[], x: { quantity: number; tier: number }): Fit | null {
  if (train.length < MIN_TRAIN) return null;
  const cols = (["quantity", "tier"] as const).filter((k) => new Set(train.map((o) => o[k])).size > 1);
  // A value never seen for a constant column cannot be priced.
  if ((["quantity", "tier"] as const).some((k) => !cols.includes(k) && x[k] !== train[0][k])) return null;
  const row = (o: { quantity: number; tier: number }) => [1, ...cols.map((k) => o[k])];
  const X = train.map(row), y = train.map((o) => o.price), p = cols.length + 1, df = train.length - p;
  const inv = invert(Array.from({ length: p }, (_, i) => Array.from({ length: p }, (_, j) => X.reduce((s, r) => s + r[i] * r[j], 0))));
  if (!inv) return null;
  const xty = Array.from({ length: p }, (_, i) => X.reduce((s, r, k) => s + r[i] * y[k], 0));
  const beta = inv.map((r) => r.reduce((s, v, j) => s + v * xty[j], 0));
  const dot = (a: number[], b: number[]) => a.reduce((s, v, i) => s + v * b[i], 0);
  const x0 = row(x), predicted = dot(x0, beta);
  const s = Math.sqrt(y.reduce((sum, v, i) => sum + (v - dot(X[i], beta)) ** 2, 0) / df);
  const lever = dot(x0, inv.map((r) => dot(r, x0)));
  // A perfect fit would make any one-cent difference "significant": never narrower than 1%.
  const half = Math.max((T[df - 1] ?? 1.96) * s * Math.sqrt(1 + lever), Math.abs(predicted) * 0.01);
  const coef = (k: "quantity" | "tier") => (cols.includes(k) ? beta[cols.indexOf(k) + 1] : null);
  return { predicted, lo: predicted - half, hi: predicted + half, perUnit: coef("quantity"), perTier: coef("tier"), n: train.length };
}

export interface HedonicRow extends Fit { invoiceId: string; number: string; description: string; quantity: number; price: number; outside: "above" | "below" | null }

/** Each line of the vendor's bills judged against the other bills for the same product (leave-that-bill-out). */
export function hedonicRows(invoices: Invoice[], vendorName: string): HedonicRow[] {
  const key = normalizeVendor(vendorName);
  const obs = invoices.filter((i) => !i.isCredit && !i.voided && normalizeVendor(i.vendorName) === key)
    .flatMap((i) => i.lineItems.filter((l) => l.kind === "item" && Number(l.total) > 0).map((l) => ({ inv: i, l, group: `${i.currency}|${stemOf(l.description)}`, quantity: Number(l.quantity), tier: tierOf(l.description), price: Number(l.total) })));
  return obs.flatMap((o) => {
    const fit = predict(obs.filter((p) => p.group === o.group && p.inv.id !== o.inv.id), o);
    return fit ? [{ ...fit, invoiceId: o.inv.id, number: o.inv.number, description: o.l.description, quantity: o.quantity, price: o.price, outside: o.price > fit.hi ? "above" as const : o.price < fit.lo ? "below" as const : null }] : [];
  });
}
