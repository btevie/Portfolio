import { describe, expect, it } from "vitest";
import type { Invoice } from "@/lib/types";
import { roundRatio, scaled } from "./cents";
import { portfolioShock } from "./comovement";
import { cusum } from "./cusum";
import { flatSpells, riseHazard } from "./hazard";
import { auditLevels, billProof, categoryShock, verdicts } from "./index";
import { kalman } from "./kalman";
import { proveTotal, tierLines } from "./rounding";
import { segment } from "./segmentation";
import { splitChange, type SplitBill, type SplitLine } from "./shapley";
import { shockTail } from "./tail";

const flat = (n: number, v = 10_000) => Array<number>(n).fill(v);
const creep = [...flat(6), 10_100, 10_200, 10_300, 10_400, 10_500, 10_600];
const month = (k: number) => `${2024 + Math.floor(k / 12)}-${String((k % 12) + 1).padStart(2, "0")}-05`;
const bill = (k: number, total: string, over: Partial<Invoice> = {}): Invoice => ({
  id: `b${k}`, vendorId: "v", vendorName: "Acme", number: `N${k}`, date: month(k), dueDate: month(k), currency: "EUR",
  lineItems: [{ id: `l${k}`, description: "Plan", quantity: "1", unitPrice: total, total, kind: "item" }],
  subtotal: total, discounts: "0", fees: "0", taxAmount: "0", total, paymentStatus: "unpaid", source: "upload", createdAt: k, ...over,
} as Invoice);

describe("whole-cent helpers", () => {
  it("parses decimals exactly and rejects anything else", () => {
    expect(scaled("0.1", 6)).toBe(BigInt(100_000));
    expect(scaled("-12.3456785", 6)).toBe(BigInt(-12_345_679));
    for (const bad of ["", ".", "1,5", "1e3", "abc"]) expect(scaled(bad, 6)).toBeNull();
  });
  it("rounds halves and negatives by rule", () => {
    const r = (n: number, m: "half-up" | "half-even" | "floor" | "ceil") => Number(roundRatio(BigInt(n), BigInt(2), m));
    expect([r(5, "half-up"), r(5, "half-even"), r(5, "floor"), r(5, "ceil")]).toEqual([3, 2, 2, 3]);
    expect([r(-5, "half-up"), r(-5, "half-even"), r(-5, "floor"), r(-5, "ceil")]).toEqual([-3, -2, -3, -2]);
  });
  it("refuses fractional cents", () => { expect(() => kalman([1.5, 2])).toThrow(RangeError); });
});

describe("level 9: state space and change points", () => {
  it("has no innovation on a zero-variance series", () => {
    for (const s of kalman(flat(8))) { expect(s.innovation).toBe(0); expect(s.lo).toBeLessThan(10_000); expect(s.hi).toBeGreaterThan(10_000); }
    expect(cusum(flat(8))!.alarm).toBeNull();
    expect(segment(flat(8))).toEqual([{ start: 0, end: 7, levelCents: 10_000 }]);
    expect(segment(flat(4, 0))).toHaveLength(1);
  });
  it("needs enough bills", () => {
    expect(kalman([1])).toEqual([]);
    expect(cusum(flat(5))).toBeNull();
    expect(segment([])).toEqual([]);
  });
  it("learns a steady trend", () => {
    const s = kalman(Array.from({ length: 20 }, (_, i) => 10_000 + i * 100)).at(-1)!;
    expect(Math.abs(s.drift - 100)).toBeLessThan(15);
    expect(Math.abs(s.innovation)).toBeLessThan(60);
  });
  it("flags a jump outside the band", () => {
    const s = kalman([...flat(8), 15_000]).at(-1)!;
    expect(s.observed).toBeGreaterThan(s.hi);
    expect(s.innovation).toBe(5_000);
  });
  it("catches a 1% a month creep and dates its start", () => {
    const a = cusum(creep)!.alarm!;
    expect(a).toMatchObject({ direction: "up", start: 6, excessCents: 2_100 });
    expect(a.at).toBeGreaterThan(6);
  });
  it("does not call one spike a creep or a regime", () => {
    for (const v of [[...flat(8), 30_000], [...flat(5), 30_000, ...flat(5)], [30_000, ...flat(8)]]) {
      expect(cusum(v)!.alarm).toBeNull();
      expect(segment(v)).toHaveLength(1);
    }
  });
  it("forgets a creep that went back", () => { expect(cusum([...creep, ...flat(20, 9_900)])!.alarm?.direction).not.toBe("up"); });
  it("finds the exact bill where the price stepped", () => {
    expect(segment([...flat(6), ...flat(5, 12_000)])).toEqual([{ start: 0, end: 5, levelCents: 10_000 }, { start: 6, end: 10, levelCents: 12_000 }]);
    expect(segment([...flat(6), 12_000, 12_000]).map((s) => s.start)).toEqual([0, 6]);
  });
});

describe("level 10: tail and co-movement", () => {
  it("stays silent with too few unusual bills", () => {
    expect(shockTail(flat(60))).toBeNull();
    expect(shockTail([])).toBeNull();
  });
  it("puts expected shortfall at or above value at risk", () => {
    const t = shockTail(Array.from({ length: 200 }, (_, i) => 10_000 + Math.round(-1500 * Math.log(1 - (i + 0.5) / 200))))!;
    expect(t.varBp).toBeGreaterThan(t.thresholdBp);
    expect(t.esBp!).toBeGreaterThanOrEqual(t.varBp);
    expect(t.above(t.varBp)).toBeCloseTo(0.05, 2);
  });
  const season = Array.from({ length: 24 }, (_, i) => (i % 12 < 2 ? 30_000 : 10_000));
  const other = Array.from({ length: 24 }, (_, i) => (i % 12 >= 6 && i % 12 < 8 ? 30_000 : 10_000));
  it("equals the everything-at-once figure when categories spike together", () => {
    const s = portfolioShock([{ name: "a", months: season }, { name: "b", months: season }])!;
    expect(s.adjustedCents).toBe(s.comonotoneCents);
    expect(s.adjustedCents).toBeGreaterThan(s.independentCents);
  });
  it("equals the independent figure when they never do", () => {
    const s = portfolioShock([{ name: "a", months: season }, { name: "b", months: other }])!;
    expect(s.adjustedCents).toBe(s.independentCents);
  });
  it("needs a year of matching months", () => {
    expect(portfolioShock([{ name: "a", months: flat(11) }])).toBeNull();
    expect(portfolioShock([{ name: "a", months: flat(12) }, { name: "b", months: flat(13) }])).toBeNull();
    const vendors = [{ id: "v", category: "Utilities" }, { id: "w", category: "Telecom" }] as never;
    const bills = Array.from({ length: 14 }, (_, k) => [bill(k, "10.00"), bill(k, "20.00", { id: `w${k}`, vendorId: "w" })]).flat();
    expect(categoryShock(bills, vendors, "EUR", "2025-06-01")).toMatchObject({ meanCents: expect.any(Number), pairs: [{ a: "Telecom", b: "Utilities" }] });
  });
});

describe("level 11: exact split of a change", () => {
  const line = (key: string, quantity: string, unitPrice: string, totalCents: number, surcharge = false): SplitLine => ({ key, quantity, unitPrice, totalCents, surcharge });
  const adds = (a: SplitBill, b: SplitBill) => {
    const s = splitChange(a, b);
    expect(s.rateCents + s.usageCents + s.newLinesCents + s.taxSurchargeCents + s.otherCents).toBe(b.totalCents - a.totalCents);
    return s;
  };
  it("separates price, usage, new lines, tax and surcharges", () => {
    const a = { totalCents: 1_331, addedCents: 231, lines: [line("kwh", "10", "1.00", 1_000), line("fee", "1", "1.00", 100, true)] };
    const b = { totalCents: 2_783, addedCents: 483, lines: [line("kwh", "15", "1.20", 1_800), line("fee", "1", "2.00", 200, true), line("new", "1", "3.00", 300)] };
    expect(adds(a, b)).toEqual({ deltaCents: 1_452, rateCents: 250, usageCents: 550, newLinesCents: 300, taxSurchargeCents: 352, otherCents: 0 });
  });
  it("keeps what the figures do not explain apart", () => {
    const a = { totalCents: 1_000, addedCents: 0, lines: [line("x", "1", "10.00", 1_000)] };
    expect(adds(a, { totalCents: 1_100, addedCents: 0, lines: [line("x", "1", "10.00", 1_100)] })).toMatchObject({ rateCents: 0, usageCents: 0, otherCents: 100 });
    expect(adds(a, { totalCents: 900, addedCents: 0, lines: [] })).toMatchObject({ newLinesCents: -1_000, otherCents: 900 });
  });
  it("is additive to the cent on many awkward bills", () => {
    let seed = 7;
    const rnd = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    const make = (): SplitBill => ({ totalCents: rnd(1_000_000), addedCents: rnd(5_000), lines: Array.from({ length: rnd(6) }, () => line(`k${rnd(4)}`, `${rnd(500)}.${rnd(999)}`, `${rnd(9)}.${rnd(99999)}`, rnd(100_000), rnd(5) === 0)) });
    for (let i = 0; i < 500; i++) adds(make(), make());
  });
  it("is zero between identical bills", () => {
    const a = { totalCents: 333, addedCents: 0, lines: [line("x", "0.333", "9.999", 333)] };
    expect(Object.values(splitChange(a, a)).every((v) => v === 0)).toBe(true);
  });
});

describe("level 12: rounding proofs", () => {
  const thirds = [1, 2, 3].map(() => ({ quantity: "1", unitPrice: "0.335" }));
  it("names the rules that give a total", () => {
    const p = proveTotal({ totalCents: 102, lines: thirds })!;
    expect(p).toMatchObject({ verdict: "reproduced", minCents: 99, maxCents: 102, gapCents: 0 });
    expect(p.rules).toContain("half-up, each line and its tax rounded");
    expect(proveTotal({ totalCents: 99, lines: thirds })!.rules).toContain("floor, each line and its tax rounded");
    expect(proveTotal({ totalCents: 100, lines: thirds })!.rules).toContain("half-even, net and tax each rounded once");
  });
  it("tells a mix of rules from the impossible, at the boundary", () => {
    const two = [{ quantity: "1", unitPrice: "0.301" }, { quantity: "1", unitPrice: "0.301" }, { quantity: "1", unitPrice: "0.301" }];
    expect(proveTotal({ totalCents: 92, lines: two })!.verdict).toBe("within-bounds");
    expect(proveTotal({ totalCents: 94, lines: two })).toMatchObject({ verdict: "impossible", gapCents: 1 });
    expect(proveTotal({ totalCents: 89, lines: two })).toMatchObject({ verdict: "impossible", gapCents: 1 });
  });
  it("has a single point for exact figures", () => {
    const lines = [{ quantity: "2", unitPrice: "50.00", taxRate: "21" }];
    expect(proveTotal({ totalCents: 12_100, lines })).toMatchObject({ verdict: "reproduced", minCents: 12_100, maxCents: 12_100 });
    expect(proveTotal({ totalCents: 12_101, lines })!.verdict).toBe("impossible");
  });
  it("handles pro-rated and tiered charges", () => {
    expect(proveTotal({ totalCents: 1_161, lines: [{ quantity: "1", unitPrice: "30.00", prorate: { num: 12, den: 31 } }] })).toMatchObject({ verdict: "reproduced", minCents: 1_161, maxCents: 1_162 });
    const tiers = tierLines("150", [{ upTo: "100", unitPrice: "0.10" }, { unitPrice: "0.08" }]);
    expect(tiers).toHaveLength(2);
    expect(proveTotal({ totalCents: 1_400, lines: tiers })!.verdict).toBe("reproduced");
    expect(tierLines("150", [{ upTo: "100", unitPrice: "0.10" }])).toEqual([]);
  });
  it("gives no proof from unreadable input", () => {
    expect(proveTotal({ totalCents: 1, lines: [] })).toBeNull();
    expect(proveTotal({ totalCents: 1, lines: [{ quantity: "a", unitPrice: "1" }] })).toBeNull();
    expect(proveTotal({ totalCents: 1, lines: [{ quantity: "1", unitPrice: "1", prorate: { num: 1, den: 0 } }] })).toBeNull();
  });
  it("allows a discount before or after tax", () => {
    const base = { discounts: "10.00", taxRate: "21", lineItems: [{ id: "l", description: "Plan", quantity: "1", unitPrice: "100.00", total: "100.00", kind: "item" as const }] };
    for (const [total, tax] of [["108.90", "18.90"], ["111.00", "21.00"]]) expect(billProof(bill(1, total, { ...base, taxAmount: tax }))!.verdict).toBe("reproduced");
  });
});

describe("level 12: price-rise hazard", () => {
  it("needs three rises", () => { expect(riseHazard([{ months: 12, rose: true }, { months: 30, rose: false }], 12)).toBeNull(); });
  it("conditions on how long the price has lasted", () => {
    const spells = [12, 12, 12, 24, 24, 24].map((months) => ({ months, rose: true }));
    expect(riseHazard(spells, 10)).toMatchObject({ method: "Kaplan–Meier", probability: 0.5 });
    expect(riseHazard(spells, 2)!.probability).toBe(0);
    expect(riseHazard(spells, 40)).toMatchObject({ method: "constant rate" });
  });
  it("reads flat stretches from bills", () => {
    const r = flatSpells([...flat(6), 11_000, 11_000, 11_000].map((cents, k) => ({ date: month(k), cents })));
    expect(r).toEqual({ spells: [{ months: 6, rose: true }, { months: 2, rose: false }], flatMonths: 2 });
    expect(flatSpells([])).toEqual({ spells: [], flatMonths: 0 });
  });
});

describe("plain verdicts from saved bills", () => {
  const money = (c: number) => `€${(c / 100).toFixed(2)}`;
  const read = (totals: number[], extra: Invoice[] = []) => { const b = totals.map((c, k) => bill(k, (c / 100).toFixed(2))); return auditLevels(b.at(-1)!, [...b, ...extra]); };
  it("says nothing about a flat history", () => { expect(verdicts(read(flat(5)), money, String)).toEqual([]); });
  it("treats a season that comes round again as normal", () => {
    for (let n = 14; n <= 26; n++) {
      const ids = verdicts(read(Array.from({ length: n }, (_, k) => Math.round((20_000 * (1 + 0.25 * Math.cos((2 * Math.PI * k) / 12)) * (1000 + ((k * 7) % 11) - 5)) / 1000))), money, String).map((v) => v.id);
      expect(ids).toEqual([]);
    }
  });
  it("still reports a step and a jump past every earlier bill", () => {
    expect(verdicts(read([...flat(6), ...flat(3, 12_000)]), money, String).map((v) => v.id)).toContain("regime");
    expect(verdicts(read([...flat(8), 15_000]), money, String).find((v) => v.id === "above")!.text).toContain("€50.00");
  });
  it("reports a creep with the exact cents, and is deterministic", () => {
    const a = read(creep);
    expect(verdicts(a, money, String).find((v) => v.id === "creep")!.text).toContain("€21.00");
    expect(a.split).toMatchObject({ deltaCents: 100, rateCents: 100 });
    expect(JSON.stringify(read(creep))).toBe(JSON.stringify(a));
  });
  it("leaves out voided, left-out and later bills", () => {
    const later = bill(40, "999.00"), gone = bill(1, "999.00", { id: "x", voided: true } as never), skipped = bill(2, "999.00", { id: "y", excludeFromHistory: true });
    expect(read(flat(5), [gone, skipped, later]).cents).toEqual(flat(5));
  });
});
