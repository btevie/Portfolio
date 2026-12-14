import type { Invoice, InvoiceLineItem, Vendor } from "../../types";
import { D } from "../money";
import { DEFAULT_CONFIG, type AuditContext } from "../types";

export const vendor: Vendor = { id: "v", name: "Acme Ltd", category: "Software", billing: "fixed", monitoring: { enabled: true, notify: true } };
let n = 0;

export function line(description: string, qty: string, price: string, extra: Partial<InvoiceLineItem> = {}): InvoiceLineItem {
  return { id: `l${n++}`, description, quantity: qty, unitPrice: price, total: D(qty).times(D(price)).toFixed(2), kind: "item", taxRate: "21", ...extra };
}

export function invoice(o: Partial<Invoice> & { lines?: InvoiceLineItem[] } = {}): Invoice {
  const lines = o.lines ?? [line("Plan", "1", "100.00")];
  const sub = lines.filter((l) => l.kind === "item").reduce((a, l) => a.plus(D(l.total)), D(0));
  const fees = lines.filter((l) => l.kind === "fee").reduce((a, l) => a.plus(D(l.total)), D(0));
  const tax = sub.plus(fees).times("0.21").toDecimalPlaces(2);
  const { lines: _l, ...rest } = o;
  void _l;
  return {
    id: `i${n++}`, vendorId: vendor.id, vendorName: "Acme Ltd", number: `INV-${n}`, date: "2026-10-01", dueDate: "2026-10-31", currency: "EUR",
    lineItems: lines, subtotal: sub.toFixed(2), discounts: "0.00", fees: fees.toFixed(2), taxAmount: tax.toFixed(2), taxRate: "21",
    total: sub.plus(fees).plus(tax).toFixed(2), paymentStatus: "unpaid", source: "upload", createdAt: n, ...rest,
  };
}

export const ctx = (invoices: Invoice[] = [], v: Vendor = vendor, today = "2026-11-26"): AuditContext => ({ today, invoices, contractRates: [], vendor: v, config: { ...DEFAULT_CONFIG } });

/** Monthly invoices starting `startMonth` of `year`, oldest first, one price per entry. */
export function monthly(prices: string[], opts: { year?: number; startMonth?: number; description?: string; vendorName?: string } = {}): Invoice[] {
  const year = opts.year ?? 2026, start = opts.startMonth ?? 1;
  return prices.map((p, i) => {
    const mo = start + i;
    const y = year + Math.floor((mo - 1) / 12), m = ((mo - 1) % 12) + 1;
    const mm = String(m).padStart(2, "0");
    return invoice({ id: `m${n}-${i}`, number: `M-${n}-${i}`, date: `${y}-${mm}-01`, dueDate: `${y}-${mm}-28`, createdAt: i + 1, ...(opts.vendorName ? { vendorName: opts.vendorName } : {}), lines: [line(opts.description ?? "Plan", "1", p)] });
  });
}
