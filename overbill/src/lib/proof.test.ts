import { describe, expect, it } from "vitest";
import { amountOf, proofFor } from "./proof";
import { billCoverage } from "./bill-coverage";
import { auditInvoice } from "./audit/engine";
import { ctx, invoice, line, vendor } from "./audit/eval/fixtures";
import type { AppState, AuditFinding } from "./types";

const inv = invoice({ lines: [line("Plan", "1", "100.00")] });
const f = (o: Partial<AuditFinding>): AuditFinding => ({
  id: "x", invoiceId: inv.id, ruleId: "arithmetic", classification: "LIKELY_ERROR", severity: "high", title: "t", explanation: "e",
  expected: "€147.00", actual: "€174.00", difference: "+€27.00", evidence: ["3 × €49.00"], confidence: "high", confidenceReason: "", uncertainty: "", recommendedAction: "", amountAtRisk: "27.00", ...o,
});

describe("amountOf", () => {
  it("reads plain amounts exactly and refuses everything else", () => {
    expect(amountOf("€1,234.50")?.toFixed(2)).toBe("1234.50");
    expect(amountOf("-€5.00")?.toFixed(2)).toBe("-5.00");
    expect(amountOf("+€27.00")?.toFixed(2)).toBe("27.00");
    expect(amountOf("$110.00")?.toFixed(2)).toBe("110.00");
    expect(amountOf("21%")).toBeNull();
    expect(amountOf("2026-10-01")).toBeNull();
    expect(amountOf("€10.00 per unit")).toBeNull();
  });
});

describe("proofFor", () => {
  it("shows the subtraction and says it reconciles", () => {
    const p = proofFor(f({}), inv);
    expect(p.formula).toBe("€174.00 − €147.00 = +€27.00");
    expect(p.reconciles).toBe(true);
    expect(p.atStakeNote).toBe("At stake equals the difference.");
    expect(p.rows.map((r) => r.label)).toEqual(["Bill says", "Should be", "Difference", "At stake"]);
  });
  it("explains an at-stake figure that includes tax, to the cent", () => {
    const p = proofFor(f({ expected: "€100.00", actual: "€150.00", difference: "+€50.00", amountAtRisk: "60.50" }), inv);
    expect(p.atStakeNote).toContain("21% tax");
    expect(p.atStakeNote).toContain("€60.50");
  });
  it("says so when the rule's headline and subtraction disagree", () => {
    expect(proofFor(f({ difference: "+€30.00" }), inv).reconciles).toBe(false);
  });
  it("does not invent a subtraction for rates or dates", () => {
    const p = proofFor(f({ ruleId: "tax", expected: "21%", actual: "25%", difference: "4 points", amountAtRisk: "4.00" }), inv);
    expect(p.reconciles).toBeNull();
    expect(p.formula).toContain("25%");
    expect(p.rows.at(-1)).toMatchObject({ label: "At stake", value: "€4.00" });
  });
  it("is deterministic and keeps the evidence", () => {
    expect(proofFor(f({}), inv)).toEqual(proofFor(f({}), inv));
    expect(proofFor(f({}), inv).evidence).toEqual(["3 × €49.00"]);
  });
});

describe("billCoverage", () => {
  it("counts what ran, what needs input, and asks for an FX reference rate", () => {
    const b = invoice({ fxCharged: { from: "USD", amount: "10.00", rate: "0.9" } });
    const state = { vendors: [vendor], invoices: [b], contractRates: [], settings: { disabledRules: [] } } as unknown as AppState;
    const audit = auditInvoice(b, ctx([b]));
    const c = billCoverage(b, audit, state);
    expect(c.total).toBe(8);
    expect(c.checked + c.limited + c.off).toBe(8);
    expect(c.needs.some((n) => n.label === "Reference exchange rate")).toBe(true);
    expect(c.line).toMatch(/^\d of 8 checks ran fully · \d need/);
  });
});

describe("coderabbit review fixes", () => {
  it("does not read a date as an amount", () => { expect(amountOf("May 10")).toBeNull(); expect(amountOf("€1,234.50")?.toString()).toBe("1234.5"); });
  it("keeps the printed sign of a difference honest", () => {
    const f = { actual: "€147.00", expected: "€174.00", difference: "+€27.00", amountAtRisk: "27.00", evidence: [], ruleId: "x", confidence: "high", classification: "LIKELY_ERROR" } as never;
    expect(proofFor(f, { currency: "EUR", taxRate: undefined, lineItems: [] }).reconciles).toBe(false);
  });
});
