import { describe, expect, it } from "vitest";
import { D } from "../audit/money";
import { createSeedState } from "../data/seed";
import { auditAll } from "../data/selectors";
import { parseStoredState } from "../data/validate-state";
import { buildDisputeKit } from "../dispute-kit";
import type { AuditFinding, Invoice } from "../types";
import { cascadeFor } from "./cascade";
import { forecastSpend } from "./montecarlo";
import { traceFor } from "./trace";
import { trackCap } from "./out-of-pocket";
import { addMonths, detectCadence } from "./radar";
import { packSize, shrinkflationFindings } from "./shrinkflation";
import { triageQueue } from "./triage";
import { atTaxRate, deductibleMet, escalator } from "./whatif";
import { matchLines } from "./xray";
import { DEFAULT_CONFIG } from "../audit/types";

const inv = (id: string, date: string, desc: string, price: string, extra: Partial<Invoice> = {}): Invoice => ({
  id, vendorId: "v", vendorName: "Acme", number: id, date, dueDate: date, currency: "EUR",
  lineItems: [{ id: `${id}-l`, description: desc, quantity: "1", unitPrice: price, total: price, kind: "item", taxRate: "21" }],
  subtotal: price, discounts: "0", fees: "0", taxAmount: "0", taxRate: "21", total: price, paymentStatus: "unpaid", source: "upload", createdAt: 1, ...extra,
});
const finding: AuditFinding = { id: "b:duplicate_line:x", invoiceId: "b", ruleId: "duplicate_line", classification: "LIKELY_ERROR", severity: "high", title: "Dup", explanation: "Billed twice.", expected: "1", actual: "2", difference: "+100", evidence: [], confidence: "high", confidenceReason: "", uncertainty: "", recommendedAction: "", amountAtRisk: "121.00" };

describe("insights", () => {
  it("cascades a percentage fee and its tax", () => {
    const b = inv("b", "2026-01-01", "Work", "1000");
    b.lineItems.push({ id: "f", description: "Service fee 10%", quantity: "1", unitPrice: "100", total: "100", kind: "fee", taxRate: "21" });
    expect(cascadeFor(b, finding)).toMatchObject({ direct: "100.00", tax: "21.00", fee: "10.00", feeTax: "2.10", total: "133.10" });
    b.lineItems[1].total = "55"; // not 10% of the items: no knock-on claimed
    expect(cascadeFor(b, finding)!.fee).toBe("0.00");
  });
  it("catches same price for less data", () => {
    expect(packSize("Mobile data 20 GB")!.size.toString()).toBe("20");
    const old = inv("a", "2026-01-01", "Mobile data 20 GB", "49.99"), now = inv("b", "2026-02-01", "Mobile data 16 GB", "49.99");
    const found = shrinkflationFindings(now, { today: "2026-02-02", invoices: [old, now], contractRates: [], config: DEFAULT_CONFIG });
    expect(found).toHaveLength(1);
    expect(D(found[0].amountAtRisk).gt(0)).toBe(true);
  });
  it("detects cadence and clamps month ends", () => {
    expect(detectCadence(["2026-01-01", "2026-02-01", "2026-03-01"])).toBe("monthly");
    expect(detectCadence(["2026-01-01", "2026-02-01"])).toBeNull();
    expect(addMonths("2026-01-31", 1)).toBe("2026-02-28");
  });
  it("forecasts only with 3+ months, deterministically", () => {
    expect(forecastSpend([{ date: "2026-01-01", total: 1 }])).toBeNull();
    const bills = [100, 200, 300].map((total, i) => ({ date: `2026-0${i + 1}-01`, total }));
    const f = forecastSpend(bills)!;
    expect(f.p10).toBeLessThanOrEqual(f.p50);
    expect(f.p50).toBeLessThanOrEqual(f.p90);
    expect(forecastSpend(bills)).toEqual(f);
  });
  it("runs what-if maths", () => {
    expect(atTaxRate(inv("a", "2026-01-01", "X", "100", { total: "121" }), "9")).toEqual({ tax: "9.00", total: "109.00", change: "-12.00" });
    expect(deductibleMet("200", "10")).toEqual({ owed: "20.00", saved: "180.00" });
    expect(escalator("100", 12, "4", 3).extra).toBe("145.92");
  });
  it("flags spend beyond the out-of-pocket cap", () => {
    const r = trackCap([inv("a", "2026-01-05", "A", "300"), inv("b", "2026-02-05", "B", "300")], { currency: "EUR", cap: "400", yearStart: "2026-01-01", vendorIds: ["v"] });
    expect(r.rows.map((x) => x.overCap)).toEqual(["0.00", "200.00"]);
  });
  it("gives repeated lines separate boxes", () => {
    const line = inv("a", "2026-01-01", "Check-up", "26.64").lineItems[0];
    const box = (y: number) => ({ page: 1, x: 0, y, w: 1, h: 0.1 });
    const m = matchLines([{ text: "Check-up 1 26,64", box: box(0.1) }, { text: "Check-up 1 26,64", box: box(0.2) }], [line, { ...line, id: "z" }]);
    expect([m[line.id].y, m.z.y]).toEqual([0.1, 0.2]);
  });
  it("changes dispute wording by tone", () => {
    const b = inv("b", "2026-01-01", "Work", "100", { paymentStatus: "paid" });
    const kit = (tone: "friendly" | "firm" | "final", sepa = false) => buildDisputeKit(b, finding, undefined, "A", "refund", { tone, sepa }).message;
    expect(kit("friendly")).toContain("I hope you are well");
    expect(kit("firm")).toContain("within 14 days");
    expect(kit("final")).toContain("final notice");
    expect(kit("final")).not.toContain("SEPA");
    expect(kit("final", true)).toContain("8 weeks");
    for (const t of ["friendly", "firm", "final"] as const) expect(kit(t)).toContain("Billed");
  });
  it("keeps triage and plan through save and load, and mutes a rule for one vendor", () => {
    const s = createSeedState();
    const target = Object.values(auditAll(s)).flatMap((a) => a.findings)[0];
    const vendorId = s.invoices.find((i) => i.id === target.invoiceId)!.vendorId;
    s.triage = { [s.invoices[0].id]: { status: "approved" } };
    s.plan = { currency: "EUR", cap: "385", yearStart: "2026-01-01", vendorIds: [vendorId] };
    s.settings.exceptions = [{ id: "e1", vendorId, ruleId: target.ruleId, reason: "ok", createdAt: "2026-01-01" }];
    const back = parseStoredState(JSON.stringify(s))!;
    expect(back.state.triage).toEqual(s.triage);
    expect(back.state.plan).toEqual(s.plan);
    expect(auditAll(back.state)[target.invoiceId].findings.some((f) => f.ruleId === target.ruleId)).toBe(false);
    expect(triageQueue(back.state, "2026-12-01").some((i) => i.id === s.invoices[0].id)).toBe(false);
  });
});

describe("review regressions", () => {
  it("needs three billed months inside the 24-month window", () => {
    expect(forecastSpend(["2022-01-01", "2022-02-01", "2026-12-01"].map((date) => ({ date, total: 10 })))).toBeNull();
    expect(forecastSpend(["2026-10-01", "2026-11-01", "2026-12-01"].map((date) => ({ date, total: 10 })))).not.toBeNull();
  });
  it("reports the shrinkflation threshold in the trace", () => {
    const f = { id: "i:price_history:shrink-l", ruleId: "price_history", confidence: "medium" } as AuditFinding;
    expect(traceFor(f, DEFAULT_CONFIG).threshold_used).toContain("3%");
  });
});
