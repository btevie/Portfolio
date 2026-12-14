import { describe, expect, it } from "vitest";
import { sealInvoice, verifyInvoiceIntegrity } from "./invoice-integrity";
import type { Invoice } from "./types";

const bill: Invoice = { id: "i1", vendorId: "v1", vendorName: "Acme", number: "A-1", date: "2026-12-01", dueDate: "2026-12-31", currency: "EUR", lineItems: [{ id: "l1", description: "Service", quantity: "2", unitPrice: "10.00", total: "20.00", kind: "item" }], subtotal: "20.00", discounts: "0.00", fees: "0.00", taxAmount: "0.00", total: "20.00", paymentStatus: "unpaid", source: "upload", extraction: "csv", createdAt: 1 };

describe("invoice integrity seal", () => {
  it("seals a parsed bill once with a SHA-256 digest and immutable capture time", () => {
    const sealed = sealInvoice(bill, "2026-12-06T10:00:00.000Z");
    expect(sealed.integrity?.payloadSha256).toMatch(/^[a-f0-9]{64}$/);
    expect(sealed.integrity?.ingestedAt).toBe("2026-12-06T10:00:00.000Z");
    expect(verifyInvoiceIntegrity(sealed)).toBe(true);
    expect(sealInvoice({ ...sealed, total: "25.00" }, "2026-12-07T10:00:00.000Z").integrity).toEqual(sealed.integrity);
  });
  it("ignores later payment status but detects changes to captured bill content", () => {
    const sealed = sealInvoice(bill, "2026-12-06T10:00:00.000Z");
    expect(verifyInvoiceIntegrity({ ...sealed, paymentStatus: "paid" })).toBe(true);
    expect(verifyInvoiceIntegrity({ ...sealed, total: "25.00" })).toBe(false);
    expect(verifyInvoiceIntegrity(bill)).toBeNull();
  });
});
