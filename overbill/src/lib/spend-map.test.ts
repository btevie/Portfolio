import { describe, expect, it } from "vitest";
import { spendCurrencies, spendMap, spendMapCsv } from "./spend-map";
import type { AppState, Invoice, Vendor } from "./types";

const inv = (o: Partial<Invoice>): Invoice => ({
  id: "i", vendorId: "a", vendorName: "Acme", number: "", date: "2026-10-01", dueDate: "2026-10-20", currency: "EUR", lineItems: [],
  subtotal: "0.00", discounts: "0.00", fees: "0.00", taxAmount: "0.00", total: "100.00", paymentStatus: "paid", source: "upload", createdAt: 1, ...o,
});
const vendor = (id: string, name: string, category: Vendor["category"]) => ({ id, name, category }) as Vendor;
const state = (invoices: Invoice[]) => ({ invoices, credits: [] as AppState["credits"], vendors: [vendor("a", "Acme", "Telecom"), vendor("b", "=Bolt", "Software")] });
const bills = [
  inv({ id: "1", date: "2026-07-05", total: "100.00" }), inv({ id: "2", date: "2026-08-05", total: "100.00" }),
  inv({ id: "3", date: "2026-10-05", total: "150.00" }), inv({ id: "4", vendorId: "b", vendorName: "=Bolt", date: "2026-11-05", total: "50.00" }),
  inv({ id: "5", date: "2026-11-06", currency: "USD", total: "999.00" }),
];

describe("spendMap", () => {
  it("splits one currency by vendor and compares with the window before", () => {
    const m = spendMap(state(bills), "EUR", 3, "vendor", "2026-12-26")!;
    expect(m).toMatchObject({ from: "2026-09", to: "2026-11", running: false, total: "200.00", previous: null, bills: 2, monthlyAverage: "66.67" });
    expect(m.rows.map((r) => [r.name, r.total, r.share])).toEqual([["Acme", "150.00", 0.75], ["=Bolt", "50.00", 0.25]]);
  });
  it("compares only when history covers the whole window before", () => {
    const earlier = [...bills, inv({ id: "0", date: "2026-06-05", total: "20.00" })];
    const m = spendMap(state(earlier), "EUR", 3, "vendor", "2026-12-26")!;
    expect(m).toMatchObject({ previous: "220.00", change: "-20.00" }); // Jun to Aug is covered because a bill is older than June
    expect(m.movers[0]).toMatchObject({ name: "Acme", change: "-70.00" });
  });
  it("leaves out voided bills, re-sent copies and future dates", () => {
    const m = spendMap(state([inv({ id: "1", number: "A-1" }), inv({ id: "2", number: "A-1", createdAt: 2 }), inv({ id: "3", total: "900.00", voided: { on: "2026-10-02" } }), inv({ id: "4", date: "2027-04-01" })]), "EUR", 0, "category", "2026-12-26")!;
    expect(m.total).toBe("100.00");
    expect(m.rows).toMatchObject([{ name: "Telecom", bills: 1 }]);
  });
  it("lists currencies by use and guards the CSV against formulas", () => {
    expect(spendCurrencies(state(bills), "2026-12-26")).toEqual(["EUR", "USD"]);
    expect(spendMapCsv(spendMap(state(bills), "EUR", 0, "vendor", "2026-12-26")!, "vendor")).toContain("'=Bolt");
    expect(spendMap(state([]), "EUR", 3, "vendor", "2026-12-26")).toBeNull();
  });
});
