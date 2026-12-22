import { describe, expect, it } from "vitest";
import { eigenRisicoMonths } from "../eigen-risico";
import { deductibleOdds } from "../insights/montecarlo";
import { cashBills, readCash, splitCash } from "../payments/split-cash";
import { concedeRate, timeCost } from "../quant/ev-rank";
import { chiSquareP } from "../quant/stats-core";
import { cusumChangePointFindings } from "./cusum";
import { ctx, invoice, line, monthly, vendor } from "./eval/fixtures";
import { compareToHistory } from "./history";
import { quantOutlierFindings } from "./quant-outlier";

describe("chi-square p-value", () => {
  it("matches table values for 8 and 9 degrees of freedom", () => {
    expect(chiSquareP(15.507, 8)).toBeCloseTo(0.05, 3);
    expect(chiSquareP(16.919, 9)).toBeCloseTo(0.05, 3);
    expect(chiSquareP(0, 8)).toBe(1);
    expect(chiSquareP(200, 9)).toBeLessThan(1e-6);
  });
});

describe("relative size factor", () => {
  const flat = monthly(["40", "40", "40", "40"]);
  const ids = (total: string) => { const next = monthly([total], { startMonth: 5 })[0]; return quantOutlierFindings(next, ctx([...flat, next])).map((f) => f.id); };
  it("catches an extra zero even when the history never varies", () => expect(ids("400").some((i) => i.includes("quant-rsf"))).toBe(true));
  it("stays quiet on a doubled bill", () => expect(ids("80").some((i) => i.includes("quant-rsf"))).toBe(false));
});

describe("unit price outlier", () => {
  const bill = (month: number, qty: string, price: string) => invoice({ number: `E-${month}`, date: `2026-${String(month).padStart(2, "0")}-01`, lines: [line("Electricity kWh", qty, price)] });
  const hist = [1, 2, 3, 4, 5].map((m) => bill(m, String(100 * m), "0.30"));
  const found = (next: ReturnType<typeof bill>) => quantOutlierFindings(next, ctx([...hist, next])).filter((f) => f.id.includes("quant-unit-mad"));
  it("flags a higher unit price, whatever the usage", () => expect(found(bill(6, "900", "0.36"))[0]?.amountAtRisk).toBeTruthy());
  it("ignores higher usage at the same price", () => expect(found(bill(6, "2000", "0.30"))).toEqual([]));
});

describe("creeping price", () => {
  it("catches €1.50 every two months", () => {
    const hist = monthly(["40", "40", "40", "41.5", "41.5", "43", "43"]);
    const next = monthly(["44.5"], { startMonth: 8 })[0];
    expect(cusumChangePointFindings(next, ctx([...hist, next]))).toHaveLength(0); // drift of 4.50 is under the 5.00 minimum
    const later = monthly(["46"], { startMonth: 9 })[0];
    expect(cusumChangePointFindings(later, ctx([...hist, next, later]))).toHaveLength(1);
  });
});

describe("seasonal usage baseline", () => {
  const year = ["200", "180", "150", "120", "100", "90", "90", "90", "110", "140", "170", "200"];
  const hist = [...monthly(year, { year: 2024 }), ...monthly(year, { year: 2025 })];
  const variable = { ...vendor, billing: "variable" as const };
  it("expects a winter bill to be high", () => {
    const next = monthly(["200"], { year: 2026 })[0];
    const c = compareToHistory(next, ctx([...hist, next], variable));
    expect(c.baselineLabel).toContain("season");
    expect(Number(c.baseline)).toBeCloseTo(200, 0);
  });
});

describe("deductible odds", () => {
  it("rises month by month and reaches certainty when every month covers it", () => {
    expect(deductibleOdds([100, 100, 100, 100, 100, 100], 200, 9)!.byMonth).toEqual([{ month: 10, p: 0 }, { month: 11, p: 1 }, { month: 12, p: 1 }]);
    const p = deductibleOdds([0, 0, 90, 0, 150, 0], 300, 3)!.byMonth.map((x) => x.p);
    expect([...p].sort((a, b) => a - b)).toEqual(p);
  });
  it("says nothing on thin history", () => {
    expect(deductibleOdds([100, 100, 100], 200, 6)).toBeNull();
    expect(deductibleOdds([0, 0, 0, 0, 0, 90], 200, 6)).toBeNull();
    expect(eigenRisicoMonths([], "2026-12-22")).toEqual([]);
  });
});

describe("ranking", () => {
  it("moves toward the person's own results and charges for time", () => {
    expect(concedeRate("unexpected_fee")).toBe(0.45);
    expect(concedeRate("unexpected_fee", { cases: 4, yield: 0 })).toBeCloseTo(0.225);
    expect(timeCost(30, "EUR")).toBe(10);
    expect(timeCost(30, "JPY")).toBe(0);
  });
});

describe("split cash", () => {
  const b = (id: string, amount: string, dueDate: string, disputed = "0") => ({ id, label: id, amount, disputed, dueDate });
  it("pays small bills in full so only one can attract collection costs", () => {
    const r = splitCash([b("big", "900", "2026-12-01"), b("a", "100", "2026-12-10"), b("c", "100", "2026-12-12")], "200", "2026-12-22");
    expect(r.shares.map((s) => [s.id, s.pay])).toEqual([["big", "0.00"], ["a", "100.00"], ["c", "100.00"]]);
    expect(r.costRisk).toBe("135.00");
  });
  it("holds the disputed part and pays the rest", () => {
    const r = splitCash([b("x", "100", "2026-12-01", "30")], "500", "2026-12-22");
    expect(r.shares[0]).toMatchObject({ pay: "70.00", held: "30.00", unpaid: "0.00" });
    expect(r).toMatchObject({ short: "0.00", left: "430.00", interest30: "0.10", ratePct: 4 });
  });
  it("never pays more than the cash", () => {
    const r = splitCash([b("x", "100", "2026-12-01"), b("y", "80", "2026-12-02")], "50", "2026-12-22");
    expect(r.shares.reduce((t, s) => t + Number(s.pay), 0)).toBe(50);
  });
});

describe("what may compete for cash", () => {
  const row = (over: object) => ({ id: "a", label: "a", amount: "100.00", exposure: "0.00", claimed: "0.00", blocked: false, copy: false, dueDate: "2026-12-30", currency: "EUR", ...over });
  it("never offers cash to a bill that must not be paid yet, or to a copy", () => {
    expect(splitCash(cashBills([row({ blocked: true })], "2026-12-22"), "500", "2026-12-22").shares[0]).toMatchObject({ pay: "0.00", held: "100.00" });
    expect(cashBills([row({ copy: true }), row({ currency: "USD" }), row({ dueDate: "2027-03-01" })], "2026-12-22")).toEqual([]);
  });
  it("reads a Dutch thousand as a thousand", () => {
    expect(["1.000", "1.250,50", "1,250.50", "12,5", "€ 80"].map(readCash)).toEqual(["1000", "1250.50", "1250.50", "12.5", "80"]);
    expect([readCash("abc"), readCash("-5"), readCash("")]).toEqual([null, null, null]);
  });
});

describe("tiered and seasonal edge cases", () => {
  it("does not call the higher tier an outlier", () => {
    const bill = (m: number) => invoice({ number: `T-${m}`, date: `2026-0${m}-01`, lines: [line("Water m3", "10", "1.00"), line("Water m3", "5", "2.00")] });
    const hist = [1, 2, 3, 4, 5].map(bill), next = bill(6);
    expect(quantOutlierFindings(next, ctx([...hist, next])).filter((f) => f.id.includes("unit-mad"))).toEqual([]);
  });
  it("still ignores one wild past bill when adjusting for the season", () => {
    const year = ["200", "180", "150", "120", "100", "90", "90", "90", "110", "140", "170", "200"];
    const hist = [...monthly(year, { year: 2024 }), ...monthly([...year.slice(0, 10), "3000", "200"], { year: 2025 })];
    const next = monthly(["200"], { year: 2026 })[0];
    const c = compareToHistory(next, ctx([...hist, next], { ...vendor, billing: "variable" }));
    expect(Number(c.baseline)).toBeLessThan(260);
  });
});
