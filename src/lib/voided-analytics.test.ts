import { describe, expect, it } from "vitest";
import { dueDatesCalendar } from "./calendar";
import { safeToSpend, spendEntries } from "./money/engine";
import { portfolio } from "./portfolio";
import { spendBreakdown } from "./quant/spend";
import type { AppState, Invoice } from "./types";

const inv = (o: Partial<Invoice>): Invoice => ({
  id: "i", vendorId: "v", vendorName: "Acme", number: "1", date: "2026-10-01", dueDate: "2026-10-20", currency: "EUR", lineItems: [],
  subtotal: "0.00", discounts: "0.00", fees: "0.00", taxAmount: "0.00", total: "100.00", paymentStatus: "unpaid", source: "upload", createdAt: 1, ...o,
});
/** A bill replaced by a revised one owes nothing and was never spent, so no total may include it. */
const old = inv({ id: "old", number: "R-1", total: "500.00", voided: { on: "2026-10-05", supersededBy: "new" } });
const fresh = inv({ id: "new", number: "R-2", total: "100.00" });

describe("voided bills stay out of money totals", () => {
  it("calendar reminders", () => {
    const ics = dueDatesCalendar([old, fresh], new Set());
    expect(ics).toContain("Acme R-2");
    expect(ics).not.toContain("Acme R-1");
  });
  it("one reminder for a re-sent copy, held if either copy is flagged", () => {
    const ics = dueDatesCalendar([fresh, { ...fresh, id: "copy", createdAt: 2 }], new Set(["copy"]));
    expect(ics.match(/BEGIN:VEVENT/g)).toHaveLength(1);
    expect(ics).toContain("Review before paying");
  });
  it("safe to spend and budget entries", () => {
    const s = safeToSpend({ asOf: "2026-10-10", currency: "EUR", accounts: [], payday: null, invoices: [old, fresh], subs: [], goals: [] });
    expect(s.billsTotal).toBe("100.00");
    expect(spendEntries({ invoices: [old, fresh], vendors: [], manual: [], rules: [], splits: {}, currency: "EUR" }).map((e) => e.refId)).toEqual(["new"]);
  });
  it("patterns and monthly split", () => {
    const state = { invoices: [old, fresh], credits: [], settings: { currency: "EUR" } } as unknown as AppState;
    expect(portfolio(state)[0].mix.total).toBe("100.00");
    const months = ["2026-08-01", "2026-09-01", "2026-10-01"].map((date, n) => inv({ id: `m${n}`, number: `M${n}`, date }));
    expect(spendBreakdown([...months, old], "EUR")!.months.at(-1)!.total).toBe(10_000);
  });
});
