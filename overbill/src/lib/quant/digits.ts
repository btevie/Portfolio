import { D } from "../audit/money";
import { dedupeCopies } from "../data/selectors";
import { isSimulated } from "../evidence";
import type { Currency, Invoice } from "../types";

/** Benford and cent-ending screens over many bills. They describe a pattern; they never say a bill is wrong. */

export const BENFORD_MIN_SAMPLE = 100;
export const CENTS_MIN_SAMPLE = 20;

const first = Array.from({ length: 9 }, (_, i) => Math.log10(1 + 1 / (i + 1)));
const second = Array.from({ length: 10 }, (_, d) => Array.from({ length: 9 }, (_, k) => Math.log10(1 + 1 / ((k + 1) * 10 + d))).reduce((a, b) => a + b, 0));
// Nigrini's mean-absolute-deviation bands: upper limits of close, acceptable and marginal conformity.
const BANDS = { first: [0.006, 0.012, 0.015], second: [0.008, 0.01, 0.012] } as const;
const CHI_95 = { first: 15.507, second: 16.919 } as const; // 8 and 9 degrees of freedom

export type Conformity = "close" | "acceptable" | "marginal" | "nonconforming";
export interface DigitTest { position: "first" | "second"; n: number; mad: number; chi2: number; chi2Exceeded: boolean; conformity: Conformity; rows: { digit: number; observed: number; expected: number }[] }

const cents = (amount: string) => D(amount).abs().times(100).toDecimalPlaces(0).toNumber();

export function digitTest(amounts: string[], position: "first" | "second"): DigitTest | null {
  // Amounts under 0.10 have no stable second digit, so both tests use the same floor.
  const digits = amounts.map(cents).filter((c) => c >= 10).map((c) => Number(String(c)[position === "first" ? 0 : 1]));
  const n = digits.length;
  if (n < BENFORD_MIN_SAMPLE) return null;
  const expected = position === "first" ? first : second, base = position === "first" ? 1 : 0;
  const rows = expected.map((p, i) => ({ digit: i + base, observed: digits.filter((d) => d === i + base).length / n, expected: p }));
  const mad = rows.reduce((t, r) => t + Math.abs(r.observed - r.expected), 0) / rows.length;
  const chi2 = rows.reduce((t, r) => t + (n * (r.observed - r.expected) ** 2) / r.expected, 0);
  const [a, b, c] = BANDS[position];
  return { position, n, mad, chi2, chi2Exceeded: chi2 > CHI_95[position], conformity: mad <= a ? "close" : mad <= b ? "acceptable" : mad <= c ? "marginal" : "nonconforming", rows };
}

const THRESHOLDS = [50, 100, 250, 500, 1000, 2500, 5000, 10000];
export interface CentProfile {
  n: number;
  buckets: { label: string; count: number; share: number }[];
  /** Amounts within 2% below a round limit such as 100 or 1,000. */
  justBelow: { threshold: number; count: number }[];
}

export function centProfile(amounts: string[]): CentProfile | null {
  const all = amounts.map(cents).filter((c) => c > 0);
  const n = all.length;
  if (n < CENTS_MIN_SAMPLE) return null;
  const labels = [".00", ".99", ".95", ".50", "other cents"] as const;
  const of = (c: number) => ({ 0: ".00", 99: ".99", 95: ".95", 50: ".50" } as Record<number, string>)[c % 100] ?? "other cents";
  const buckets = labels.map((label) => { const count = all.filter((c) => of(c % 100) === label).length; return { label, count, share: count / n }; });
  const justBelow = THRESHOLDS.map((threshold) => ({ threshold, count: all.filter((c) => c < threshold * 100 && c >= threshold * 98).length })).filter((x) => x.count > 0);
  return { n, buckets, justBelow };
}

export interface Bunching { threshold: number; below: number; above: number; /** One-sided chance of this many or more below if either side were equally likely. */ p: number }
export const BUNCHING_MIN_WINDOW = 10;

/**
 * Amounts crowding just under a round limit, compared with the equally wide window just above it (2% each side). Only for a corpus of
 * {@link BENFORD_MIN_SAMPLE} amounts or more. Price lists ending in .99 do this innocently, so it is a prompt to look.
 */
export function thresholdBunching(amounts: string[]): Bunching[] {
  const all = amounts.map(cents).filter((c) => c > 0);
  if (all.length < BENFORD_MIN_SAMPLE) return [];
  return THRESHOLDS.flatMap((threshold) => {
    const t = threshold * 100;
    const below = all.filter((c) => c < t && c >= threshold * 98).length, above = all.filter((c) => c >= t && c < threshold * 102).length;
    const n = below + above;
    if (n < BUNCHING_MIN_WINDOW) return [];
    let term = 0.5 ** n, p = 0;
    for (let k = n; k >= below; k--) { p += term; term *= k / (n - k + 1); }
    // Eight limits are tried, so the bar for any one of them is correspondingly higher.
    return p <= 0.05 / THRESHOLDS.length ? [{ threshold, below, above, p }] : [];
  });
}

/** Line amounts per currency from real bills, re-sent copies counted once. Currencies are never pooled. */
export function lineAmountsByCurrency(invoices: Invoice[]): { currency: Currency; amounts: string[] }[] {
  const by = new Map<Currency, string[]>();
  for (const { invoice } of dedupeCopies(invoices.filter((i) => !i.isCredit && !i.voided && !isSimulated(i)))) {
    by.set(invoice.currency, [...(by.get(invoice.currency) ?? []), ...invoice.lineItems.map((l) => l.total)]);
  }
  return [...by].map(([currency, amounts]) => ({ currency, amounts })).sort((a, b) => b.amounts.length - a.amounts.length);
}
