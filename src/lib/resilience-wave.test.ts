import { describe, expect, it } from "vitest";
import { compareToHistory } from "./audit/history";
import { DEFAULT_CONFIG } from "./audit/types";
import { baselinePolicy } from "./credits";
import { createSeedState } from "./data/seed";
import { centCheck, evidenceBundleHtml } from "./evidence-bundle";
import { checkLine, denoiseLine, joinWrappedLines } from "./extraction/line-repair";
import { looseRead } from "./extraction/loose";
import { longitudinalSignals, servicePeriod } from "./longitudinal";
import { outlierRows } from "./outliers";
import type { AppState, Invoice, Vendor } from "./types";
import { watchlist } from "./watchlist";

let seq = 0;
function bill(over: Partial<Invoice> & { price?: string; desc?: string } = {}): Invoice {
  const { price = "100.00", desc = "Hosting plan", ...rest } = over;
  const id = `i${++seq}`;
  return { id, vendorId: "v1", vendorName: "Acme Hosting", number: `N-${1000 + seq}`, date: "2026-01-01", dueDate: "2026-01-31", currency: "EUR",
    lineItems: [{ id: `${id}-l1`, description: desc, quantity: "1", unitPrice: price, total: price, kind: "item" }],
    subtotal: price, discounts: "0.00", fees: "0.00", taxAmount: "0.00", total: price, paymentStatus: "unpaid", source: "upload", createdAt: seq, ...rest };
}
const vendor = (over: Partial<Vendor> = {}): Vendor => ({ id: "v1", name: "Acme Hosting", category: "Software", billing: "fixed", monitoring: { enabled: true, notify: true }, ...over });
const state = (over: Partial<AppState>): AppState => ({ ...createSeedState(), invoices: [], vendors: [vendor()], contractRates: [], recovery: [], credits: [], decisions: {}, ...over });
const month = (n: number) => `2026-${String(n).padStart(2, "0")}-01`;

describe("noisy input", () => {
  it("removes punctuation noise without touching digits", () => {
    expect(denoiseLine("| Hosting ........ 45,,00 |")).toBe("Hosting  45,00");
    expect(denoiseLine("Support 12 ,50")).toBe("Support 12,50");
    expect(denoiseLine("Invoice 12-11-2026")).toBe("Invoice 12-11-2026");
  });
  it("joins a wrapped description to its figures but never the vendor line", () => {
    expect(joinWrappedLines(["Acme", "Managed database cluster", "2 x 40,00 80,00"])).toEqual({ lines: ["Acme", "Managed database cluster  2 x 40,00 80,00"], joined: 1 });
    expect(joinWrappedLines(["Acme", "45,00"]).joined).toBe(0);
    const read = looseRead("Acme Hosting\nManaged database cluster\n80,00 EUR\nTotal 80,00 EUR");
    expect(read.lines).toMatchObject([{ description: "Managed database cluster", total: "80.00" }]);
  });
  it("scores a line and proposes repairs", () => {
    const c = checkLine({ description: "Seats", quantity: "3", unitPrice: "10.00", total: "80.00" });
    expect(c.confidence).toBe("low");
    expect(c.fixes).toContainEqual({ field: "total", value: "30.00" });
    expect(c.fixes).toContainEqual({ field: "quantity", value: "8" });
    expect(checkLine({ description: "Seats", quantity: "3", unitPrice: "10", total: "30" }).confidence).toBe("high");
  });
});

describe("regressions found in review", () => {
  it("does not merge two separate numbers or a table header", () => {
    expect(denoiseLine("Unit 4, 25")).toBe("Unit 4, 25");
    expect(denoiseLine("Fee € 12, 50")).toBe("Fee € 12,50");
    expect(joinWrappedLines(["Acme", "Hosting €45", "9,45"]).joined).toBe(0);
    expect(joinWrappedLines(["Acme", "Description Qty Price Total", "2 40,00 80,00"]).joined).toBe(0);
  });
  it("keeps a written quantity and price when the total disagrees", () => {
    const [line] = looseRead("Acme Hosting\nManaged database cluster\n3 x 10,00 80,00\nTotal 80,00 EUR").lines;
    expect(line).toMatchObject({ description: "Managed database cluster", quantity: "3", unitPrice: "10.00", total: "80.00" });
    expect(checkLine(line).confidence).toBe("low");
  });
  it("keeps lines apart that only share a month-like prefix", () => {
    const invoices = [["Support", "50.00"], ["Marketing support", "80.00"], ["Decoder support", "90.00"]].map(([desc, price], n) => bill({ date: month(n + 1), desc, price }));
    expect(longitudinalSignals(state({ invoices }), month(5))).toEqual([]);
    const named = ["January", "February", "March"].map((m, n) => bill({ date: month(n + 1), desc: `Support ${m} 2026`, price: `${100 + n * 5}.00` }));
    expect(longitudinalSignals(state({ invoices: named }), month(5))[0].kind).toBe("creep");
  });
  it("does not explain a wrong total away as tax-inclusive", () => {
    expect(centCheck(bill({ taxAmount: "21.00", total: "110.00" })).totals[2].difference).toBe("-11.00");
    expect(centCheck(bill({ taxAmount: "17.36", total: "100.00", taxRate: "21" })).totals[2].difference).toBe("0.00");
  });
  it("respects snoozes in the new alerts", () => {
    const i = bill({ dueDate: "2026-06-03" });
    expect(watchlist(state({ invoices: [i], snoozes: { [`inv:${i.id}`]: "2026-07-01" } }), "2026-06-01")).toEqual([]);
  });
  it("stays fast on a long history", () => {
    const invoices = Array.from({ length: 5000 }, (_, n) => bill({ date: new Date(Date.UTC(2012, 0, 1 + n)).toISOString().slice(0, 10) }));
    const t = performance.now();
    watchlist(state({ invoices }), "2026-06-01");
    longitudinalSignals(state({ invoices }), "2026-06-01");
    outlierRows(invoices, "v1", "EUR");
    expect(performance.now() - t).toBeLessThan(5000);
  });
});

describe("outliers", () => {
  const bills = [1, 2, 3, 4, 5].map((n) => bill({ date: month(n), price: n === 3 ? "9000.00" : "100.00" }));
  it("marks a spike and lets the person leave it out", () => {
    expect(outlierRows(bills, "v1", "EUR").filter((r) => r.reason).map((r) => r.invoice.id)).toEqual([bills[2].id]);
    const excluded = bills.map((b, n) => (n === 2 ? { ...b, excludeFromHistory: true } : b));
    expect(baselinePolicy({ invoices: excluded, credits: [], decisions: {} }).exclude.has(bills[2].id)).toBe(true);
  });
  it("keeps a spike out of a usage baseline", () => {
    const cur = bill({ date: month(6) });
    const cmp = compareToHistory(cur, { today: month(6), invoices: [...bills, cur], contractRates: [], vendor: vendor({ billing: "variable" }), config: DEFAULT_CONFIG });
    expect(cmp.baseline).toBe("100.00");
  });
});

describe("over time", () => {
  const rising = ["100.00", "102.00", "104.00", "106.00"].map((price, n) => bill({ date: month(n + 1), price }));
  it("adds up slow creep to the cent", () => {
    expect(longitudinalSignals(state({ invoices: rising }), month(5)).find((s) => s.kind === "creep")?.extra).toBe("12.00");
  });
  it("measures a contract cap", () => {
    const s = longitudinalSignals(state({ invoices: rising, vendors: [vendor({ contract: { upliftCapPct: "3" } })] }), month(5));
    expect(s.find((x) => x.kind === "cap_drift")?.extra).toBe("4.00");
  });
  it("warns before a promotion ends and totals what followed", () => {
    const v = vendor({ contract: { tariffs: [{ match: "hosting", currency: "EUR", tiers: [{ price: "110" }], promoPrice: "100", promoEnds: "2026-02-15" }] } });
    expect(longitudinalSignals(state({ vendors: [v] }), "2026-01-20")[0].kind).toBe("promo_ending");
    expect(longitudinalSignals(state({ invoices: rising, vendors: [v] }), month(5)).find((x) => x.kind === "promo_expired")?.extra).toBe("10.00");
  });
  it("finds overlapping periods and cross-account copies", () => {
    expect(servicePeriod("Plan 01-11-2026 - 30-11-2026")).toEqual({ from: "2026-11-01", to: "2026-11-30" });
    const a = bill({ date: "2026-11-01", desc: "Plan 01-11-2026 - 30-11-2026" });
    const b = bill({ date: "2026-11-20", desc: "Plan 15-11-2026 - 14-12-2026", vendorId: "v2", vendorName: "Acme Cloud" });
    expect(longitudinalSignals(state({ invoices: [a, b] }), "2026-12-01").map((s) => s.kind)).toContain("overlap_period");
    const c = bill({ date: "2026-11-02" }), d = bill({ date: "2026-11-03", vendorId: "v2", vendorName: "Acme Cloud" });
    expect(longitudinalSignals(state({ invoices: [c, d] }), "2026-12-01").map((s) => s.kind)).toEqual(["cross_duplicate"]);
  });
});

describe("packet and alerts", () => {
  it("shows exact cent differences and a timeline", () => {
    const i = bill({ total: "100.01" });
    expect(centCheck(i).totals[2].difference).toBe("0.01");
    const html = evidenceBundleHtml({ invoice: i, findings: [], history: [], cases: [] });
    expect(html).toContain("Sums checked to the cent");
    expect(html).toContain("Timeline");
  });
  it("alerts on due bills, old disputes and missing promised money", () => {
    const base = { vendorId: "v1", vendorName: "Acme Hosting", title: "Overcharge", amount: "50.00", currency: "EUR", notes: "", source: "user" as const };
    const s = state({
      invoices: [bill({ dueDate: "2026-06-03" })],
      recovery: [
        { ...base, id: "r1", status: "disputed", createdAt: "2026-01-01", updatedAt: "2026-05-30" },
        { ...base, id: "r2", status: "credit_issued", confirmedAmount: "50.00", followUpDate: "2026-05-01", createdAt: "2026-04-01", updatedAt: "2026-04-01" },
      ],
    });
    expect(watchlist(s, "2026-06-01").map((a) => a.kind).sort()).toEqual(["credit", "due", "reply"]);
  });
});
