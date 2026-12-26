import { describe, expect, it } from "vitest";
import { invoiceExposure } from "./data/selectors";
import { reconcileMathFindings } from "./audit/reconcile-math";
import type { AuditFinding, Invoice } from "./types";

const f = (ruleId: string, amountAtRisk: string, key = "k") => ({ id: `i:${ruleId}:${key}`, ruleId, amountAtRisk }) as AuditFinding;

describe("overlapping money at risk", () => {
  it("counts a price rise and the agreed-rate breach behind it once", () => {
    expect(invoiceExposure([f("contract_rate", "100.00", "rate-r-l"), f("price_history", "100.00")], "950.00").toString()).toBe("100");
  });
  it("keeps the larger of the two, and still adds unrelated findings", () => {
    expect(invoiceExposure([f("unexpected_fee", "9.00"), f("price_history", "30.00"), f("tax", "4.00")], "950.00").toString()).toBe("43"); // the price rise is measured without fees, so the fee adds to it
  });
  it("does not price an unlabelled line that happens to equal two others", () => {
    const lineItems = [["Base plan", "100.00"], ["Add-on A", "50.00"], ["Add-on B", "50.00"]].map(([description, total], n) => ({ id: `l${n}`, description, quantity: "1", unitPrice: total, total, kind: "item" }));
    const found = reconcileMathFindings({ id: "i", currency: "EUR", lineItems, subtotal: "200.00", total: "200.00", taxAmount: "0", discounts: "0", fees: "0" } as unknown as Invoice);
    expect(found).toEqual([]); // the lines already add up to the subtotal and nothing says "summary"
  });
});
