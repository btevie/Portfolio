/** Every screen that totals spend must give the same figure for the same bills, checked over many random histories. */
import { describe, expect, it } from "vitest";
import { monthlySpend } from "./analytics";
import { D } from "./audit/money";
import { auditAll, dashboardMetrics } from "./data/selectors";
import { createSeedState } from "./data/seed";
import { cashBuffer } from "./money/cash-buffer";
import { portfolio } from "./portfolio";
import { byMonth, priceMoves, quarters, vendorMonthCsv, spendMap, unmatchedCredits } from "./spend-map";
import type { AppState, Invoice, Vendor } from "./types";

const TODAY = "2026-12-26";
function random(seed: number) {
  return () => { seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648; return seed / 2_147_483_648; };
}
const inv = (o: Partial<Invoice>): Invoice => ({
  id: "i", vendorId: "v0", vendorName: "V0", number: "", date: "2026-10-01", dueDate: "2026-10-20", currency: "EUR", lineItems: [],
  subtotal: "0.00", discounts: "0.00", fees: "0.00", taxAmount: "0.00", total: "1.00", paymentStatus: "unpaid", source: "upload", createdAt: 1, ...o,
});
const vendors = [0, 1, 2, 3].map((n) => ({ id: `v${n}`, name: `V${n}`, category: n < 2 ? "Telecom" : "Software" }) as Vendor);

function history(seed: number) {
  const r = random(seed), int = (n: number) => Math.floor(r() * n);
  const invoices: Invoice[] = [];
  for (let k = 0; k < 40; k++) {
    const v = int(4), date = `202${5 + int(2)}-${String(1 + int(12)).padStart(2, "0")}-${String(1 + int(28)).padStart(2, "0")}`;
    const bill = inv({ id: `b${k}`, vendorId: `v${v}`, vendorName: `V${v}`, number: `N${k}`, date, dueDate: date, currency: r() < 0.8 ? "EUR" : "USD", total: (1 + int(1_000_000) / 100).toFixed(2), createdAt: k });
    if (r() < 0.1) bill.voided = { on: date };
    invoices.push(bill);
    if (r() < 0.1) invoices.push({ ...bill, id: `copy${k}`, createdAt: k + 100 });
    if (r() < 0.15) invoices.push(inv({ id: `c${k}`, vendorId: bill.vendorId, vendorName: bill.vendorName, number: `C${k}`, date, currency: bill.currency, total: bill.total, isCredit: true, createdAt: k + 200 }));
  }
  return { invoices, credits: [], vendors, settings: { currency: "EUR" } } as unknown as AppState;
}
const add = (values: (string | number)[]) => values.reduce<ReturnType<typeof D>>((t, v) => t.plus(D(v)), D(0)).toFixed(2);

describe("spend totals reconcile", { timeout: 60_000 }, () => {
  it("across the spend map, both groupings, quarters, the monthly chart and the patterns panel", () => {
    for (let seed = 1; seed <= 300; seed++) {
      const state = history(seed);
      for (const currency of ["EUR", "USD"]) {
        const map = spendMap(state, currency, 0, "vendor", TODAY);
        if (!map) continue;
        const note = `seed ${seed} ${currency}`;
        expect(add(map.rows.map((r) => r.total)), note).toBe(map.total);
        expect(spendMap(state, currency, 0, "category", TODAY)!.total, note).toBe(map.total);
        expect(add(quarters(state, currency, TODAY).map((q) => q.spent)), note).toBe(map.total);
        for (const q of quarters(state, currency, TODAY)) expect(add([q.spent, q.credited]), note).toBe(q.billed);
        expect(add(monthlySpend(state.invoices, {}, {}, state.credits).find((s) => s.currency === currency)!.months.map((m) => m.total)), note).toBe(map.total);
        expect(portfolio(state).find((p) => p.currency === currency)!.mix.total, note).toBe(map.total);
      }
    }
  });
  it("the four reasons add up to the change, and months add up to the total", () => {
    for (let seed = 1; seed <= 300; seed++) {
      const state = history(seed);
      for (const currency of ["EUR", "USD"]) {
        const all = spendMap(state, currency, 0, "vendor", TODAY);
        if (!all) continue;
        const note = `seed ${seed} ${currency}`;
        for (const months of [3, 6, 12]) {
          const map = spendMap(state, currency, months, "category", TODAY)!;
          if (map.why) expect(add(Object.values(map.why)), note).toBe(map.change);
        }
        const rows = byMonth(state, currency, TODAY);
        expect(add(rows.map((r) => r.spent)), note).toBe(all.total);
        for (const [k, r] of rows.entries()) if (r.lastYear !== null) expect([r.lastYear, r.change], note).toEqual([rows[k + 12].spent, add([r.spent, `-${r.lastYear}`])]);
        const sheet = vendorMonthCsv(state, currency, TODAY).split("\r\n").map((l) => l.split(",").map((c) => c.replace(/"/g, "")));
        const last = sheet[sheet.length - 1];
        expect(last[last.length - 1], note).toBe(all.total);
        expect(add(last.slice(2, -1)), note).toBe(all.total);
        expect(add(sheet.slice(1, -1).map((r) => r[r.length - 1])), note).toBe(all.total);
      }
    }
  });
  it("splits a change into new, gone, more bills and bigger bills", () => {
    const at = (id: string, v: number, date: string, total: string) => inv({ id, number: id, vendorId: `v${v}`, vendorName: `V${v}`, date, dueDate: date, total });
    const state = { invoices: [at("a", 0, "2026-06-05", "10.00"), at("b", 1, "2026-09-05", "50.00"), at("c", 0, "2026-10-05", "12.00"), at("d", 0, "2026-11-05", "12.00"), at("e", 2, "2026-11-06", "7.00"), at("f", 1, "2026-08-01", "1.00")], credits: [], vendors, settings: { currency: "EUR" } } as unknown as AppState;
    // Window Sep to Nov against Jun to Aug: history starts in June, so it covers it.
    expect(spendMap(state, "EUR", 3, "vendor", TODAY)!.why).toEqual({ newVendors: "7.00", goneVendors: "0.00", billCount: "10.00", billSize: "53.00" });
  });
  it("with the Home screen's six-month chart", () => {
    const seed0 = createSeedState();
    for (let seed = 1; seed <= 100; seed++) {
      const made = history(seed);
      const state = { ...seed0, invoices: made.invoices.filter((i) => i.currency === "EUR" && i.date <= TODAY), vendors, credits: [], recovery: [], decisions: {} };
      const home = dashboardMetrics(state, auditAll(state)).monthly.reduce((t, m) => t + Math.round(m.total * 100), 0);
      expect(home, `seed ${seed}`).toBe(Math.round(Number(spendMap(state, "EUR", 6, "vendor", TODAY)!.total) * 100));
    }
  });
  it("counts consecutive windows exactly once", () => {
    for (let seed = 1; seed <= 100; seed++) {
      const map = spendMap(history(seed), "EUR", 6, "vendor", TODAY)!;
      if (map.previous === null) continue;
      expect(add([map.previous, map.change!]), `seed ${seed}`).toBe(map.total);
      expect(add(map.rows.map((r) => r.previous!)), `seed ${seed}`).toBe(map.previous);
    }
  });
});

describe("accuracy rules", () => {
  const vendorState = (invoices: Invoice[]) => ({ invoices, credits: [] as AppState["credits"], vendors });
  it("a cancelled credit note takes nothing off, and an unmatched one is reported", () => {
    const bill = inv({ id: "b", total: "100.00" });
    const credit = inv({ id: "c", total: "100.00", isCredit: true, voided: { on: "2026-10-02" } });
    expect(spendMap(vendorState([bill, credit]), "EUR", 0, "vendor", TODAY)!.total).toBe("100.00");
    expect(unmatchedCredits(vendorState([bill, inv({ id: "d", total: "7.00", isCredit: true })]), "EUR")).toEqual({ count: 1, total: "7.00" });
  });
  it("sample bills stop counting once there is a bill of your own", () => {
    expect(spendMap(vendorState([inv({ id: "a" }), inv({ id: "s", source: "demo", total: "999.00" })]), "EUR", 0, "vendor", TODAY)!.total).toBe("1.00");
  });
  it("keeps a re-sent copy out of the cash to keep ready", () => {
    const bill = inv({ id: "a", number: "A-1", total: "50.00", dueDate: "2026-12-01", date: "2026-12-01" });
    expect(cashBuffer([bill, { ...bill, id: "b", createdAt: 2 }], "EUR", TODAY, { delayDays: 3, fee: "0", ratePct: "0" })!.buffer).toBe("50.00");
  });
  it("reports unit price changes exactly, merging repeated lines", () => {
    const line = (quantity: string, unitPrice: string) => ({ id: "l", description: "Energy kWh", quantity, unitPrice, total: "0", kind: "item" as const });
    const moves = priceMoves(vendorState([
      inv({ id: "a", date: "2026-09-01", number: "1", lineItems: [line("100", "0.2400")] }),
      inv({ id: "b", date: "2026-10-01", number: "2", lineItems: [line("100", "0.2600"), line("100", "0.3000")] }),
    ]), "EUR", TODAY);
    expect(moves).toMatchObject([{ firstPrice: "0.24", latestPrice: "0.28", onLatest: "8.00" }]);
    expect(moves[0].changePct).toBeCloseTo(16.6667, 3);
  });
});
