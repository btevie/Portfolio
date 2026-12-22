import { describe, expect, it } from "vitest";
import { unitDimensionFindings } from "../audit/unit-dimensions";
import { cashBuffer } from "../money/cash-buffer";
import { disputePlan, ASSUMED, solve } from "../../quant/frontier/optimalStopping";
import type { Invoice } from "../types";
import { attributeChange } from "./attribution";
import { fitTail } from "./bill-shock";
import { estimateRate, randomise } from "./private-benchmark";

const line = (description: string, quantity: string, unitPrice: string, total: string) => ({ id: description, description, quantity, unitPrice, total, kind: "item" as const });
const bill = (over: Partial<Invoice>): Invoice => ({ id: "a", vendorId: "v", vendorName: "V", number: "1", date: "2026-10-01", dueDate: "2026-10-15", currency: "EUR", lineItems: [], subtotal: "0", discounts: "0", fees: "0", taxAmount: "0", total: "0", paymentStatus: "unpaid", source: "upload", createdAt: 1, ...over });

describe("unit dimensions", () => {
  it("flags a monthly price multiplied by days, with the converted excess", () => {
    const [f] = unitDimensionFindings(bill({ lineItems: [line("Standing charge 31 days at 12.00 per month", "31", "12.00", "372.00")] }));
    expect(f.amountAtRisk).toBe("359.77");
  });
  it("leaves matching units and unrelated numbers alone", () => {
    expect(unitDimensionFindings(bill({ lineItems: [line("Standing charge 31 days at 0.40 per day", "31", "0.40", "12.40"), line("Monthly plan, 30 days notice", "2", "10.00", "20.00")] }))).toEqual([]);
  });
});

describe("attribution", () => {
  it("adds up to the change in the total to the cent", () => {
    const prev = bill({ lineItems: [line("Energy", "100", "0.30", "30.00"), line("Old fee", "1", "2.00", "2.00")], taxAmount: "2.88", taxRate: "9", total: "34.88" });
    const cur = bill({ id: "b", lineItems: [line("Energy", "137", "0.33", "45.21"), line("New fee", "1", "5.00", "5.00")], taxAmount: "10.54", taxRate: "21", total: "60.75" });
    const a = attributeChange(prev, cur)!;
    expect(a.parts.reduce((s, p) => s + Math.round(Number(p.amount) * 100), 0)).toBe(Math.round(Number(a.delta) * 100));
    expect(Math.abs(Number(a.parts.at(-1)!.amount))).toBeLessThanOrEqual(0.05);
  });
});

describe("bill shock tail", () => {
  it("needs enough exceedances, then recovers an exponential tail", () => {
    expect(fitTail([1, 1.1, 1.2]).fit).toBeNull();
    const exp = Array.from({ length: 400 }, (_, i) => -Math.log(1 - (i + 0.5) / 400));
    const fit = fitTail(exp).fit!;
    expect(Math.abs(fit.shape)).toBeLessThan(0.15);
    expect(fit.above(3)).toBeCloseTo(Math.exp(-3), 2);
  });
});

describe("cash buffer", () => {
  it("takes the worst window and applies Baumol-Tobin", () => {
    const due = (id: string, dueDate: string, total: string) => bill({ id, dueDate, total });
    const b = cashBuffer([due("1", "2026-01-01", "100"), due("2", "2026-01-02", "200"), due("3", "2026-06-01", "250")], "EUR", "2026-12-31", { delayDays: 3, fee: "1", ratePct: "2" })!;
    expect(b.buffer).toBe("300.00");
    expect(b.topUp).toBe("234.52");
  });
});

describe("dispute plan", () => {
  it("writes off a claim worth less than your time, and never dates past the deadline", () => {
    const m = { ...ASSUMED, claim: 100, offer: 0, weeks: 8, daysSent: 0 }, s = solve(m);
    expect(disputePlan(s, m, "2026-12-01", null, 1000).verdict).toBe("write off");
    const p = disputePlan(s, m, "2026-12-01", "2026-12-10");
    if (p.on) expect(p.on <= "2026-12-10").toBe(true);
  });
});

describe("private benchmark", () => {
  it("recovers the true rate from noisy reports and refuses small cohorts", () => {
    let x = 7;
    const rnd = () => ((x = (x * 48271) % 2147483647) / 2147483647);
    const reports = Array.from({ length: 20000 }, (_, i) => randomise(i % 7 === 0, 1, rnd));
    expect(estimateRate(reports, 1)!.rate).toBeCloseTo(1 / 7, 1);
    expect(estimateRate(reports.slice(0, 50), 1)).toBeNull();
  });
});
