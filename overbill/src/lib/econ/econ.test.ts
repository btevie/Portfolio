import { describe, expect, it } from "vitest";
import type { Invoice } from "../types";
import { elasticity } from "./elasticity";
import { gasCompare } from "./gas-benchmark";
import { predict } from "./hedonic";
import { contribution, pool } from "./index-report";
import { disguisedSame } from "./line-match";
import { knapsack, nextPayday, schedulePayments } from "./schedule";
import { kaplanMeier, medianMonths } from "./survival";
import { trustFrom } from "./trust";

const line = (id: string, description: string, quantity: string, total: string, kind: "item" | "fee" = "item") => ({ id, description, quantity, unitPrice: (Number(total) / Number(quantity)).toFixed(2), total, kind });
const inv = (id: string, date: string, lineItems: Invoice["lineItems"], extra: Partial<Invoice> = {}) => ({ id, vendorId: "v", vendorName: "Gas Co", number: id, date, dueDate: date, currency: "EUR", lineItems, discounts: "0", total: "0", source: "upload", isCredit: false, ...extra }) as Invoice;

describe("reworded lines", () => {
  it("matches reordered wording but not another month, seat or service", () => {
    expect(disguisedSame("Consult algemeen", "Algemeen consult 1e lijn", ["Röntgenfoto", "Gebitsreiniging"])).toBe(true);
    expect(disguisedSame("Algemeen consult", "Consult algemeen")).toBe(true);
    expect(disguisedSame("Hosting March", "Hosting April")).toBe(false);
    expect(disguisedSame("Server A support", "Server B support")).toBe(false);
    expect(disguisedSame("Periodiek mondonderzoek", "Gebitsreiniging")).toBe(false);
    expect(disguisedSame("Hosting", "Hosting")).toBe(false);
  });
});

describe("vendor trust", () => {
  it("starts at 5% and needs several bills before watching", () => {
    expect(trustFrom(0, 0).pError).toBeCloseTo(0.05);
    expect(trustFrom(2, 2).watch).toBe(false);
    expect(trustFrom(4, 3).watch).toBe(true);
    expect(trustFrom(20, 0).watch).toBe(false);
  });
});

describe("hedonic regression", () => {
  const train = Array.from({ length: 10 }, (_, i) => ({ quantity: i + 1, tier: 0, price: 10 + 5 * (i + 1) + (i % 2 ? 0.2 : -0.2) }));
  it("recovers the unit price and brackets a normal bill", () => {
    const fit = predict(train, { quantity: 6, tier: 0 })!;
    expect(fit.perUnit).toBeCloseTo(5, 0);
    expect(fit.lo).toBeLessThan(40);
    expect(fit.hi).toBeGreaterThan(40);
    expect(fit.hi).toBeLessThan(42);
  });
  it("says nothing with little data or an unseen tier", () => {
    expect(predict(train.slice(0, 5), { quantity: 6, tier: 0 })).toBeNull();
    expect(predict(train, { quantity: 6, tier: 3 })).toBeNull();
  });
});

describe("survival", () => {
  it("counts censored spells as at risk but not as rises", () => {
    const spells = [{ months: 4, rose: true }, { months: 12, rose: true }, { months: 12, rose: true }, { months: 8, rose: false }];
    expect(kaplanMeier(spells)).toEqual([{ month: 4, survival: 0.75 }, { month: 12, survival: 0 }]);
    expect(medianMonths(spells)).toBe(12);
    expect(medianMonths([{ months: 3, rose: false }])).toBeNull();
  });
});

describe("payment schedule", () => {
  it("clamps paydays to the month", () => {
    expect(nextPayday("2027-01-31", 31)).toBe("2027-02-28");
    expect(nextPayday("2027-01-01", 25)).toBe("2027-01-25");
  });
  it("never overspends", () => expect([...knapsack([600, 500, 500], [6, 5, 5], 1000)].sort()).toEqual([1, 2]));
  it("pays on the due date when covered", () => {
    const p = schedulePayments([{ id: "a", label: "a", amount: "100.00", dueDate: "2027-01-10" }], { today: "2027-01-01", balance: "100", payday: 25, income: "0" });
    expect(p).toMatchObject({ shortfall: false, lateCost: "0.00", lowest: "0.00" });
    expect(p.rows[0]).toMatchObject({ payOn: "2027-01-10", late: false });
  });
  it("defers the bill that does not fit to payday and costs it", () => {
    const p = schedulePayments([{ id: "small", label: "s", amount: "50.00", dueDate: "2027-01-05" }, { id: "big", label: "b", amount: "900.00", dueDate: "2027-01-10" }], { today: "2027-01-01", balance: "900", payday: 25, income: "1000" });
    expect(p.rows.find((r) => r.id === "small")).toMatchObject({ late: true, payOn: "2027-01-25", lateCost: "40.00" });
    expect(p.shortfall).toBe(true);
  });
});

describe("elasticity", () => {
  it("splits usage, price and fixed changes", () => {
    const before = inv("1", "2026-01-01", [line("a", "Gas supply", "100", "100.00"), line("b", "Vastrecht", "1", "20.00")]);
    const now = inv("2", "2026-02-01", [line("a", "Gas supply", "120", "144.00"), line("b", "Vastrecht", "1", "25.00")]);
    const e = elasticity(now, before)!;
    expect(e.usage).toBeCloseTo(144 / 169);
    expect(e.change).toEqual({ usage: "20.00", price: "24.00", fixed: "5.00", other: "0.00" });
  });
});

describe("gas benchmark", () => {
  it("compares unit price change with the EU averages", () => {
    const g = gasCompare([inv("1", "2024-03-01", [line("a", "Gas levering", "100", "100.00")]), inv("2", "2025-03-01", [line("a", "Gas levering", "100", "120.00")])], "Gas Co")!;
    expect(g).toMatchObject({ from: 2024, to: 2025, vendorPct: 20, wholesalePct: 5.9, householdPct: 4.8 });
    expect(gasCompare([], "Gas Co")).toBeNull();
  });
});

describe("error counts export", () => {
  it("holds counts only and drops small groups and medical bills", () => {
    const bills = Array.from({ length: 5 }, (_, i) => inv(`secret${i}`, "2026-02-01", []));
    const state = { invoices: [...bills, inv("m", "2026-02-01", [], { medical: true }), inv("lonely", "2025-02-01", [])], vendors: [], decisions: {} } as never;
    const c = contribution(state, {});
    expect(c.cells).toEqual([{ quarter: "2026-Q1", sector: "Other", bills: 5, flagged: 0, byCheck: {} }]);
    expect(JSON.stringify(c)).not.toMatch(/secret|Gas Co/);
    expect(pool([c])).toEqual([]);
    expect(pool(Array(10).fill(c))[0]).toMatchObject({ people: 10, bills: 50 });
  });
});
