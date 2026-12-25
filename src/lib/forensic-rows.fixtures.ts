/** Small bill builders for forensic-rows.test.ts. */
import { DEFAULT_CONFIG, type AuditContext } from "./audit/types";
import type { Invoice } from "./types";

export const rowOf = (description: string, quantity: string, unitPrice: string, total: string) => ({ id: description, description, quantity, unitPrice, total, kind: "item" as const });
export const billOf = (lineItems: Invoice["lineItems"], over: Partial<Invoice> = {}): Invoice => ({
  id: "i", vendorId: "v", vendorName: "Acme", number: over.id ?? "1", date: "2026-12-01", dueDate: "2026-12-20", currency: "EUR", lineItems,
  subtotal: "0.00", discounts: "0.00", fees: "0.00", taxAmount: "0.00", total: "0.00", paymentStatus: "unpaid", source: "upload", createdAt: 1, ...over,
});
export const BASE_CONFIG_FOR_TEST: AuditContext = { today: "2026-12-25", invoices: [], contractRates: [], config: DEFAULT_CONFIG };
