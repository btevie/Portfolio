import { describe, expect, it } from "vitest";
import { carriedOwed, plusCarried } from "./carried";
import { cashFlow } from "./insights";
import { createSeedState } from "./data/seed";
import { buildInvoice } from "./extraction/build";
import { parseText } from "./extraction/parsers";
import type { Invoice } from "./types";

const bill = (id: string, date: string, total: string, extra: Partial<Invoice> = {}): Invoice => ({
  id, vendorId: "v", vendorName: "City Fibre", number: id, date, dueDate: date, currency: "EUR", lineItems: [], subtotal: total, discounts: "0.00", fees: "0.00",
  taxAmount: "0.00", total, paymentStatus: "unpaid", createdAt: Date.parse(date), ...extra,
}) as Invoice;
const due = (...bills: Invoice[]) => cashFlow(bills, "2026-12-01")[0]?.total.toFixed(2);

describe("an unpaid balance carried over", () => {
  it("is read beside the total, never as a charge", () => {
    const e = parseText("City Fibre Ltd\nInvoice CF-10\nPrevious balance 40.00\nBroadband 30.00\nTotal due €70.00", "EUR");
    expect(e).toMatchObject({ total: "30.00", carriedDue: "40.00" });
    expect(e.lines.map((l) => l.total)).toEqual(["30.00"]);
  });
  it("is kept on the saved bill", () => {
    const e = parseText("City Fibre Ltd\nInvoice CF-10\nPrevious balance 40.00\nBroadband 30.00\nTotal due €70.00", "EUR");
    expect(buildInvoice({ ...e, lowConfidence: [] }, createSeedState()).invoice).toMatchObject({ total: "30.00", carriedDue: "40.00" });
  });
  it("is owed when the earlier bill is not saved", () => {
    expect(due(bill("b", "2026-11-01", "30.00", { carriedDue: "40.00" }))).toBe("70.00");
  });
  it("is not asked again once the earlier bill has been paid", () => {
    expect(due(bill("a", "2026-10-01", "40.00", { paymentStatus: "paid", paidOn: "2026-11-05" }), bill("b", "2026-11-01", "30.00", { carriedDue: "40.00" }))).toBe("30.00");
  });
  it("is not counted twice when the earlier bill is saved and unpaid", () => {
    expect(due(bill("a", "2026-10-01", "40.00"), bill("b", "2026-11-01", "30.00", { carriedDue: "40.00" }))).toBe("70.00");
  });
  it("adds only the part the saved bill does not cover", () => {
    expect(due(bill("a", "2026-10-01", "25.00"), bill("b", "2026-11-01", "30.00", { carriedDue: "40.00" }))).toBe("70.00");
  });
  it("takes the latest statement only, across a chain", () => {
    const bills = [bill("b", "2026-10-01", "30.00", { carriedDue: "40.00" }), bill("c", "2026-11-01", "20.00", { carriedDue: "70.00" })];
    expect(due(...bills)).toBe("90.00");
    expect([...carriedOwed(bills)]).toEqual([["c", "40.00"]]);
  });
  it("goes away once the carrying bill is paid", () => {
    expect(carriedOwed([bill("b", "2026-11-01", "30.00", { carriedDue: "40.00", paymentStatus: "paid" })]).size).toBe(0);
  });
  it("keeps three-decimal currencies exact", () => {
    expect(plusCarried("1.005", new Map([["x", "0.001"]]), "x")).toBe("1.006");
  });
});
