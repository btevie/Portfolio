import { describe, expect, it } from "vitest";
import { personalPrecision, precisionTable } from "./personal-precision";
import { accuracyScorecard } from "./scorecard";
import { rankByExpectedValue } from "./ev-rank";
import type { AuditFinding, FindingDecision } from "../types";

const f = (id: string, ruleId: AuditFinding["ruleId"], amount = "100.00"): AuditFinding => ({ id, invoiceId: "i", ruleId, classification: "LIKELY_ERROR", severity: "medium", title: "t", explanation: "", expected: "", actual: "", difference: "", evidence: [], confidence: "medium", confidenceReason: "", uncertainty: "", recommendedAction: "", amountAtRisk: amount });

describe("personal precision", () => {
  it("equals the backtest prior with no decisions", () => {
    const r = personalPrecision("arithmetic", [f("a", "arithmetic")], {});
    expect(r.decided).toBe(0); expect(r.p).toBeCloseTo(r.prior, 10);
  });
  it("moves toward the person's own calls, and dismissals lower it", () => {
    const list = Array.from({ length: 10 }, (_, i) => f(`p${i}`, "price_history"));
    const dec: Record<string, FindingDecision> = Object.fromEntries(list.map((x) => [x.id, "dismissed"]));
    const r = personalPrecision("price_history", list, dec);
    expect(r.wrong).toBe(10); expect(r.p).toBeLessThan(r.prior); expect(r.p).toBeLessThan(0.5);
    expect(r.lo).toBeLessThan(r.p); expect(r.hi).toBeGreaterThan(r.p);
  });
  it("counts confirmed and resolved as right, and ignores open and held", () => {
    const list = [f("a", "tax"), f("b", "tax"), f("c", "tax"), f("d", "tax")];
    const r = personalPrecision("tax", list, { a: "confirmed", b: "resolved", c: "held", d: "open" });
    expect(r.right).toBe(2); expect(r.wrong).toBe(0);
  });
  it("feeds the ranking: a check the person keeps dismissing is worth less per minute", () => {
    const fs = [f("y", "arithmetic", "100.00")];
    const many = Array.from({ length: 12 }, (_, i) => f(`d${i}`, "arithmetic"));
    const dec: Record<string, FindingDecision> = Object.fromEntries(many.map((x) => [x.id, "dismissed"]));
    const base = rankByExpectedValue(fs)[0], mine = rankByExpectedValue(fs, undefined, undefined, precisionTable([...fs, ...many], dec))[0];
    expect(mine.precision).toBeLessThan(base.precision); expect(mine.perMinute).toBeLessThan(base.perMinute);
  });
});

describe("scorecard", () => {
  it("reports rates as fractions and false alerts per 100 bills", () => {
    const s = accuracyScorecard();
    expect(s.billPrecision).toBeGreaterThan(0.5); expect(s.billPrecision).toBeLessThanOrEqual(1);
    expect(s.falseAlertsPer100.steady).toBeGreaterThanOrEqual(0);
    expect(s.recall.length).toBeGreaterThan(0);
  });
});

describe("how much is behind the figure", () => {
  it("counts backtest firings and decisions, and nothing for a rule that was never measured", () => {
    expect(personalPrecision("arithmetic", [], {}).n).toBeGreaterThanOrEqual(20);
    expect(personalPrecision("dates", [], {}).n).toBe(0);
    expect(personalPrecision("dates", [f("a", "dates")], { a: "confirmed" }).n).toBe(1);
  });
});
