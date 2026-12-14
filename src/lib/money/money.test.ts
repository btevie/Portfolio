import { describe, expect, it } from "vitest";
import { allSubs, EMPTY_STORE } from "../subs/engine";
import type { Invoice, RecoveryRecord, Vendor } from "../types";
import { cancelPlan, makeCancellation, zombieCharges, type Cancellation } from "./cancel";
import { allocate, budgetLines, categorize, groupRecurring, householdParts, insights, netWorth, netWorthByCurrency, nextPayday, rollup, safeToSpend, spendEntries, validateSplit, type Account, type Goal } from "./engine";
import { feeSaved, leverage, retentionScript, savings } from "./negotiate";
import { cleanMoney } from "./store";
import { applySweep, sweepEvents, sweepable, sweepLeft } from "./sweep";

const inv = (o: Partial<Invoice> & { id: string }): Invoice => ({ vendorId: "v1", vendorName: "Streamly", number: o.id, date: "2026-10-05", dueDate: "2026-10-20", currency: "EUR", lineItems: [], subtotal: "0", discounts: "0", fees: "0", taxAmount: "0", total: "10.00", paymentStatus: "unpaid", source: "upload", createdAt: 1, ...o } as Invoice);
const acc = (o: Partial<Account> = {}): Account => ({ id: "a1", name: "Main", kind: "checking", balance: "1000.00", currency: "EUR", ...o });
const goal = (o: Partial<Goal> = {}): Goal => ({ id: "g1", name: "Holiday", target: "500.00", saved: "100.00", currency: "EUR", ...o });
const base = { asOf: "2026-11-10", currency: "EUR", accounts: [acc()], payday: { next: "2026-11-25", cadence: "monthly" as const }, invoices: [] as Invoice[], subs: [], goals: [] as Goal[] };

describe("safe to spend", () => {
  it("is balance minus bills, subscriptions and goal set-asides, with a daily allowance rounded down", () => {
    const bills = [inv({ id: "b1", vendorId: "v9", vendorName: "Utility Co", total: "120.50", dueDate: "2026-11-15" }), inv({ id: "b2", vendorId: "v8", vendorName: "Later Co", total: "70.00", dueDate: "2026-12-30" })];
    const subs = allSubs([inv({ id: "1", date: "2026-09-12", total: "9.99", vendorId: "v2", vendorName: "Streamly" }), inv({ id: "2", date: "2026-10-12", total: "9.99", vendorId: "v2", vendorName: "Streamly", paymentStatus: "paid" })], [], EMPTY_STORE, "2026-11-10");
    const r = safeToSpend({ ...base, invoices: bills, subs, goals: [goal({ setAside: "50.00" })] });
    expect(r.available).toBe("1000.00");
    expect(r.billsTotal).toBe("120.50");                 // the bill due after payday is not counted
    expect(r.subsTotal).toBe("9.99");                    // renews 2026-11-12
    expect(r.goalsReserve).toBe("50.00");
    expect(r.safe).toBe("819.51");
    expect(r.days).toBe(15);
    expect(r.daily).toBe("54.63");                       // 819.51 / 15 = 54.634 -> rounded down
  });
  it("never promises a negative day and flags a shortfall", () => {
    const r = safeToSpend({ ...base, accounts: [acc({ balance: "50.00" })], invoices: [inv({ id: "b", total: "80.00", dueDate: "2026-11-12" })] });
    expect(r.safe).toBe("-30.00"); expect(r.daily).toBe("0.00"); expect(r.short).toBe(true);
  });
  it("counts overdue bills, subtracts only the unpaid part, and skips credits, paid, demo and other currencies", () => {
    const r = safeToSpend({ ...base, invoices: [
      inv({ id: "o", total: "100.00", paidAmount: "40.00", dueDate: "2026-10-01" }), inv({ id: "c", total: "30.00", isCredit: true }), inv({ id: "p", total: "30.00", paymentStatus: "paid" }),
      inv({ id: "m", total: "30.00", extraction: "mock" }), inv({ id: "u", total: "30.00", currency: "USD" })] });
    expect(r.billsTotal).toBe("60.00");
  });
  it("does not take one charge twice when a detected plan already has an unpaid bill", () => {
    const list = [inv({ id: "1", date: "2026-09-12", total: "9.99", vendorId: "v2", vendorName: "Streamly", paymentStatus: "paid" }), inv({ id: "2", date: "2026-10-12", total: "9.99", vendorId: "v2", vendorName: "Streamly", paymentStatus: "paid" }), inv({ id: "3", date: "2026-11-09", total: "9.99", vendorId: "v2", vendorName: "Streamly", dueDate: "2026-11-12" })];
    const r = safeToSpend({ ...base, invoices: list, subs: allSubs(list, [], EMPTY_STORE, "2026-11-10") });
    expect(r.billsTotal).toBe("9.99"); expect(r.subsTotal).toBe("0.00");
  });
  it("ignores cancelled plans, savings and other-currency accounts, and caps a set-aside at what the goal still needs", () => {
    const subs = allSubs([inv({ id: "1", date: "2026-09-12", total: "9.99", vendorId: "v2" }), inv({ id: "2", date: "2026-10-12", total: "9.99", vendorId: "v2" })], [], { ...EMPTY_STORE, marks: { "v2|EUR": "cancelled" } }, "2026-11-10");
    const r = safeToSpend({ ...base, accounts: [acc(), acc({ id: "s", kind: "savings", balance: "5000.00" }), acc({ id: "u", currency: "USD", balance: "999.00" })], subs, goals: [goal({ saved: "480.00", setAside: "100.00" })] });
    expect(r.subsTotal).toBe("0.00"); expect(r.available).toBe("1000.00"); expect(r.otherCurrency).toBe(1); expect(r.goalsReserve).toBe("20.00");
  });
  it("rolls payday forward, strictly after today, and falls back to the first of next month", () => {
    expect(nextPayday({ next: "2026-01-31", cadence: "monthly" }, "2026-02-10")).toBe("2026-02-28");
    expect(nextPayday({ next: "2026-11-10", cadence: "biweekly" }, "2026-11-10")).toBe("2026-11-24");
    const r = safeToSpend({ ...base, payday: null });
    expect(r.payday).toBe("2026-12-01"); expect(r.paydaySet).toBe(false); expect(r.days).toBe(21);
  });
});

describe("net worth", () => {
  it("is assets minus liabilities, per currency", () => {
    const n = netWorth([acc(), acc({ id: "s", kind: "savings", balance: "250.10" }), acc({ id: "c", kind: "credit", balance: "300.05" }), acc({ id: "l", kind: "loan", balance: "1000.00" }), acc({ id: "h", kind: "asset", balance: "9000.00" }), acc({ id: "u", currency: "USD", balance: "5" })], "EUR");
    expect(n).toMatchObject({ assets: "10250.10", liabilities: "1300.05", net: "8950.05", otherCurrency: 1 });
  });
  it("groups every currency independently without converting or combining balances", () => {
    expect(netWorthByCurrency([acc(), acc({ id: "eur-loan", kind: "loan", balance: "100.10" }), acc({ id: "azn", currency: "AZN", balance: "5.20" }), acc({ id: "hkd", currency: "HKD", kind: "credit", balance: "2.10" })])).toEqual([
      { currency: "AZN", assets: "5.20", liabilities: "0.00", net: "5.20", accounts: 1 },
      { currency: "EUR", assets: "1000.00", liabilities: "100.10", net: "899.90", accounts: 2 },
      { currency: "HKD", assets: "0.00", liabilities: "2.10", net: "-2.10", accounts: 1 },
    ]);
  });
});

describe("categories, splits and budget rollups", () => {
  const vendors: Vendor[] = [{ id: "v1", name: "Streamly", category: "Software", billing: "fixed", monitoring: { enabled: true, notify: false } }, { id: "v3", name: "Telco", category: "Telecom", billing: "fixed", monitoring: { enabled: true, notify: false } }];
  const month = [inv({ id: "i1", date: "2026-11-02", total: "10.00" }), inv({ id: "i2", date: "2026-11-03", vendorId: "v3", vendorName: "Telco", total: "40.00" }), inv({ id: "i3", date: "2026-11-04", vendorId: "v4", vendorName: "Luigi Pizzeria", total: "60.00" }), inv({ id: "i4", date: "2026-11-04", vendorId: "v5", vendorName: "Med", total: "25.00", medical: true })];
  const args = { invoices: month, vendors, manual: [], rules: [], splits: {}, currency: "EUR" };
  it("sorts bills into the nine categories and rolls them up exactly", () => {
    const r = rollup(spendEntries(args), "2026-11");
    expect(r.Subscriptions.toFixed(2)).toBe("10.00"); expect(r.Telecom.toFixed(2)).toBe("40.00"); expect(r.Dining.toFixed(2)).toBe("60.00"); expect(r.Health.toFixed(2)).toBe("25.00");
  });
  it("lets a custom rule beat the built-in guess", () => {
    expect(categorize("Luigi Pizzeria")).toBe("Dining");
    const rules = [{ id: "r", match: "luigi", category: "Groceries" as const }];
    expect(rollup(spendEntries({ ...args, rules }), "2026-11").Groceries.toFixed(2)).toBe("60.00");
  });
  it("splits across categories to the cent and rejects parts that do not add up", () => {
    expect(allocate("100.00", [1, 1, 1])).toEqual(["33.34", "33.33", "33.33"]);
    expect(validateSplit("60.00", [{ category: "Dining", amount: "40.00" }, { category: "Groceries", amount: "20.00" }])).toBeNull();
    expect(validateSplit("60.00", [{ category: "Dining", amount: "40.00" }, { category: "Groceries", amount: "20.01" }])).toMatch(/add up/);
    const splits = { i3: [{ category: "Dining" as const, amount: "40.00" }, { category: "Groceries" as const, amount: "20.00" }] };
    const r = rollup(spendEntries({ ...args, splits }), "2026-11");
    expect(r.Dining.toFixed(2)).toBe("40.00"); expect(r.Groceries.toFixed(2)).toBe("20.00");
  });
  it("counts only your own share of a household split", () => {
    const parts = householdParts("60.00", ["me", "Sam"], "Dining");
    expect(parts.map((p) => p.amount)).toEqual(["30.00", "30.00"]);
    expect(rollup(spendEntries({ ...args, splits: { i3: parts } }), "2026-11").Dining.toFixed(2)).toBe("30.00");
  });
  it("ignores a stored split once the bill total has changed", () => {
    const stale = { i3: [{ category: "Dining" as const, amount: "40.00" }, { category: "Groceries" as const, amount: "10.00" }] };
    expect(rollup(spendEntries({ ...args, splits: stale }), "2026-11").Dining.toFixed(2)).toBe("60.00");
  });
  it("leaves out credits, demo reads and other currencies", () => {
    const e = spendEntries({ ...args, invoices: [inv({ id: "c", isCredit: true }), inv({ id: "m", extraction: "mock" }), inv({ id: "u", currency: "USD" })] });
    expect(e).toHaveLength(0);
  });
  it("marks ok, near (from 80%) and over (only above the limit)", () => {
    const r = rollup(spendEntries(args), "2026-11");
    const lines = budgetLines({ Dining: "60.00", Telecom: "45.00", Subscriptions: "100.00", Health: "24.99", Groceries: "50.00" }, r);
    const by = Object.fromEntries(lines.map((l) => [l.category, l]));
    expect(by.Dining).toMatchObject({ status: "near", pct: 100, left: "0.00" });   // used up, not yet over
    expect(by.Telecom.status).toBe("near");            // 40 of 45 = 88%
    expect(by.Subscriptions.status).toBe("ok");
    expect(by.Health).toMatchObject({ status: "over", left: "-0.01" });
    expect(by.Groceries).toMatchObject({ status: "ok", pct: 0 });
  });
  it("compares this month with the average of the three months before", () => {
    const hist = [["2026-10-10", "30.00"], ["2026-09-10", "60.00"], ["2026-08-10", "90.00"], ["2026-07-10", "999.00"]].map(([date, total], n) => inv({ id: `h${n}`, date, total, vendorId: "v4", vendorName: "Luigi Pizzeria" }));
    const e = spendEntries({ ...args, invoices: [...hist, inv({ id: "now", date: "2026-11-05", total: "90.00", vendorId: "v4", vendorName: "Luigi Pizzeria" })] });
    const d = insights(e, "2026-11-20").find((i) => i.category === "Dining")!;
    expect(d).toMatchObject({ spent: "90.00", avg: "60.00", deltaPct: 50, trend: "up" });
  });
  it("splits recurring into bills and memberships", () => {
    const subs = allSubs([inv({ id: "1", date: "2026-09-12", total: "9.99", vendorId: "v1" }), inv({ id: "2", date: "2026-10-12", total: "9.99", vendorId: "v1" }), inv({ id: "3", date: "2026-09-12", total: "40", vendorId: "v3", vendorName: "Telco" }), inv({ id: "4", date: "2026-10-12", total: "40", vendorId: "v3", vendorName: "Telco" })], vendors, EMPTY_STORE, "2026-11-01");
    const g = groupRecurring(subs);
    expect(g.memberships.map((s) => s.name)).toEqual(["Streamly"]); expect(g.bills.map((s) => s.name)).toEqual(["Telco"]);
  });
});

describe("cancellation assistant and zombie guard", () => {
  const sub = () => allSubs([inv({ id: "1", date: "2026-09-12", total: "40.00", vendorId: "v3", vendorName: "Telco Mobile" }), inv({ id: "2", date: "2026-10-12", total: "40.00", vendorId: "v3", vendorName: "Telco Mobile" })], [{ id: "v3", name: "Telco Mobile", category: "Telecom", billing: "fixed", monitoring: { enabled: true, notify: false } }], EMPTY_STORE, "2026-11-01")[0];
  it("warns when the notice period runs past the next charge, and gives a safe date when it does not", () => {
    const s = sub();                                    // next charge 2026-11-12, telecom notice 30 days
    const late = cancelPlan(s, "2026-11-01");
    expect(late.noticeDays).toBe(30); expect(late.lastSafeDay).toBeNull(); expect(late.warning).toMatch(/Expect that charge/); expect(late.effectiveOn).toBe("2026-12-01");
    const ok = cancelPlan({ ...s, daysUntil: 60, nextDate: "2027-01-12" }, "2026-11-01");
    expect(ok.lastSafeDay).toBe("2026-12-13"); expect(ok.warning).toMatch(/by 2026-12-13/);
    expect(late.message).toContain("Telco Mobile"); expect(late.message).toContain("effective 2026-12-01");
  });
  it("flags a charge after the cancellation took effect, but not the final one inside the notice period", () => {
    const c: Cancellation = makeCancellation(sub(), "2026-11-01", 30, "c1");
    const mk = (id: string, date: string, o: Partial<Invoice> = {}) => inv({ id, date, vendorId: "v3", vendorName: "Telco Mobile", total: "40.00", ...o });
    const z = zombieCharges([c], [mk("in-notice", "2026-11-12"), mk("on-day", "2026-12-01"), mk("after", "2026-12-12"), mk("credit", "2026-12-15", { isCredit: true }), mk("demo", "2026-12-15", { extraction: "mock" }), inv({ id: "other", date: "2026-12-12", vendorId: "v9", vendorName: "Other Co" })], []);
    expect(z.map((x) => x.chargeId)).toEqual(["after"]);
    expect(z[0]).toMatchObject({ amount: "40.00", daysAfter: 11 });
  });
  it("matches by vendor name for hand-added plans, honours dismissals, and sees hand-added charges", () => {
    const c: Cancellation = { id: "c2", subKey: "m:1", name: "Gym Club", amount: "30.00", currency: "EUR", cadence: "monthly", cancelledOn: "2026-11-01", noticeDays: 0 };
    const manual = [{ id: "t1", date: "2026-11-02", merchant: "GYM CLUB", amount: "30.00", currency: "EUR" }, { id: "t2", date: "2026-11-01", merchant: "Gym Club", amount: "30.00", currency: "EUR" }];
    expect(zombieCharges([c], [], manual).map((z) => z.chargeId)).toEqual(["t1"]);
    expect(zombieCharges([c], [], manual, ["t1"])).toEqual([]);
  });
});

describe("vendor matching and re-cancelling", () => {
  it("does not let a one-word cancelled plan catch other purchases from a similar name", () => {
    const c: Cancellation = { id: "c", subKey: "m:1", name: "Apple", amount: "5.00", currency: "EUR", cadence: "monthly", cancelledOn: "2026-11-01", noticeDays: 0 };
    const m = (id: string, merchant: string) => ({ id, date: "2026-11-05", merchant, amount: "5.00", currency: "EUR" });
    expect(zombieCharges([c], [], [m("a", "Apple"), m("b", "Apple Store"), m("c2", "Pineapple")]).map((z) => z.chargeId)).toEqual(["a"]);
    const g: Cancellation = { ...c, name: "Gym Club" };
    expect(zombieCharges([g], [], [m("d", "Gym Club Amsterdam")]).map((z) => z.chargeId)).toEqual(["d"]);
  });
  it("cancelling the same plan twice does not create a second sweep", () => {
    const mk = (id: string): Cancellation => ({ id, subKey: "k", name: "Streamly", amount: "9.99", currency: "EUR", cadence: "monthly", cancelledOn: "2026-11-01", noticeDays: 0 });
    const [e1] = sweepEvents({ cancellations: [mk("c1")], negotiations: [], recovery: [] }), [e2] = sweepEvents({ cancellations: [mk("c2")], negotiations: [], recovery: [] });
    expect(e1.id).toBe(e2.id);
    const first = applySweep([goal()], {}, e1, "g1")!;
    expect(applySweep(first.goals, first.swept, e2, "g1")).toBeNull();
  });
});

describe("negotiation", () => {
  it("computes savings, leverage and the fee Rocket Money would have charged", () => {
    expect(savings("80.00", "60.00")).toEqual({ monthly: "20.00", yearly: "240.00", pct: 25, won: true });
    expect(savings("60.00", "80.00").won).toBe(false);
    expect(feeSaved("80.00", "60.00")).toEqual({ low: "84.00", high: "144.00", overbill: "0.00" });
    expect(leverage("80.00", "55.00")).toMatchObject({ monthly: "25.00", cheaper: true });
    const s = retentionScript({ vendor: "Comcast", category: "internet", currency: "EUR", current: "80.00", competitor: "55.00", competitorName: "FiberCo" });
    expect(s.join(" ")).toContain("FiberCo"); expect(s.join(" ")).toContain("loyalty");
    const grounded = retentionScript({ vendor: "Comcast", category: "internet", currency: "EUR", current: "80.00", billsOnFile: 8, since: "2025-11-01", priorRate: "60.00", rateChangePct: 33.3, ratePeriod: "monthly bill" }).join(" ");
    expect(grounded).toContain("8 bills"); expect(grounded).toContain("2025-11-01"); expect(grounded).toContain("€60.00 to €80.00 per monthly bill (+33.3%)");
  });
});

describe("savings goal sweeps", () => {
  const recovery = (o: Partial<RecoveryRecord>): RecoveryRecord => ({ id: "r1", vendorId: "v1", vendorName: "Telco", title: "t", amount: "50.00", currency: "EUR", status: "recovered", notes: "", createdAt: "2026-10-01", updatedAt: "2026-11-02", source: "user", recoveredAmount: "50.00", ...o }) as RecoveryRecord;
  const ev = (rec: RecoveryRecord[] = []) => sweepEvents({ cancellations: [{ id: "c1", subKey: "k", name: "Streamly", amount: "9.99", currency: "EUR", cadence: "monthly", cancelledOn: "2026-11-01", noticeDays: 0 }], negotiations: [{ id: "n1", vendor: "Telco", category: "mobile", currency: "EUR", oldMonthly: "40.00", newMonthly: "31.50", at: "2026-11-03" }], recovery: rec });
  it("turns a cancellation, a lower bill and a won refund into sweepable money", () => {
    const e = ev([recovery({})]);
    expect(e.map((x) => [x.kind, x.amount])).toEqual([["cancelled", "9.99"], ["negotiated", "8.50"], ["refund", "50.00"]]);
  });
  it("skips demo cases and refunds not yet received", () => {
    expect(ev([recovery({ source: "demo" }), recovery({ id: "r2", status: "disputed", recoveredAmount: undefined })]).map((x) => x.kind)).toEqual(["cancelled", "negotiated"]);
  });
  it("moves money into the jar exactly once", () => {
    const [e] = ev();
    const first = applySweep([goal()], {}, e, "g1")!;
    expect(first.goals[0].saved).toBe("109.99"); expect(first.moved).toBe("9.99");
    expect(applySweep(first.goals, first.swept, e, "g1")).toBeNull();            // double tap does nothing
    expect(sweepable(ev(), first.swept).map((x) => x.kind)).toEqual(["negotiated"]);
  });
  it("sweeps only the difference when a refund grows later, and refuses other currencies and missing jars", () => {
    const [, , refund] = ev([recovery({ recoveredAmount: "30.00", appliedAmount: undefined })]);
    const a = applySweep([goal()], {}, refund, "g1")!;
    const [, , bigger] = ev([recovery({ recoveredAmount: "50.00" })]);
    expect(sweepLeft(bigger, a.swept)).toBe("20.00");
    expect(applySweep(a.goals, a.swept, bigger, "g1")!.goals[0].saved).toBe("150.00");
    expect(applySweep([goal({ currency: "USD" })], {}, refund, "g1")).toBeNull();
    expect(applySweep([goal()], {}, refund, "nope")).toBeNull();
  });
});

describe("stored data", () => {
  it("drops malformed entries instead of breaking", () => {
    const m = cleanMoney({ accounts: [{ id: "a", name: "x", kind: "checking", balance: "1e9", currency: "EUR" }, { id: "b", name: "ok", kind: "checking", balance: "5.50", currency: "eur" }], goals: [{ id: "g", name: "x", target: "0", saved: "0", currency: "EUR" }], budgets: { Dining: "100", Nope: "5" }, swept: { a: "3.00", b: "x" } });
    expect(m.accounts).toHaveLength(1); expect(m.accounts[0].currency).toBe("EUR"); expect(m.goals).toHaveLength(0); expect(m.budgets).toEqual({ Dining: "100" }); expect(m.swept).toEqual({ a: "3.00" });
  });
});
