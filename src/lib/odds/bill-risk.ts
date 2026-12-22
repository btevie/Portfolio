/** Expensive months and jumpy vendors, read straight off past bills. Nothing is fitted. */
import type { Currency, ISODate, Invoice } from "../types";

const real = (i: Invoice, currency: Currency) => !i.isCredit && !i.voided && i.extraction !== "mock" && i.currency === currency && Number(i.total) > 0;

/** Totals of every finished calendar month from the first bill on, by bill date. A month without bills counts as zero. */
export function monthlyTotals(invoices: Invoice[], currency: Currency, asOf: ISODate): number[] {
  const by = new Map<string, number>();
  for (const i of invoices) if (real(i, currency) && /^\d{4}-\d{2}/.test(i.date)) by.set(i.date.slice(0, 7), (by.get(i.date.slice(0, 7)) ?? 0) + Number(i.total));
  const first = [...by.keys()].sort()[0];
  if (!first) return [];
  const out: number[] = [];
  let [y, m] = first.split("-").map(Number);
  for (let k = `${y}-${String(m).padStart(2, "0")}`; k < asOf.slice(0, 7); k = `${y}-${String(m).padStart(2, "0")}`) {
    out.push(by.get(k) ?? 0);
    if (++m > 12) { m = 1; y++; }
  }
  return out.slice(-36);
}

export const MIN_MONTHS = 6;
export interface BillVaR { months: number; typical: number; /** 95% of past months were at or below this. */ var95: number; /** Average of the months at or above it. */ cvar95: number; /** Fewer than 20 months: the "worst 5%" is just the single worst month. */ thin: boolean }

export function billVaR(totals: number[]): BillVaR | null {
  if (totals.length < MIN_MONTHS) return null;
  const s = [...totals].sort((a, b) => a - b), n = s.length;
  const var95 = s[Math.ceil(0.95 * n) - 1];
  const tail = s.filter((x) => x >= var95);
  return { months: n, typical: n % 2 ? s[n >> 1] : (s[n / 2 - 1] + s[n / 2]) / 2, var95, cvar95: tail.reduce((a, b) => a + b, 0) / tail.length, thin: n < 20 };
}

export interface Steadiness { vendorId: string; vendorName: string; bills: number; mean: number; spread: number; /** mean ÷ standard deviation; null when every bill was identical. */ ratio: number | null; label: "Same every time" | "Steady" | "Varies" | "Unpredictable" }

/** Least predictable first. Vendors with under three bills are left out. */
export function steadiness(invoices: Invoice[], currency: Currency): Steadiness[] {
  const by = new Map<string, Invoice[]>();
  for (const i of invoices) if (real(i, currency)) by.set(i.vendorId, [...(by.get(i.vendorId) ?? []), i]);
  return [...by].filter(([, l]) => l.length >= 3).map(([vendorId, l]) => {
    const v = l.map((i) => Number(i.total)), mean = v.reduce((a, b) => a + b, 0) / v.length;
    const spread = Math.sqrt(v.reduce((a, x) => a + (x - mean) ** 2, 0) / (v.length - 1));
    const ratio = spread < 0.005 ? null : mean / spread;
    const label: Steadiness["label"] = ratio === null ? "Same every time" : ratio >= 10 ? "Steady" : ratio >= 4 ? "Varies" : "Unpredictable";
    return { vendorId, vendorName: l[l.length - 1].vendorName, bills: v.length, mean, spread, ratio, label };
  }).sort((a, b) => (a.ratio ?? Infinity) - (b.ratio ?? Infinity));
}
