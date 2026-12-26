import { D } from "../audit/money";
import { normalizeDescription } from "../audit/normalize";
import { dedupeCopies } from "../data/selectors";
import { isSimulated } from "../evidence";
import type { Currency, Invoice } from "../types";

export const SPEND_MIN_MONTHS = 3;

/** All figures are whole cents. baseline + variable + oneOff + other === total, every month. */
export interface SpendMonth { month: string; total: number; baseline: number; variable: number; oneOff: number; other: number; delta: number | null }
export interface Outlier { invoiceId: string; month: string; description: string; amount: number; usual: number | null }
export interface SpendBreakdown { currency: Currency; months: SpendMonth[]; cv: number | null; outliers: Outlier[] }

const cents = (v: string) => D(v).times(100).toDecimalPlaces(0).toNumber();
const median = (v: number[]) => { const s = [...v].sort((a, b) => a - b), m = s.length >> 1; return s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2); };

/**
 * Splits one vendor's monthly spend, one currency at a time. A line seen in at least 60% of months (and in two or more) recurs:
 * up to its median month is baseline, anything above is variable usage. Other lines are one-off. Tax, discounts and rounding are "other".
 */
export function spendBreakdown(invoices: Invoice[], currency: Currency): SpendBreakdown | null {
  const bills = dedupeCopies(invoices.filter((i) => !i.isCredit && !i.voided && !isSimulated(i) && i.currency === currency && /^\d{4}-\d{2}/.test(i.date))).map((g) => g.invoice);
  const months = [...new Set(bills.map((i) => i.date.slice(0, 7)))].sort();
  if (months.length < SPEND_MIN_MONTHS) return null;
  const lines = new Map<string, Map<string, { amount: number; description: string; invoiceId: string }>>();
  for (const i of bills) for (const l of i.lineItems) {
    const key = normalizeDescription(l.description), month = i.date.slice(0, 7);
    const per = lines.get(key) ?? new Map();
    per.set(month, { amount: (per.get(month)?.amount ?? 0) + cents(l.total), description: l.description, invoiceId: i.id });
    lines.set(key, per);
  }
  const need = Math.max(2, Math.ceil(months.length * 0.6));
  const outliers: Outlier[] = [];
  const typicalBill = median(bills.map((i) => cents(i.total)));
  const out = months.map((month): SpendMonth => ({ month, total: bills.filter((i) => i.date.startsWith(month)).reduce((t, i) => t + cents(i.total), 0), baseline: 0, variable: 0, oneOff: 0, other: 0, delta: null }));
  for (const per of lines.values()) {
    const amounts = [...per.values()].map((x) => x.amount), recurring = per.size >= need, usual = median(amounts);
    const mad = median(amounts.map((a) => Math.abs(a - usual)));
    const scale = Math.max(mad / 0.6745, Math.abs(usual) * 0.05, 1); // a flat fee has no spread: allow 5% before calling it unusual
    for (const [month, x] of per) {
      const m = out.find((o) => o.month === month)!;
      if (recurring) {
        const base = Math.min(x.amount, usual);
        m.baseline += base; m.variable += x.amount - base;
        if ((x.amount - usual) / scale >= 3.5) outliers.push({ invoiceId: x.invoiceId, month, description: x.description, amount: x.amount, usual });
      } else {
        m.oneOff += x.amount;
        if (x.amount > typicalBill * 0.25) outliers.push({ invoiceId: x.invoiceId, month, description: x.description, amount: x.amount, usual: null });
      }
    }
  }
  out.forEach((m, i) => { m.other = m.total - m.baseline - m.variable - m.oneOff; m.delta = i ? m.total - out[i - 1].total : null; });
  const mean = out.reduce((t, m) => t + m.total, 0) / out.length;
  const cv = mean > 0 ? Math.sqrt(out.reduce((t, m) => t + (m.total - mean) ** 2, 0) / (out.length - 1)) / mean : null;
  return { currency, months: out, cv, outliers: outliers.sort((a, b) => b.month.localeCompare(a.month) || b.amount - a.amount) };
}
