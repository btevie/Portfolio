import { describe, expect, it } from "vitest";
import { auditInvoice } from "../audit/engine";
import { makeCase } from "./backtest/generate";
import { MIN_HISTORY, billVersusHistory, describeEvidence, natureOf, splitByNature } from "./evidence";

const audit = (kind: Parameters<typeof makeCase>[1], seed = 1) => { const c = makeCase(seed, kind), findings = auditInvoice(c.inv, c.context).findings.filter((f) => !f.informational); return { c, findings, ev: describeEvidence(c.inv, c.context, findings) }; };

describe("evidence", () => {
  it("labels a rule against the bill as a fact and a history comparison as a statistical signal", () => {
    expect(natureOf({ ruleId: "arithmetic", id: "i:arithmetic:line-1" })).toBe("deterministic");
    expect(natureOf({ ruleId: "contract_rate", id: "i:contract_rate:x" })).toBe("deterministic");
    expect(natureOf({ ruleId: "price_history", id: "i:price_history:increase" })).toBe("statistical");
    expect(natureOf({ ruleId: "price_history", id: "i:price_history:cusum-regime-shift" })).toBe("statistical");
  });
  it("calls an arithmetic error proven, with the working", () => {
    const { findings, ev } = audit("arithmetic");
    const f = findings.find((x) => x.ruleId === "arithmetic")!;
    expect(ev.get(f.id)).toMatchObject({ nature: "deterministic", verdict: "proven" });
    expect(ev.get(f.id)!.maths.join(" ")).toMatch(/Expected/);
  });
  it("supports a real price hike with an effect size, an interval and a q-value", () => {
    const { findings, ev } = audit("price_hike", 3);
    const f = findings.find((x) => x.ruleId === "price_history")!, e = ev.get(f.id)!;
    expect(e.verdict).toBe("supported");
    expect(e.effectPct!).toBeGreaterThan(3);
    expect(e.ci!.lo).toBeLessThan(e.effectPct!); expect(e.ci!.hi).toBeGreaterThan(e.effectPct!);
    expect(e.q!).toBeLessThanOrEqual(0.05);
    expect(e.maths.some((m) => m.startsWith("z ="))).toBe(true);
  });
  it("does not call ordinary wobble supported, even when a detector fired", () => {
    let weak = 0, surfaced = 0;
    for (let s = 1; s <= 40; s++) { const { findings, ev } = audit("clean_volatile", s); for (const f of findings) { const v = ev.get(f.id)?.verdict; if (v === "weak") weak++; if (v === "supported" || v === "proven") surfaced++; } }
    expect(weak).toBeGreaterThan(0);
    expect(surfaced).toBe(0);
  });
  it("says so when there is too little history, instead of inventing a number", () => {
    const c = makeCase(2, "price_hike"), short = { ...c.context, invoices: c.context.invoices.slice(0, MIN_HISTORY - 1) };
    expect(billVersusHistory(c.inv, short)!.n).toBeLessThan(MIN_HISTORY);
    const f = auditInvoice(c.inv, c.context).findings.find((x) => x.ruleId === "price_history")!;
    const e = describeEvidence(c.inv, short, [f]).get(f.id)!;
    expect(e.verdict).toBe("insufficient_data");
    expect(e.effectPct).toBeUndefined(); expect(e.ci).toBeUndefined();
    expect(e.summary).toMatch(/at least 4/i);
  });
  it("keeps the money that rests on a fact apart from the money that rests on a signal", () => {
    const { findings, ev } = audit("arithmetic");
    const split = splitByNature(findings, ev);
    expect(Number(split.proven)).toBeGreaterThan(0);
    expect(Number(split.proven) + Number(split.statistical)).toBeCloseTo(findings.reduce((a, f) => a + Number(f.amountAtRisk), 0), 2);
  });
});
