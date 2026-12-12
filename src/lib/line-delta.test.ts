import { describe, expect, it } from "vitest";
import { lineDeltas } from "./line-delta";
import type { AuditFinding, InvoiceLineItem } from "./types";

const line = (id: string, description = id): InvoiceLineItem => ({ id, description, quantity: "1", unitPrice: "1.00", total: "1.00", kind: "item" });
const finding = (id: string, p: Partial<AuditFinding> = {}): AuditFinding => ({
  id, invoiceId: "i", ruleId: "arithmetic", classification: "LIKELY_ERROR", severity: "high", title: "t", explanation: "", expected: "€114.00", actual: "€124.00", difference: "€10.00",
  evidence: [], confidence: "high", confidenceReason: "", uncertainty: "", recommendedAction: "", amountAtRisk: "10.00", ...p,
});
const inv = { lineItems: [line("l1"), line("l10"), line("l2", "Admin fee")] };

describe("lineDeltas", () => {
  it("puts the finding's own figures on the one line it points at", () => {
    expect(lineDeltas(inv, [finding("arith-l1")])).toEqual({ l1: { findingId: "arith-l1", expected: "€114.00", billed: "€124.00", severe: true } });
  });
  it("does not confuse l1 with l10", () => {
    expect(Object.keys(lineDeltas(inv, [finding("arith-l10")]))).toEqual(["l10"]);
  });
  it("marks a review finding as a warning", () => {
    expect(lineDeltas(inv, [finding("x-l1", { classification: "REVIEW_NEEDED" })]).l1.severe).toBe(false);
  });
  it.each([
    ["informational", { informational: true as const }],
    ["same value twice", { actual: "€114.00" }],
    ["prose instead of a figure", { expected: "no new fees on this vendor's bills" }],
    ["no figure at all", { expected: "none" }],
  ])("shows nothing for %s", (_n, p) => {
    expect(lineDeltas(inv, [finding("arith-l1", p)])).toEqual({});
  });
  it("shows nothing for a finding about the whole bill", () => {
    expect(lineDeltas(inv, [finding("dup-invoice")])).toEqual({});
  });
  it("keeps the first finding when two point at the same line", () => {
    expect(lineDeltas(inv, [finding("a-l1"), finding("b-l1", { actual: "€999.00" })]).l1.findingId).toBe("a-l1");
  });
});
