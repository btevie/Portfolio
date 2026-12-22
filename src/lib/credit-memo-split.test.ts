/* eslint-disable @typescript-eslint/no-explicit-any -- tests feed deliberately malformed data */
import { describe, expect, it } from "vitest";
import { bill } from "./pro/fixtures";
import type { RecoveryRecord } from "./types";
import { disputeBalance, matchCreditMemos } from "./credit-memo-link";

const rec = (o: Partial<RecoveryRecord> = {}): RecoveryRecord => ({ id: "r1", vendorId: "v-t", vendorName: "Test Vendor BV", invoiceId: "i1", title: "Overcharge", amount: "100.00", currency: "EUR", status: "disputed", notes: "", createdAt: "2026-11-05", updatedAt: "2026-11-05", ...o } as RecoveryRecord);
const credit = (id: string, total: string) => bill({ id, number: id.toUpperCase(), isCredit: true, date: "2026-11-20", total });
const pending = (state: any, r: RecoveryRecord) => disputeBalance(r, matchCreditMemos(state, "2026-12-01").filter((m) => m.recordId === r.id));

describe("disputeBalance counts the allocated part of a memo", () => {
  it("a 100 memo against a 60 case pends 60, no excess", () => {
    const r = rec({ amount: "60.00" });
    const b = pending({ invoices: [bill({ id: "i1" }), credit("cn1", "100.00")], recovery: [r], credits: [] }, r);
    expect(b.pendingMinor).toBe(BigInt(6000));
    expect(b.excessMinor).toBe(BigInt(0));
  });
  it("a memo split across two cases is not counted in full on each", () => {
    const r1 = rec({ id: "r1", amount: "60.00" }), r2 = rec({ id: "r2", amount: "60.00", invoiceId: "i2" });
    const state = { invoices: [bill({ id: "i1" }), bill({ id: "i2" }), credit("cn1", "100.00")], recovery: [r1, r2], credits: [] };
    expect(pending(state, r1).pendingMinor + pending(state, r2).pendingMinor).toBeLessThanOrEqual(BigInt(10000));
  });
});
