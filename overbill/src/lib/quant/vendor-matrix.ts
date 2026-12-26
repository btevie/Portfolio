import type { AuditFinding, Currency, Invoice } from "../types";
import { robustBaseline } from "./robust";

export interface VendorPoint { vendorId: string; vendorName: string; currency: Currency; bills: number; errorRate: number; volatility: number | null }

/** Share of bills with a finding (x) against robust relative spread of totals (y). Pass only open or confirmed findings. */
export function vendorMatrix(invoices: Invoice[], findingsByInvoice: Record<string, AuditFinding[]>): VendorPoint[] {
  const by = new Map<string, Invoice[]>();
  for (const i of invoices) if (!i.isCredit && !i.voided && i.extraction !== "mock") { const k = `${i.vendorId}|${i.currency}`; by.set(k, [...(by.get(k) ?? []), i]); }
  return [...by.values()].map((list) => {
    const b = robustBaseline(list.map((i) => Number(i.total)));
    const flagged = list.filter((i) => (findingsByInvoice[i.id] ?? []).some((f) => !f.informational)).length;
    return { vendorId: list[0].vendorId, vendorName: list[0].vendorName, currency: list[0].currency, bills: list.length, errorRate: flagged / list.length,
      // "floor" means the history is effectively flat.
      volatility: !b || b.median <= 0 ? null : b.method === "floor" ? 0 : b.scale / b.median };
  }).sort((a, b) => b.errorRate - a.errorRate || (b.volatility ?? 0) - (a.volatility ?? 0));
}
