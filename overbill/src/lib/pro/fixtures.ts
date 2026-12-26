/** Test fixtures shared by the pro/* tests. Not imported by the app. */
import { createSeedState } from "../data/seed";
import type { AppState, Invoice, InvoiceLineItem } from "../types";

let n = 0;
export const line = (description: string, quantity: string, unitPrice: string, total: string, over: Partial<InvoiceLineItem> = {}): InvoiceLineItem => ({ id: `l${++n}`, description, quantity, unitPrice, total, kind: "item", ...over });
export function bill(over: Partial<Invoice> = {}): Invoice {
  const id = over.id ?? `inv-t${++n}`;
  return { id, vendorId: "v-t", vendorName: "Test Vendor BV", number: `T-${id}`, date: "2026-11-01", dueDate: "2026-12-01", currency: "EUR", lineItems: [], subtotal: "100.00", discounts: "0.00", fees: "0.00", taxAmount: "0.00", total: "100.00", paymentStatus: "unpaid", source: "upload", createdAt: ++n, ...over };
}
/** The seed state with its sample data swapped for the given bills (and a vendor "v-t"). */
export function stateWith(invoices: Invoice[], over: Partial<AppState> = {}): AppState {
  const seed = createSeedState();
  const v = { ...seed.vendors[0], id: "v-t", name: "Test Vendor BV" };
  return { ...seed, vendors: [v], invoices, credits: [], recovery: [], decisions: {}, ...over };
}
export const ctx = () => { let k = 0; return { id: () => `e${++k}`, now: () => "2026-12-01T10:00:00.000Z", today: "2026-12-01" }; };
