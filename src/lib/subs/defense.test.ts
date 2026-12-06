import { describe, expect, it } from "vitest";
import { airlockOf, annualArbitrage, costPerUse, hikeHistory, isLowValue, ladderContext, overlapGroups, revocationKit } from "./defense";
import { allSubs, type SubStore } from "./engine";
import type { Invoice } from "../types";

const inv = (id: number, date: string, total: string, vendor = "Streamly"): Invoice => ({ id: `i${id}`, vendorId: vendor, vendorName: vendor, currency: "EUR", date, total, createdAt: id, lineItems: [], isCredit: false } as unknown as Invoice);
const store = (extra: Partial<SubStore> = {}): SubStore => ({ manual: [], marks: {}, since: {}, notice: {}, ...extra });
const monthly = (vendor: string, amounts: number[], start = "2026-05-05") => amounts.map((a, i) => inv(i + 1 + vendor.length * 10, `2026-${String(5 + i).padStart(2, "0")}-${start.slice(8)}`, a.toFixed(2), vendor));

describe("renewal airlock", () => {
  const subs = (asOf: string, extra: Partial<SubStore> = {}) => allSubs([], [], store({ manual: [{ id: "a", name: "Gym", amount: 20, currency: "EUR", cadence: "monthly", nextDate: "2026-12-09", rail: "SEPA / Direct Debit" }], ...extra }), asOf);
  it("opens inside 72 hours and not before", () => {
    expect(airlockOf(subs("2026-12-06")[0], "2026-12-06")?.hoursLeft).toBe(72);
    expect(airlockOf(subs("2026-12-05")[0], "2026-12-05")).toBeNull();
    expect(airlockOf(subs("2026-12-09")[0], "2026-12-09")?.hoursLeft).toBe(0);
  });
  it("reports when the notice window is open or closed", () => {
    expect(airlockOf(subs("2026-12-06")[0], "2026-12-06")).toMatchObject({ cutoff: "2026-12-06", cutoffPassed: false, cutoffInDays: 0 });
    expect(airlockOf(subs("2026-12-07")[0], "2026-12-07")?.cutoffPassed).toBe(true);
  });
  it("skips cancelled plans", () => {
    const s = subs("2026-12-06", { marks: { "m:a": "cancelled" } })[0];
    expect(airlockOf(s, "2026-12-06")).toBeNull();
  });
  it("builds a SEPA kit with the refund window", () => {
    const kit = revocationKit(subs("2026-12-06")[0], "Ana", "2026-12-06");
    expect(kit.title).toMatch(/SEPA/);
    expect(kit.steps.length).toBeGreaterThan(1);
    expect(kit.windowDays).toBeGreaterThan(0);
    expect(kit.letter).toMatch(/Withdrawal of authorisation: Gym/);
  });
});

describe("cost per use", () => {
  const sub = (usage?: "daily" | "weekly" | "monthly" | "unused") => allSubs([], [], store({ manual: [{ id: "a", name: "Gym", amount: 30, currency: "EUR", cadence: "monthly", nextDate: "2026-12-20" }], ...(usage ? { usage: { "m:a": usage } } : {}) }), "2026-12-06")[0];
  it("divides the monthly cost by uses, to the cent", () => {
    expect(costPerUse(sub("daily"))).toEqual({ perUse: 1, usesPerYear: 360 });
    expect(costPerUse(sub("weekly"))?.perUse).toBe(6.92);
    expect(costPerUse(sub("monthly"))?.perUse).toBe(30);
    expect(costPerUse(sub("unused"))).toEqual({ perUse: null, usesPerYear: 0 });
    expect(costPerUse(sub())).toBeNull();
  });
  it("marks unused and expensive-per-use plans as low value", () => {
    expect(isLowValue(sub("unused"))).toBe(true);
    expect(isLowValue(sub("weekly"))).toBe(true);
    expect(isLowValue(sub("daily"))).toBe(false);
    expect(isLowValue(sub())).toBe(false);
  });
});

describe("annual arbitrage and overlaps", () => {
  it("needs 4 monthly cycles and flags a recent hike", () => {
    const three = allSubs(monthly("Streamly", [10, 10, 10]), [], store(), "2026-09-01");
    expect(annualArbitrage(three, "2026-09-01")).toHaveLength(0);
    const four = allSubs(monthly("Streamly", [10, 10, 10, 10]), [], store(), "2026-09-20");
    expect(annualArbitrage(four, "2026-09-20")[0]).toMatchObject({ saveYearly: 20, caution: false, cycles: 4 });
    const hiked = allSubs(monthly("Streamly", [10, 10, 10, 12]), [], store(), "2026-09-20");
    expect(annualArbitrage(hiked, "2026-09-20")[0]).toMatchObject({ saveYearly: 24, caution: true });
  });
  it("groups plans that do the same job and adds their yearly cost", () => {
    const subs = allSubs([], [], store({ manual: [
      { id: "a", name: "Netflix", amount: 10, currency: "EUR", cadence: "monthly", nextDate: "2026-12-20" },
      { id: "b", name: "Disney+", amount: 8.5, currency: "EUR", cadence: "monthly", nextDate: "2026-12-21" },
      { id: "c", name: "Spotify", amount: 11, currency: "EUR", cadence: "monthly", nextDate: "2026-12-22" }] }), "2026-12-06");
    const g = overlapGroups(subs);
    expect(g).toHaveLength(1);
    expect(g[0]).toMatchObject({ group: "Video streaming", combinedYearly: 222 });
  });
});

describe("hike history and ladder", () => {
  const bills = [...monthly("Streamly", [10, 10, 11, 11, 12.1, 12.1])];
  const s = allSubs(bills, [], store(), "2026-11-20")[0];
  it("counts rises in 12 months and the cumulative change", () => {
    expect(hikeHistory(s, "2026-11-20")).toMatchObject({ count12m: 2, cumulativePct: 21, from: 10, to: 12.1, offender: true });
  });
  it("writes three rungs with exact amounts", () => {
    const t1 = ladderContext(1, s, "Ana", "2026-11-20")!, t2 = ladderContext(2, s, "Ana", "2026-11-20")!, t3 = ladderContext(3, s, "Ana", "2026-11-20")!;
    expect(t1.detail).toMatch(/EUR 11\.00 to EUR 12\.10/);
    expect(t2.detail).toMatch(/2 price rises in 12 months, 21% in total/);
    expect(t3.detail).toMatch(/will not renew after/);
  });
});
