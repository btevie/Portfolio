import { describe, expect, it } from "vitest";
import { createSeedState } from "./data/seed";
import { auditAll } from "./data/selectors";
import { canDismissCase, casesCsv, invoicesCsv, openFindingIds, payableChanges } from "./bulk";
import { formatBytes, scrub, storageUsage } from "./diagnostics";
import { followUpState } from "./follow-up";
import { fmtDate } from "./format";
import { inPeriod, overMinimum } from "./list-filters";
import { localISODate, normalizeAmountInput, normalizeDateInput } from "./parse-guards";
import { addView, MAX_VIEWS, parseViews, sameFilters, type SavedView } from "./saved-views";

describe("input guards", () => {
  it.each([["12.5", "12.5"], ["1.250", "1.250"], [" € 1.234,50 ", "1234.50"], ["1,234.50 EUR", "1234.50"], ["12,5", "12.5"], ["0,125", "0.125"], ["1 234,00", "1234.00"], ["​99", "99"]])("reads %j", (raw, out) => { expect(normalizeAmountInput(raw)).toBe(out); });
  it.each(["", "-5", "1,250", "12 50", "abc12", "12abc", "1e5", "NaN", "Infinity", "0x10", "1.2.3,4,5", "1234567890123"])("refuses %j", (raw) => { expect(normalizeAmountInput(raw)).toBeNull(); });
  it("keeps the written day and refuses impossible dates", () => {
    expect(normalizeDateInput(" 2026-03-01T23:30:00-05:00 ")).toBe("2026-03-01");
    for (const bad of ["2026-02-30", "2026-13-01", "0002-01-01", "tomorrow", ""]) expect(normalizeDateInput(bad)).toBeNull();
    expect(localISODate(new Date(2026, 0, 1, 0, 5))).toBe("2026-01-01");
    expect(localISODate(new Date("nope"))).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(fmtDate("2026-02-30")).toBe("2026-02-30");
  });
});

describe("views and filters", () => {
  const v = (name: string, id = name): SavedView => ({ id, scope: "invoices", name, filters: { pay: "unpaid" } });
  it("replaces by name, caps the count and drops junk", () => {
    expect(addView([v("A", "1")], v("a", "2"))).toEqual([v("a", "2")]);
    expect(typeof addView(Array.from({ length: MAX_VIEWS }, (_, i) => v(`n${i}`)), v("more"))).toBe("string");
    expect(typeof addView([], v("  "))).toBe("string");
    expect(parseViews("{bad")).toEqual([]);
    expect(parseViews(JSON.stringify([v("ok"), { id: 1 }, { ...v("x"), filters: { a: 2 } }]))).toHaveLength(1);
    expect(sameFilters({ a: "", b: "1" }, { b: "1" })).toBe(true);
  });
  it("filters by period and by amount within one currency", () => {
    expect(inPeriod("2026-10-01", "quarter", "2026-12-05")).toBe(true);
    expect(inPeriod("2026-09-30", "quarter", "2026-12-05")).toBe(false);
    expect(inPeriod("2025-12-05", "month", "2026-12-05")).toBe(false);
    expect(inPeriod("garbage", "year", "2026-12-05")).toBe(false);
    expect(overMinimum({ total: "100.01", currency: "EUR" }, "100", "EUR")).toBe(true);
    expect(overMinimum({ total: "100.00", currency: "EUR" }, "100", "EUR")).toBe(false);
    expect(overMinimum({ total: "500", currency: "USD" }, "100", "EUR")).toBe(false);
  });
});

describe("follow-ups and batches", () => {
  it("classifies a follow-up date", () => {
    const at = (followUpDate: string, status: "disputed" | "recovered" = "disputed") => followUpState({ status, followUpDate }, "2026-12-05");
    expect(at("2026-12-01")).toMatchObject({ tone: "overdue", days: 4 });
    expect(at("2026-12-05")?.tone).toBe("today");
    expect(at("2026-12-09")?.tone).toBe("upcoming");
    expect(at("2026-12-01", "recovered")).toBeNull();
    expect(at("junk")).toBeNull();
  });
  it("only touches eligible rows and exports safe CSV", () => {
    const s = createSeedState(), all = new Set(s.invoices.map((i) => i.id));
    expect(payableChanges(s.invoices, all, "paid").every((id) => s.invoices.find((i) => i.id === id)!.paymentStatus !== "paid")).toBe(true);
    expect(openFindingIds(s, auditAll(s), all).length).toBeGreaterThan(0);
    expect(openFindingIds(s, auditAll(s), new Set())).toEqual([]);
    expect(canDismissCase({ ...s.recovery[0], status: "credit_issued" })).toBe(false);
    expect(invoicesCsv([{ ...s.invoices[0], vendorName: "=HYPERLINK(1)" }])).toContain("'=HYPERLINK");
    expect(casesCsv([]).split("\r\n")).toHaveLength(1);
  });
});

describe("diagnostics", () => {
  it("measures only Overbill keys and scrubs messages", () => {
    const m: Record<string, string> = { "overbill:v1": "abcd", other: "x" }, keys = Object.keys(m);
    expect(storageUsage({ length: 2, key: (n) => keys[n], getItem: (k) => m[k] })).toEqual([{ key: "overbill:v1", bytes: 30 }]);
    expect(scrub('Bad "Acme Hosting" a@b.com 123456789')).toBe('Bad "…" [email] [number]');
    expect(formatBytes(2048)).toBe("2.0 KB");
  });
});
