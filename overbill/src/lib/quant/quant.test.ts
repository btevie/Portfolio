import { describe, expect, it } from "vitest";
import type { AuditFinding, Invoice } from "../types";
import { varianceBridge } from "./bridge";
import { reconcile } from "./reconcile";
import { rankByRecovery } from "./recovery-rank";
import { modifiedZ, robustBaseline } from "./robust";
import { vendorMatrix } from "./vendor-matrix";

const inv = (o: Partial<Invoice> & { lines?: [string, string][] }): Invoice => ({
  id: "a", vendorId: "v", vendorName: "Northwind Hosting", number: "NW-100", date: "2026-10-01", currency: "EUR", total: "45.01", taxAmount: "0.00", paymentStatus: "unpaid",
  lineItems: (o.lines ?? []).map(([description, total], n) => ({ id: String(n), description, total })), ...o,
}) as Invoice;

describe("quant", () => {
  it("handles a flat fee where MAD is zero", () => {
    const b = robustBaseline([50, 50, 50, 50])!;
    expect(b.method).toBe("floor");
    expect(modifiedZ(60, b)).toBeCloseTo(20);
    expect(robustBaseline([1, 2])).toBeNull();
  });
  it("bridges the whole difference", () => {
    const r = varianceBridge(inv({ lines: [["Base", "45.01"]] }), inv({ total: "71.65", lines: [["Base", "45.01"], ["Extra", "26.64"]] }))!;
    expect(r.steps).toEqual([{ label: "New: Extra", delta: "26.64" }]);
  });
  it("finds an overdebit, an open paid bill and an unapplied credit", () => {
    const tx = (amount: string) => [{ date: "2026-10-05", description: "NORTHWIND NW-100", amount, line: 2 }];
    expect(reconcile(tx("50.00"), [inv({})]).map((i) => i.kind)).toEqual(["overdebit", "paid_but_open"]);
    const credit = inv({ id: "c", number: "CR-1", date: "2026-09-01", isCredit: true });
    expect(reconcile(tx("45.01"), [inv({ paymentStatus: "paid" })], [{ credit, remaining: "10.00" }])).toMatchObject([{ kind: "unapplied_credit", amount: "10.00" }]);
    expect(reconcile(tx("20.00"), [inv({})])).toEqual([]);
  });
  it("ranks by expected recovery per minute", () => {
    const f = (ruleId: string, amountAtRisk: string) => ({ ruleId, amountAtRisk, confidence: "high" }) as AuditFinding;
    expect(rankByRecovery([f("price_history", "100.00"), f("duplicate_invoice", "50.00")])[0].finding.ruleId).toBe("duplicate_invoice");
  });
  it("places a flat vendor at zero volatility", () => {
    expect(vendorMatrix([inv({}), inv({ id: "b" }), inv({ id: "d" })], {})[0]).toMatchObject({ errorRate: 0, volatility: 0 });
  });
});
