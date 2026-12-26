import { describe, expect, it } from "vitest";
import type { Audits } from "../data/selectors";
import type { AppState, AuditFinding, Invoice } from "../types";
import { annualLeakage } from "./leakage";

const bill = (id: string, date: string, total = "100.00") => ({ id, vendorId: "v", vendorName: "V", number: id, date, dueDate: date, currency: "EUR", total, lineItems: [], paymentStatus: "unpaid", source: "upload", createdAt: 1 }) as unknown as Invoice;
const finding = (id: string, invoiceId: string, ruleId: string, amountAtRisk: string) => ({ id, invoiceId, ruleId, amountAtRisk, severity: "medium" }) as unknown as AuditFinding;
const run = (invoices: Invoice[], findings: AuditFinding[]) => {
  const audits = Object.fromEntries(invoices.map((i) => [i.id, { findings: findings.filter((f) => f.invoiceId === i.id) }])) as unknown as Audits;
  return annualLeakage({ invoices, decisions: {}, recovery: [] } as unknown as AppState, audits, "EUR").toFixed(2);
};
const monthly = [bill("a", "2026-09-01"), bill("b", "2026-10-01"), bill("c", "2026-11-01")];

describe("yearly cost of open findings", () => {
  it("counts two price rises on the latest bill, not only the larger one", () => {
    expect(run(monthly, [finding("1", "c", "price_history", "5.00"), finding("2", "c", "price_history", "3.00")])).toBe("96.00");
  });
  it("replaces an older bill's rise with the newest, in either order", () => {
    const f = [finding("1", "b", "price_history", "9.00"), finding("2", "c", "price_history", "5.00")];
    expect(run(monthly, f)).toBe("60.00");
    expect(run([...monthly].reverse(), [...f].reverse())).toBe("60.00");
  });
  it("never counts more than the bill for overlapping findings", () => {
    expect(run([bill("x", "2026-10-01")], [finding("1", "x", "duplicate", "100.00"), finding("2", "x", "arithmetic", "20.00")])).toBe("100.00");
  });
});
