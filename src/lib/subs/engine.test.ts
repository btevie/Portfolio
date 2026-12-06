import { describe, expect, it } from "vitest";
import { actionStrip, hikeDelta, isHike, cutoffsInMonth, hikeOf, percentSplit, renewalsInMonth, allSubs, cadenceOf, rollForward, summarize, upcomingRenewals, EMPTY_STORE } from "./engine";
import type { Invoice } from "../types";

const inv = (id: string, date: string, total: string, vendor = "Streamly"): Invoice => ({ id, vendorId: "v1", vendorName: vendor, currency: "EUR", date, total, createdAt: Number(id.replace(/\D/g, "")) || 1, lineItems: [], isCredit: false } as unknown as Invoice);

describe("subscription engine", () => {
  it("snaps gaps to a rhythm", () => {
    expect(cadenceOf([30, 31, 28])).toBe("monthly");
    expect(cadenceOf([365])).toBe("yearly");
    expect(cadenceOf([45])).toBeNull();
  });
  it("rolls month ends without drifting", () => {
    expect(rollForward("2026-01-31", "monthly", "2026-02-10")).toBe("2026-02-28");
  });
  it("detects a monthly plan, its price rise and next renewal", () => {
    const bills = [inv("1", "2026-08-05", "9.99"), inv("2", "2026-09-05", "9.99"), inv("3", "2026-10-05", "11.99")];
    const [s] = allSubs(bills, [], EMPTY_STORE, "2026-10-20");
    expect(s.cadence).toBe("monthly");
    expect(s.nextDate).toBe("2026-11-05");
    expect(s.lastChangePct).toBe(20);
    expect(s.yearly).toBeCloseTo(143.88, 1);
    expect(summarize([s], "EUR").hikes).toHaveLength(1);
  });
  it("counts cancelled plans as savings, not spend", () => {
    const bills = [inv("1", "2026-08-05", "10"), inv("2", "2026-09-05", "10")];
    const subs = allSubs(bills, [], { manual: [], marks: { "v1|EUR": "cancelled" }, since: {}, notice: {} }, "2026-09-20");
    const sum = summarize(subs, "EUR");
    expect(sum.monthly).toBe(0);
    expect(sum.savedYearly).toBeGreaterThan(100);
  });
  it("lists repeated renewals in the window", () => {
    const subs = allSubs([], [], { manual: [{ id: "a", name: "Gym", amount: 20, currency: "EUR", cadence: "monthly", nextDate: "2026-12-10" }], marks: {}, since: {}, notice: {} }, "2026-12-06");
    expect(upcomingRenewals(subs, "2026-12-06", 70).map((r) => r.date)).toEqual(["2026-12-10", "2027-01-10", "2027-02-10"]);
  });
  it("lists a month's charges including days already past", () => {
    const subs = allSubs([], [], { manual: [{ id: "a", name: "Gym", amount: 20, currency: "EUR", cadence: "monthly", nextDate: "2026-12-20" }, { id: "b", name: "Box", amount: 5, currency: "EUR", cadence: "weekly", nextDate: "2026-12-09" }], marks: {}, since: {}, notice: {} }, "2026-12-06");
    const r = renewalsInMonth(subs, 2026, 11).map((x) => `${x.sub.name}@${x.date}`);
    expect(r).toContain("Gym@2026-12-20");
    expect(r.filter((x) => x.startsWith("Box"))).toEqual(["Box@2026-12-02", "Box@2026-12-09", "Box@2026-12-16", "Box@2026-12-23", "Box@2026-12-30"]);
  });
  it("splits percentages to exactly 100", () => { expect(percentSplit([1, 1, 1]).reduce((a, b) => a + b, 0)).toBe(100); });
  it("works out the hike, its start and the excess paid since, in exact cents", () => {
    const h = hikeOf([{ date: "2026-06-01", amount: 9.99 }, { date: "2026-07-01", amount: 9.99 }, { date: "2026-08-01", amount: 12.49 }, { date: "2026-09-01", amount: 12.49 }]);
    expect(h).toMatchObject({ prior: 9.99, current: 12.49, startDate: "2026-08-01", cycles: 2, excess: 5, pct: 25 });
    expect(hikeOf([{ date: "2026-06-01", amount: 5 }])).toBeUndefined();
  });
  it("flags charges after a plan was marked cancelled", () => {
    const bills = [inv("1", "2026-08-05", "10"), inv("2", "2026-09-05", "10"), inv("3", "2026-10-05", "10")];
    const [s] = allSubs(bills, [], { manual: [], marks: { "v1|EUR": "cancelled" }, since: { "v1|EUR": "2026-09-10" }, notice: {} }, "2026-10-20");
    expect(s.zombie).toEqual({ count: 1, amount: 10, since: "2026-09-10" });
  });
  it("puts the cancel-by day before the renewal", () => {
    const subs = allSubs([], [], { manual: [{ id: "a", name: "Gym", amount: 20, currency: "EUR", cadence: "yearly", nextDate: "2026-12-30" }], marks: {}, since: {}, notice: {} }, "2026-12-06");
    expect(subs[0].cutoffDate).toBe("2026-11-30");
    expect(cutoffsInMonth(subs, 2026, 10)[0]?.renews).toBe("2026-12-30");
  });
  it("keeps a 31st anchor on the 31st when the month allows", () => {
    const subs = allSubs([], [], { manual: [{ id: "a", name: "Rent box", amount: 10, currency: "EUR", cadence: "monthly", nextDate: "2026-12-31" }], marks: {}, since: {}, notice: {} }, "2026-12-06");
    expect(renewalsInMonth(subs, 2026, 9).map((r) => r.date)).toEqual(["2026-10-31"]);
    expect(renewalsInMonth(subs, 2026, 10).map((r) => r.date)).toEqual(["2026-11-30"]);
    expect(renewalsInMonth(subs, 2027, 0).map((r) => r.date)).toEqual(["2027-01-31"]);
    expect(upcomingRenewals(subs, "2026-12-06", 100).map((r) => r.date)).toEqual(["2026-12-31", "2027-01-31", "2027-02-28"]);
  });
});

describe("price-hike consistency across badge, count and totals", () => {
  const at = (id: string, vendor: string, totals: string[], extra: Partial<Invoice> = {}) => totals.map((t, i) => ({ ...inv(`${id}${i + 1}`, `2026-0${i + 7}-05`, t, vendor), vendorId: id, ...extra }) as Invoice);
  const subsOf = (bills: Invoice[]) => allSubs(bills, [], EMPTY_STORE, "2026-10-20");
  it("a plan with a hike, a later flat bill and a hike under 1% is judged the same everywhere", () => {
    const list = subsOf([...at("a", "Alpha", ["10.00", "12.00", "12.00"]), ...at("b", "Beta", ["100.00", "100.50", "100.50"]), ...at("c", "Gamma", ["10.00", "11.00", "10.50"])]);
    const hiked = list.filter(isHike).map((s) => s.name).sort();
    expect(hiked).toEqual(["Alpha", "Gamma"]);
    const sum = summarize(list, "EUR");
    expect(sum.hikes.map((s) => s.name).sort()).toEqual(hiked);
    expect(sum.hikeYearly).toBeCloseTo(hikeDelta(list.find((s) => s.name === "Alpha")!).perYear + hikeDelta(list.find((s) => s.name === "Gamma")!).perYear, 2);
  });
  it("computes the monthly and yearly cost of a hike in exact cents", () => {
    const [s] = subsOf(at("a", "Alpha", ["9.99", "9.99", "12.49"]));
    expect(hikeDelta(s)).toMatchObject({ pct: 25, perCycle: 2.5, perMonth: 2.5, perYear: 30 });
  });
  it("a cancelled plan is never a hike", () => {
    const [s] = allSubs(at("a", "Alpha", ["10.00", "12.00"]), [], { ...EMPTY_STORE, marks: { "a|EUR": "cancelled" } }, "2026-10-20");
    expect(isHike(s)).toBe(false);
  });
  it("names the rail and its ending only when the bill states them", () => {
    const [card] = subsOf(at("a", "Alpha", ["10.00", "10.00"], { payDetails: { method: "card", accountSuffix: "1234" } }));
    expect(card.railLabel).toBe("Card ••1234");
    const [sepa] = subsOf(at("b", "Beta", ["10.00", "10.00"], { payDetails: { iban: "NL91ABNA0417164300" } }));
    expect(sepa.railLabel).toBe("SEPA ••4300");
    const [dd] = subsOf(at("c", "Gamma", ["10.00", "10.00"], { payDetails: { method: "direct_debit" } }));
    expect(dd.railLabel).toBe("Direct debit");
    expect(subsOf(at("d", "Delta", ["10.00", "10.00"]))[0].railLabel).toBeUndefined();
  });
  it("summarises the hike and cancel views with exact totals", () => {
    const list = subsOf([...at("a", "Alpha", ["10.00", "12.00"]), ...at("b", "Beta", ["10.00", "10.00"])]);
    const h = actionStrip("hikes", list);
    expect(h).toMatchObject({ count: 1, annual: 24 });
    expect(h.text).toContain("Alpha");
    const c = actionStrip("cancel", subsOf(at("b", "Beta", ["10.00", "10.00"])).map((s) => ({ ...s, mark: "cancel" as const })));
    expect(c.annual).toBe(120);
    expect(c.text).toMatch(/cancel by/);
    expect(actionStrip("cancel", list).text).toBe("");
  });
});
