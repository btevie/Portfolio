import { canonical, sha256Hex } from "./state-ledger";
import type { Invoice, InvoiceIntegrity } from "./types";

/** Hash only the bill payload captured by the reader. Later payment, dispute, and note state is outside the seal. */
export function invoicePayload(i: Invoice): unknown {
  return {
    vendorId: i.vendorId, vendorName: i.vendorName, number: i.number, date: i.date, dueDate: i.dueDate, currency: i.currency,
    lineItems: i.lineItems.map((l) => ({ id: l.id, description: l.description, quantity: l.quantity, unitPrice: l.unitPrice, total: l.total, kind: l.kind, taxRate: l.taxRate })),
    subtotal: i.subtotal, discounts: i.discounts, fees: i.fees, taxAmount: i.taxAmount, taxRate: i.taxRate, total: i.total,
    extraction: i.extraction, uncertainFields: i.uncertainFields, readNotes: i.readNotes, isCredit: i.isCredit,
  };
}

export function validInvoiceIntegrity(v: unknown): v is InvoiceIntegrity {
  if (!v || typeof v !== "object") return false;
  const x = v as Partial<InvoiceIntegrity>;
  return x.version === 1 && typeof x.payloadSha256 === "string" && /^[a-f0-9]{64}$/.test(x.payloadSha256)
    && typeof x.ingestedAt === "string" && Number.isFinite(Date.parse(x.ingestedAt)) && x.ingestedAt.length <= 40;
}

/** Adds the first-save seal once. Existing seals are immutable and survive subsequent edits/imports. */
export function sealInvoice(i: Invoice, ingestedAt = new Date().toISOString()): Invoice {
  if (validInvoiceIntegrity(i.integrity)) return i;
  return { ...i, integrity: { version: 1, payloadSha256: sha256Hex(canonical(invoicePayload(i))), ingestedAt } };
}

export function verifyInvoiceIntegrity(i: Invoice): boolean | null {
  if (!validInvoiceIntegrity(i.integrity)) return null;
  return sha256Hex(canonical(invoicePayload(i))) === i.integrity.payloadSha256;
}
