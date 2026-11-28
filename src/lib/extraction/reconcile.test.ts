import { describe, expect, it } from "vitest";
import { reconcile } from "./reconcile";

const L = (total: string) => ({ description: "x", quantity: "1", unitPrice: total, total, kind: "item" as const });
const base = { discounts: "0.00", taxAmount: "14.28", currency: "EUR" as const, date: "2026-11-03", dueDate: "2026-11-17" };

describe("reconcile", () => {
  it("passes the Brightline bill", () => {
    const r = reconcile({ ...base, lines: [L("49.00"), L("14.50"), L("4.95")], total: "82.73" });
    expect(r.status).toBe("ok");
  });
  it("catches a misread line (14,50 read as 14)", () => {
    const r = reconcile({ ...base, lines: [L("49.00"), L("14.00"), L("4.95")], total: "82.73" });
    expect(r.status).toBe("off");
    expect(r.difference).toBe("0.50");
  });
  it("accepts tax-inclusive prices", () => {
    const r = reconcile({ ...base, lines: [L("60.45"), L("22.28")], total: "82.73" });
    expect(r.status).toBe("ok");
    expect(r.taxIncluded).toBe(true);
  });
  it("handles discounts and cent rounding", () => {
    expect(reconcile({ ...base, taxAmount: "0.00", discounts: "5.00", lines: [L("50.00")], total: "45.01" }).status).toBe("ok");
  });
  it("says so when it cannot check, and flags a due date before the invoice date", () => {
    expect(reconcile({ ...base, lines: [], total: "10.00" }).status).toBe("na");
    expect(reconcile({ ...base, dueDate: "2026-10-01", lines: [L("1.00")], total: "1.00", taxAmount: "0" }).dateProblem).toMatch(/before/);
  });
});
