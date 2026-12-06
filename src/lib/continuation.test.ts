import { describe, expect, it } from "vitest";
import { continuationSteps } from "./continuation";
import { createSeedState } from "./data/seed";
import type { Audits } from "./data/selectors";
import type { AppState, Invoice, RecoveryRecord } from "./types";

const inv = (o: Partial<Invoice>): Invoice => ({
  id: "i1", vendorId: "v", vendorName: "Acme", number: "1", date: "2026-10-01", dueDate: "2026-10-30", currency: "EUR", lineItems: [],
  subtotal: "0.00", discounts: "0.00", fees: "0.00", taxAmount: "0.00", total: "100.00", paymentStatus: "unpaid", source: "upload", createdAt: 1, ...o,
});
const base = (o: Partial<AppState>): AppState => ({ ...createSeedState(), vendors: [], invoices: [], recovery: [], credits: [], decisions: {}, ...o });
const none: Audits = {};

describe("continuationSteps: no screen is a dead end", () => {
  it("with no bills, offers the sample first and uploading second", () => {
    const ids = continuationSteps(base({}), none).map((s) => s.id);
    expect(ids).toEqual(["sample", "upload"]);
  });
  it("with bills but nothing flagged, points at recurring charges and another bill", () => {
    const s = continuationSteps(base({ invoices: [inv({})] }), none);
    expect(s.map((x) => x.id)).toEqual(["recurring", "upload"]);
    expect(s.every((x) => x.href)).toBe(true);
  });
  it("counts open disputes with a plain integer and ignores demo or closed cases", () => {
    const rec = (o: Partial<RecoveryRecord>): RecoveryRecord => ({ id: "r", vendorId: "v", vendorName: "Acme", title: "t", amount: "10.00", currency: "EUR", status: "disputed", notes: "", createdAt: "2026-10-01", updatedAt: "2026-10-01", ...o });
    const s = continuationSteps(base({ invoices: [inv({})], recovery: [rec({ id: "a" }), rec({ id: "b", status: "recovered" }), rec({ id: "c", source: "demo" })] }), none);
    expect(s.find((x) => x.id === "cases")?.count).toBe(1);
  });
  it("leaves out the screen the person is already on and honours the limit", () => {
    const s = continuationSteps(base({ invoices: [inv({})] }), none, { skip: ["/subscriptions"] });
    expect(s.map((x) => x.id)).toEqual(["upload"]);
    expect(continuationSteps(base({}), none, { limit: 1 })).toHaveLength(1);
  });
  it("never treats simulated bills as the person's own history", () => {
    const s = continuationSteps(base({ invoices: [inv({ extraction: "mock" })] }), none);
    expect(s[0].id).toBe("sample");
  });
});
