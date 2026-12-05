import { daysBetween, normalizeInvoiceNumber, parseISO } from "./audit/normalize";
import type { Currency, Invoice, ISODate } from "./types";

export type Cadence = "monthly" | "quarterly" | "annual" | "ad-hoc";
export interface Series { vendorId: string; currency: Currency; cadence: Cadence; bills: Invoice[]; nextExpected?: ISODate }

const RULES: { cadence: Exclude<Cadence, "ad-hoc">; min: number; max: number; days: number; need: number }[] = [
  { cadence: "monthly", min: 24, max: 38, days: 30, need: 3 },
  { cadence: "quarterly", min: 80, max: 101, days: 91, need: 3 },
  { cadence: "annual", min: 345, max: 386, days: 365, need: 2 },
];

/**
 * Groups one vendor's bills per currency and names a cadence only when every gap agrees. Anything else is ad-hoc.
 * Medical bills need one more matching bill than other bills, so a run of visits is not read as a subscription.
 */
export function billSeries(invoices: Invoice[]): Series[] {
  const groups = new Map<string, Invoice[]>();
  for (const i of invoices) {
    if (i.isCredit || i.extraction === "mock" || parseISO(i.date) === null) continue;
    const k = `${i.vendorId}|${i.currency}`;
    groups.set(k, [...(groups.get(k) ?? []), i]);
  }
  return [...groups.values()].map((list) => {
    const bills = [...list].sort((a, b) => a.date.localeCompare(b.date) || a.createdAt - b.createdAt)
      .filter((b, n, all) => { const num = normalizeInvoiceNumber(b.number); return !num || all.findIndex((p) => normalizeInvoiceNumber(p.number) === num && p.total === b.total) === n; });
    const gaps = bills.slice(1).map((b, n) => daysBetween(parseISO(bills[n].date)!, parseISO(b.date)!));
    const medical = bills.some((b) => b.medical);
    const rule = RULES.find((r) => bills.length >= r.need + (medical ? 1 : 0) && gaps.every((g) => g >= r.min && g <= r.max));
    const last = bills[bills.length - 1];
    return { vendorId: last.vendorId, currency: last.currency, cadence: rule?.cadence ?? "ad-hoc", bills,
      ...(rule ? { nextExpected: new Date(parseISO(last.date)! + rule.days * 86_400_000).toISOString().slice(0, 10) } : {}) };
  });
}
