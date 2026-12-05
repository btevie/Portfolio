import { describe, expect, it } from "vitest";
import { buildChain, verifyStateChain } from "./state-ledger";
import type { AppState } from "./types";

const inv = (id: string) => ({ id, vendorId: "v", vendorName: "V", number: id, date: "2026-01-01", dueDate: "2026-02-01", currency: "EUR", lineItems: [], subtotal: "1", discounts: "0", fees: "0", taxAmount: "0", total: "1", paymentStatus: "unpaid", source: "upload", createdAt: 1 });
const state = (medKey: string) => ({ invoices: [inv("A"), inv("B")], recovery: [], medicalBills: { [medKey]: { checked: true } } }) as unknown as Pick<AppState, "invoices" | "recovery" | "medicalBills">;

describe("state ledger", () => {
  it("detects a medical record moved to another invoice with its contents unchanged", () => {
    const stored = buildChain(state("A"));
    expect(verifyStateChain(state("A"), stored)).toEqual({ ok: true });
    expect(verifyStateChain(state("B"), stored).ok).toBe(false);
  });
  it("round-trips through JSON without a false alarm", () => {
    const s = state("A");
    const stored = JSON.parse(JSON.stringify(buildChain(s)));
    expect(verifyStateChain(JSON.parse(JSON.stringify(s)), stored)).toEqual({ ok: true });
  });
  it("treats an older chain version as nothing to compare", () => {
    expect(verifyStateChain(state("A"), { ...buildChain(state("A")), v: 1 })).toEqual({ ok: true });
  });
  it("an invoice without a tax rate builds, and hashes the same after JSON persistence", () => {
    const s = { invoices: [{ ...inv("A"), taxRate: undefined }, inv("B")], recovery: [], medicalBills: {} } as unknown as Pick<AppState, "invoices" | "recovery" | "medicalBills">;
    const before = buildChain(s);
    const after = buildChain(JSON.parse(JSON.stringify(s)));
    expect(after.head).toBe(before.head);
    expect(verifyStateChain(JSON.parse(JSON.stringify(s)), before)).toEqual({ ok: true });
  });
});
