import { describe, expect, it } from "vitest";
import { buildChain, verifyChain } from "./tamper-log";
import type { AppState } from "./types";

const inv = (id: string, extra: object = {}) => ({ id, vendorId: "v", vendorName: "V", number: id, date: "2026-01-01", dueDate: "2026-02-01", currency: "EUR", lineItems: [{ id: "l", description: "x", quantity: "1", unitPrice: "1", total: "1", kind: "item" }], subtotal: "1", discounts: "0", fees: "0", taxAmount: "0", total: "1", paymentStatus: "unpaid", source: "upload", createdAt: 1, ...extra });
const mk = (invoices: object[]) => ({ invoices, vendors: [] }) as unknown as Pick<AppState, "invoices" | "vendors">;

describe("ledger chain with an optional field missing", () => {
  it("builds for an invoice with taxRate undefined and hashes the same after JSON persistence", () => {
    const s = mk([inv("A", { taxRate: undefined }), inv("B")]);
    const before = buildChain(s);
    const after = buildChain(JSON.parse(JSON.stringify(s)));
    expect(after).toEqual(before);
    expect(verifyChain(JSON.parse(JSON.stringify(s)), before)).toEqual({ ok: true });
  });
  it("still detects an edited record", () => {
    const s = mk([inv("A")]);
    const stored = buildChain(s);
    expect(verifyChain(mk([inv("A", { total: "2" })]), stored).ok).toBe(false);
  });
});
