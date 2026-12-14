import { describe, expect, it } from "vitest";
import { annualizedCreep, billBridge, forecastWithBands, monthlySpend, overlappingCoverage, recoveryFunnel } from "./analytics";
import type { AuditFinding, Invoice, InvoiceLineItem, RecoveryRecord } from "./types";

const line = (o: Partial<InvoiceLineItem>): InvoiceLineItem => ({ id: "l", description: "Electricity kWh", quantity: "100", unitPrice: "0.24", total: "24.00", kind: "item", ...o });
const inv = (o: Partial<Invoice>): Invoice => ({
  id: "i", vendorId: "v", vendorName: "Acme", number: "1", date: "2026-10-01", dueDate: "2026-10-30", currency: "EUR", lineItems: [],
  subtotal: "0.00", discounts: "0.00", fees: "0.00", taxAmount: "0.00", total: "100.00", paymentStatus: "unpaid", source: "upload", createdAt: 1, ...o,
});

describe("billBridge", () => {
  it("usage + rate + fees equals the total change to the cent", () => {
    const a = inv({ total: "29.04", lineItems: [line({ quantity: "100", total: "24.00" })], taxAmount: "5.04" });
    const b = inv({ id: "j", date: "2026-11-01", total: "71.50", lineItems: [line({ quantity: "215", total: "60.20" }), line({ id: "m", description: "Admin fee", kind: "fee", quantity: "1", total: "2.50" })], taxAmount: "8.80" });
    const r = billBridge(a, b)!;
    expect(r.delta).toBe("42.46");
    expect(D(r.usage).plus(r.rate).plus(r.fees).toFixed(2)).toBe(r.delta);
    expect(Number(r.usage)).toBeCloseTo(27.6, 2); // 115 × 0.24
    expect(Number(r.rate)).toBeCloseTo(8.6, 1); // 215 × (0.28 − 0.24)
    expect(r.sentence).toContain("rose");
  });
  it("is exact for awkward thirds and refuses mixed currencies", () => {
    const a = inv({ total: "10.00", lineItems: [line({ quantity: "3", total: "10.00" })] });
    const b = inv({ id: "j", date: "2026-11-01", total: "17.77", lineItems: [line({ quantity: "7", total: "17.77" })] });
    const r = billBridge(a, b)!;
    expect(D(r.usage).plus(r.rate).plus(r.fees).toFixed(2)).toBe("7.77");
    expect(billBridge(a, inv({ currency: "USD" }))).toBeNull();
  });
  it("refuses comparisons across vendors or backwards in time", () => {
    const a = inv({ id: "a", vendorId: "vendor-a", date: "2026-10-01" });
    const b = inv({ id: "b", vendorId: "vendor-b", date: "2026-11-01" });
    expect(billBridge(a, b)).toBeNull();
    expect(billBridge(b, { ...b, vendorId: "vendor-a", date: "2026-09-01" })).toBeNull();
  });
});
import { D } from "./audit/money";

describe("annualizedCreep", () => {
  const months = (totals: string[]) => totals.map((t, k) => inv({ id: `m${k}`, date: `2026-0${k + 1}-01`, total: t, createdAt: k }));
  it("multiplies the monthly rise by 12", () => {
    const r = annualizedCreep(months(["100", "100", "100", "108.50", "108.50", "108.50"]))!;
    expect(r.monthlyDelta).toBe("8.50");
    expect(r.annual).toBe("102.00");
    expect(r.sentence).toContain("€102.00");
  });
  it("stays quiet when flat, short or mixed-currency", () => {
    expect(annualizedCreep(months(["100", "100", "100", "101", "101", "101"]))).toBeNull();
    expect(annualizedCreep(months(["100", "100", "100"]))).toBeNull();
    const mixed = months(["100", "100", "100", "120", "120", "120"]); mixed[5] = { ...mixed[5], currency: "USD" };
    expect(annualizedCreep(mixed)).toBeNull();
  });
  it("does not annualize quarterly or irregular invoices as monthly creep", () => {
    const quarterly = months(["100", "100", "100", "120", "120", "120"]).map((i, k) => ({ ...i, date: `2026-${String(1 + k * 3).padStart(2, "0")}-01` }));
    expect(annualizedCreep(quarterly)).toBeNull();
    const irregular = months(["100", "100", "100", "120", "120", "120"]).map((i, k) => ({ ...i, date: ["2026-01-01", "2026-02-01", "2026-03-01", "2026-05-01", "2026-06-01", "2026-07-01"][k] }));
    expect(annualizedCreep(irregular)).toBeNull();
  });
  it("does not compare bills from different vendors", () => {
    const mixed = months(["100", "100", "100", "120", "120", "120"]);
    mixed[5] = { ...mixed[5], vendorId: "another-vendor" };
    expect(annualizedCreep(mixed)).toBeNull();
  });
});

describe("forecastWithBands", () => {
  it("gives six widening bands, 95% outside 80%", () => {
    const f = forecastWithBands([100, 104, 99, 107, 103, 110, 106, 112])!;
    expect(f).toHaveLength(6);
    for (const p of f) { expect(p.lo95).toBeLessThanOrEqual(p.lo80); expect(p.hi95).toBeGreaterThanOrEqual(p.hi80); expect(p.lo80).toBeGreaterThanOrEqual(0); }
    expect(f[5].hi95 - f[5].lo95).toBeGreaterThan(f[0].hi95 - f[0].lo95);
    expect(forecastWithBands([1, 2, 3])).toBeNull();
    expect(forecastWithBands([1, 2, 3, 4, 5, -1])).toBeNull();
    expect(forecastWithBands([1, 2, 3, 4, 5, 6], 0)).toBeNull();
  });
});

describe("overlappingCoverage", () => {
  it("links device cover on a telecom bill with contents insurance elsewhere", () => {
    const o = overlappingCoverage([
      inv({ id: "a", vendorName: "KPN", lineItems: [line({ description: "Toestelverzekering iPhone" })] }),
      inv({ id: "b", vendorName: "Centraal Beheer", lineItems: [line({ description: "Inboedelverzekering elektronica" })] }),
      inv({ id: "c", vendorName: "Solo", lineItems: [line({ description: "Netflix" })] }),
    ]);
    expect(o).toHaveLength(1);
    expect(o[0].vendors).toEqual(["KPN", "Centraal Beheer"]);
  });
  it("ignores one vendor charging twice", () => {
    expect(overlappingCoverage([inv({ lineItems: [line({ description: "ChatGPT Plus" }), line({ id: "x", description: "OpenAI API" })] })])).toEqual([]);
  });
});

describe("monthlySpend and recoveryFunnel keep currencies apart", () => {
  it("never adds EUR to USD", () => {
    const s = monthlySpend([inv({ id: "a", total: "100.00" }), inv({ id: "b", total: "50.00" }), inv({ id: "c", currency: "USD", total: "999.00" })]);
    expect(s.map((x) => [x.currency, x.months[0].total]).sort()).toEqual([["EUR", 150], ["USD", 999]]);
  });
  it("does not mark resolved or dismissed findings as still flagged", () => {
    const bill = inv({ id: "flagged-bill" });
    const finding: AuditFinding = { id: "f-1", invoiceId: bill.id, ruleId: "price_history", classification: "REVIEW_NEEDED", severity: "low", title: "Possible rise", explanation: "", expected: "", actual: "", difference: "", evidence: [], confidence: "medium", confidenceReason: "", uncertainty: "", recommendedAction: "", amountAtRisk: "10.00" };
    const s = monthlySpend([bill], { [bill.id]: [finding] }, { "f-1": "resolved" });
    expect(s[0].months[0].flagged).toBe(false);
    const dismissed = monthlySpend([bill], { [bill.id]: [finding] }, { "f-1": "dismissed" });
    expect(dismissed[0].months[0].flagged).toBe(false);
  });
  it("counts partial money returned and uses only recorded settlement dates", () => {
    const rec = (o: Partial<RecoveryRecord>): RecoveryRecord => ({ id: "r", vendorId: "v", vendorName: "Acme", title: "t", amount: "40.00", currency: "EUR", status: "flagged", notes: "", createdAt: "2026-10-01", updatedAt: "2026-10-11", ...o });
    const [f] = recoveryFunnel([rec({ id: "1" }), rec({ id: "2", status: "disputed" }), rec({ id: "3", status: "recovered", recoveredAmount: "10.00", events: [{ id: "e", at: "2026-10-11T00:00:00.000Z", kind: "received", text: "Refund received", date: "2026-10-11", amount: "10.00" }] }), rec({ id: "4", status: "dismissed" })]);
    expect([f.flagged, f.disputed, f.recovered]).toEqual([3, 2, 1]);
    expect(f.recoveredAmount).toBe("10.00");
    expect(f.recoveryRate).toBe(0.5);
    expect(f.daysToRefund[0].days).toBe(10);
    const withoutSettlementDate = recoveryFunnel([rec({ id: "5", status: "recovered", recoveredAmount: "2.00" })])[0];
    expect(withoutSettlementDate.daysToRefund).toEqual([]);
  });
});
