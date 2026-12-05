import { describe, expect, it } from "vitest";
import { annualImpact, loopStage, pendingWithVendor } from "./loop";
import type { AuditFinding, Invoice, RecoveryRecord } from "./types";

const rec = (p: Partial<RecoveryRecord>): RecoveryRecord => ({ id: "r", vendorId: "v", vendorName: "V", title: "t", amount: "20.00", currency: "EUR", status: "disputed", notes: "", createdAt: "2026-01-01", updatedAt: "2026-01-01", ...p });
const inv = (date: string, p: Partial<Invoice> = {}) => ({ id: date, vendorId: "v", currency: "EUR", date, paymentStatus: "unpaid", ...p }) as Invoice;
const finding = (p: Partial<AuditFinding> = {}) => ({ ruleId: "unexpected_fee", amountAtRisk: "4.00", ...p }) as AuditFinding;

describe("money held by vendors", () => {
  it("ignores a claim on a bill that was never paid", () => {
    expect(pendingWithVendor([rec({ invoiceId: "a" })], [inv("2026-01-01", { id: "a" })], "EUR").toFixed(2)).toBe("0.00");
  });
  it("ignores a promised credit against a bill still unpaid: it lowers what is owed", () => {
    expect(pendingWithVendor([rec({ invoiceId: "a", status: "credit_issued" })], [inv("2026-01-01", { id: "a" })], "EUR").toFixed(2)).toBe("0.00");
  });
  it("counts paid claims and promised credits, less what came back, in one currency", () => {
    const records = [rec({ invoiceId: "a", recoveredAmount: "5.00" }), rec({ id: "s", status: "credit_issued", confirmedAmount: "10.00" }), rec({ id: "u", currency: "USD", status: "credit_issued" }), rec({ id: "d", status: "recovered", invoiceId: "a" })];
    expect(pendingWithVendor(records, [inv("2026-01-01", { id: "a", paymentStatus: "paid" })], "EUR").toFixed(2)).toBe("25.00");
  });
});

describe("loop stage", () => {
  it("never calls a promise recovered", () => {
    expect(loopStage(undefined)).toBe(0);
    expect(loopStage(rec({ status: "flagged" }))).toBe(0);
    expect(loopStage(rec({ status: "credit_issued" }))).toBe(1);
    expect(loopStage(rec({ status: "recovered" }))).toBe(2);
    expect(loopStage(undefined, "dismissed")).toBeNull();
  });
});

describe("annual impact", () => {
  const monthly = [inv("2026-01-01"), inv("2026-02-01"), inv("2026-03-01")];
  it("multiplies a repeating charge on a monthly vendor", () => {
    expect(annualImpact(finding(), monthly[2], monthly)?.toFixed(2)).toBe("48.00");
  });
  it("stays silent for one-off errors, too little history or irregular bills", () => {
    expect(annualImpact(finding({ ruleId: "duplicate_line" }), monthly[2], monthly)).toBeNull();
    expect(annualImpact(finding(), monthly[1], monthly.slice(0, 2))).toBeNull();
    const yearly = [inv("2024-01-01"), inv("2025-01-01"), inv("2026-01-01")];
    expect(annualImpact(finding(), yearly[2], yearly)).toBeNull();
  });
});
