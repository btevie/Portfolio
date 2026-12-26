import { describe, expect, it } from "vitest";
import type { AuditFinding } from "../types";
import { measuredPrecision, rankByExpectedValue } from "./ev-rank";

const f = (id: string, ruleId: AuditFinding["ruleId"], amountAtRisk: string): AuditFinding => ({ id, invoiceId: "i", ruleId, classification: "ANOMALY" as never, severity: "medium", title: "t", explanation: "", expected: "", actual: "", difference: "", evidence: [], confidence: "medium", confidenceReason: "", uncertainty: "", recommendedAction: "", amountAtRisk });
describe("expected-value ranking", () => {
  const table = { arithmetic: { fired: 100, right: 100 }, price_history: { fired: 100, right: 40 } };
  it("trusts a rule only as far as the data allows", () => {
    expect(measuredPrecision("arithmetic", table)).toBeGreaterThan(0.95);
    expect(measuredPrecision("price_history", table)).toBeLessThan(0.45);
    expect(measuredPrecision("tax", table)).toBe(0.5); // never measured: not trusted either way
    expect(measuredPrecision("arithmetic", { arithmetic: { fired: 3, right: 3 } })).toBe(0.5); // three sightings prove nothing
  });
  it("puts a small sure thing above a bigger doubtful one, net of the time each takes", () => {
    const r = rankByExpectedValue([f("a", "price_history", "400.00"), f("b", "arithmetic", "40.00")], undefined, table);
    expect(r[0].finding.id).toBe("b");
  });
  it("ranks an unsupported signal below the same one with support", () => {
    const weak = new Map([["a", { nature: "statistical", verdict: "weak", n: 6, summary: "", maths: [] } as const]]);
    const hi = rankByExpectedValue([f("a", "price_history", "100.00")], undefined, table)[0], lo = rankByExpectedValue([f("a", "price_history", "100.00")], weak as never, table)[0];
    expect(Number(lo.expected)).toBeLessThan(Number(hi.expected));
  });
  it("leaves out informational and zero-money findings", () => {
    expect(rankByExpectedValue([f("z", "dates", "0.00"), { ...f("i", "arithmetic", "10.00"), informational: true }], undefined, table)).toEqual([]);
  });
});
