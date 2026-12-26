import { describe, expect, it } from "vitest";
import { auditInvoice, configFromSettings } from "./audit/engine";
import { applyHold, holdOf, residualOf } from "./audit/reconcile-gate";
import { toMinor, mulMinor } from "./engine/minor";
import { normalizeSignMarkers, splitSign } from "./engine/signed";
import { groupIntoLines, pdfLinesToText } from "./extraction/pdf-layout";
import { parseCsv, parseText } from "./extraction/parsers";
import { isCreditDocument } from "./extraction/credit";
import { crossFoot } from "./extraction/cross-foot";
import { mad, median, normCdf, wilson } from "./quant/stats-core";
import type { Invoice } from "./types";

const bill = (over: Partial<Invoice> = {}): Invoice => ({
  id: "i1", vendorId: "v1", vendorName: "Acme", number: "A-1", date: "2026-03-01", dueDate: "2026-03-31", currency: "EUR",
  lineItems: [{ id: "l1", description: "Hosting", quantity: "1", unitPrice: "100.00", total: "100.00", kind: "item" }],
  subtotal: "100.00", discounts: "0.00", fees: "0.00", taxAmount: "21.00", taxRate: "21", total: "121.00",
  paymentStatus: "unpaid", source: "upload", extraction: "pdf", createdAt: 0, ...over,
});
const audit = (i: Invoice) => auditInvoice(i, { today: "2026-03-02", invoices: [i], contractRates: [], config: configFromSettings({ sensitivity: "balanced", disabledRules: [] }) });

describe("exact-cent reconciliation", () => {
  it("passes a bill that adds up, tax-exclusive and tax-inclusive", () => {
    expect(residualOf(bill())!.residualMinor).toBe(BigInt(0));
    const inclusive = bill({ lineItems: [{ id: "l1", description: "Receipt item", quantity: "1", unitPrice: "121.00", total: "121.00", kind: "item" }], subtotal: "121.00" });
    expect(holdOf(inclusive)).toBeNull();
  });
  it("counts fee lines once and takes credit lines off", () => {
    const i = bill({ lineItems: [...bill().lineItems, { id: "f", description: "Admin fee", quantity: "1", unitPrice: "5.00", total: "5.00", kind: "fee" }, { id: "c1", description: "Credit A", quantity: "1", unitPrice: "-2.00", total: "-2.00", kind: "item" }, { id: "c2", description: "Credit B", quantity: "1", unitPrice: "-3.00", total: "-3.00", kind: "item" }], subtotal: "95.00", fees: "5.00", total: "121.00" });
    expect(residualOf(i)!.residualMinor).toBe(BigInt(0));
  });
  it("shows a one-cent gap, claims no money, and releases when confirmed", () => {
    const i = bill({ total: "121.01" });
    const r = audit(i);
    expect(r.classification).toBe("REVIEW_NEEDED");
    expect(r.findings[0].id).toContain("reconciliation");
    expect(r.findings[0].title).toContain("0.01");
    expect(r.findings.every((f) => f.amountAtRisk === "0.00")).toBe(true);
    const confirmed = { ...i, figuresConfirmed: residualOf(i)!.stamp };
    expect(holdOf(confirmed)).toBeNull();
    expect(holdOf({ ...confirmed, total: "121.02" })).not.toBeNull(); // the confirmation covers only the figures it was given for
  });
  it("holds a large overcharge until confirmed, then claims it", () => {
    const i = bill({ total: "171.00" });
    expect(audit(i).classification).toBe("REVIEW_NEEDED");
    const after = audit({ ...i, figuresConfirmed: residualOf(i)!.stamp });
    expect(after.classification).toBe("LIKELY_ERROR");
    expect(after.findings.some((f) => f.amountAtRisk === "50.00")).toBe(true);
  });
  it("leaves demo and hand-entered bills alone", () => {
    expect(holdOf(bill({ total: "171.00", source: "demo" }))).toBeNull();
    expect(holdOf(bill({ total: "171.00", extraction: undefined }))).toBeNull();
  });
  it("holds claims from a hard-to-read photo even when it adds up", () => {
    const i = bill({ extraction: "ocr", ocrConfidence: 52 });
    expect(holdOf(i)!.reasons).toEqual(["low_ocr"]);
    expect(holdOf({ ...i, ocrConfidence: 91 })).toBeNull();
    const claim = { ...applyHold(bill({ total: "171.00" }), [])[0], id: "x", amountAtRisk: "9.00" };
    expect(applyHold(i, [claim])[1].amountAtRisk).toBe("0.00");
  });
});

describe("credits and reversals are negative integer cents", () => {
  it.each(["($12.50)", "12.50-", "-12.50", "−12.50", "12.50 CR", "12.50 CREDIT", "12.50 REVERSAL", "CR 12.50", "$-12.50", "-$12.50"])("reads %s as -1250", (raw) => {
    const s = splitSign(raw)!;
    expect(s.negative).toBe(true);
    expect(toMinor(s.core.replace(/[$€]/g, ""), "USD")).toBe(BigInt(1250));
  });
  it.each(["Refund ($12.50)", "Refund 12.50-", "Refund 12.50 CR", "Refund 12.50 CREDIT", "Refund 12.50 REVERSAL", "Reversal of March 12.50"])("rewrites %s with a leading minus", (l) => {
    expect(normalizeSignMarkers(l)).toMatch(/-\$?12\.50$/);
  });
  it.each(["Credit card surcharge 2.00", "Reversal fee 15.00", "VISA CREDIT 12.50", "Order AB-12", "Period 2025 - 12.00"])("leaves %s as a charge", (l) => {
    expect(normalizeSignMarkers(l)).toBe(l);
  });
  it("keeps the sign through the CSV, table and PDF readers", () => {
    const csv = parseCsv("description,quantity,unit_price,line_total,total\nPlan,1,50.00,50.00,37.50\nRefund,1,12.50 CREDIT,12.50 CREDIT,37.50", "USD");
    expect(csv.lines[1].total).toBe("-12.50");
    const piped = parseText("Vendor: A\nPlan | 1 | 50.00 | 50.00\nRefund | 1 | (12.50) | (12.50)\nTotal: 37.50", "USD");
    expect(piped.lines[1].total).toBe("-12.50");
    expect(parseText(pdfLinesToText(["Acme", "Plan 1 50.00 50.00", "Refund 1 12.50 12.50 CR", "Total 37.50"]), "USD", "pdf").lines[1].total).toBe("-12.50");
    expect(isCreditDocument("Acme\nTotal 12.50 CR")).toBe(true);
    expect(crossFoot({ lines: [{ description: "Refund", quantity: "1", unitPrice: "12.50-", total: "12.50 CR" }] }).balanced).toBe(true);
  });
});

describe("rows and ambiguity", () => {
  it("keeps each price on its own row when rows are tight", () => {
    const at = (str: string, x: number, y: number) => ({ str, x, y, w: 10 });
    expect(groupIntoLines([at("Water", 0, 100), at("Power", 0, 97.6), at("2.00", 80, 98.1), at("1.00", 80, 99.8)])).toEqual(["Water 1.00", "Power 2.00"]);
  });
  it("asks about a day/month date when only a euro sign says it is European", () => {
    const e = parseText("Vendor: A\nDate: 04/05/2026\nPlan | 1 | €10.00 | €10.00\nTotal: €10.00", "EUR");
    expect(e.date).toBe("2026-05-04");
    expect(e.lowConfidence).toContain("date");
    expect(parseText("Factuur\nVendor: A\nDate: 04/05/2026\nPlan | 1 | 10.00 | 10.00", "EUR").lowConfidence).not.toContain("date");
  });
});

describe("closed-form reference values", () => {
  it("matches textbook figures", () => {
    expect(median([1, 2, 3, 4, 100])).toBe(3);
    expect(mad([1, 2, 3, 4, 100])).toBe(1);
    expect(normCdf(0)).toBeCloseTo(0.5, 6);
    expect(normCdf(1.959964)).toBeCloseTo(0.975, 5);
    const w = wilson(5, 10);
    expect(w.lo).toBeCloseTo(0.2366, 3);
    expect(w.hi).toBeCloseTo(0.7634, 3);
    expect(mulMinor("3", "0.335", "EUR")).toBe(BigInt(101)); // 1.005 rounds half up, with no float drift
    expect(toMinor("19.99", "EUR") * BigInt(3)).toBe(BigInt(5997));
  });
});
