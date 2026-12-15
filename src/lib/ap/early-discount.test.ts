import { describe, expect, it } from "vitest";
import type { Invoice } from "../types";
import { parseDiscountText, planTiming } from "./discount-timing";
import { basisPoints, daysLeftText, discountOpportunities, discountOpportunity, fromMinor, savingsByCurrency, shareOf, toMinor } from "./early-discount";

let n = 0;
const inv = (o: Partial<Invoice> & { terms?: string } = {}): Invoice => {
  n++;
  const { terms, ...rest } = o;
  return {
    id: `d${n}`, vendorId: "v", vendorName: "Acme BV", number: `D-${n}`, date: "2026-12-01", dueDate: "2026-12-31", currency: "EUR",
    lineItems: [{ id: `l${n}`, description: "Hosting", quantity: "1", unitPrice: "1234.56", total: "1234.56", kind: "item" }],
    subtotal: "1234.56", discounts: "0.00", fees: "0.00", taxAmount: "0.00", total: "1234.56", paymentStatus: "unpaid", source: "upload", createdAt: n,
    ...(terms ? { paymentTerms: terms } : {}), ...rest,
  };
};

describe("integer minor-unit helpers", () => {
  it("converts amounts without floats", () => {
    expect(toMinor("12.34")).toBe(1234);
    expect(toMinor("0.1")).toBe(10);
    expect(toMinor("1234.565")).toBe(123457); // half up on the third decimal (KWD-style amounts)
    expect(toMinor("-1")).toBeNull();
    expect(toMinor("1e9")).toBeNull();
    expect(toMinor("999999999999.99")).toBe(99999999999999);
    expect(fromMinor(5)).toBe("0.05");
    expect(fromMinor(123456)).toBe("1234.56");
  });
  it("turns percentages into basis points and takes exact shares, half up", () => {
    expect(basisPoints("2")).toBe(200);
    expect(basisPoints("1.5")).toBe(150);
    expect(basisPoints("0.25")).toBe(25);
    expect(basisPoints("2.555")).toBeNull();
    expect(shareOf(123456, 200)).toBe(2469); // 2469.12
    expect(shareOf(1025, 200)).toBe(21); // 20.5 rounds up
    expect(shareOf(99999999999999, 2500)).toBe(25000000000000); // the product is above 2^53: BigInt keeps it exact
  });
});

describe("reading early-payment terms", () => {
  it.each([
    ["2/10 net 30", "2", 10, 30], ["2/10, n/30", "2", 10, 30], ["2%/10 net 30", "2", 10, 30], ["1.5/15 net 45", "1.5", 15, 45],
    ["2% 10 days, net 30", "2", 10, 30], ["2% 10, net 30", "2", 10, 30],
  ])("%s", (text, pct, days, net) => expect(parseDiscountText(text)).toMatchObject({ pct, days, netDays: net }));
  it.each([
    ["2% discount if paid within 10 days", "2", 10], ["Skonto 2% bei Zahlung innerhalb von 10 Tagen", "2", 10], ["3 % korting binnen 14 dagen", "3", 14],
    ["Within 10 days 2% discount, otherwise net 30", "2", 10],
  ])("%s", (text, pct, days) => expect(parseDiscountText(text)).toMatchObject({ pct, days }));
  it("does not read a late fee or a plain due date as a discount", () => {
    expect(parseDiscountText("Payment due within 30 days. Late fee 1.5% per month")).toBeUndefined();
    expect(parseDiscountText("Net 30")).toBeUndefined();
    expect(parseDiscountText("2% VAT")).toBeUndefined();
  });
});

describe("discount opportunities", () => {
  const today = "2026-12-05";
  it("finds the cutoff, the exact saving and what to pay", () => {
    const o = discountOpportunity(inv({ terms: "2/10 net 30" }), today)!;
    expect(o).toMatchObject({ pct: "2", basisPoints: 200, baseMinor: 123456, savingsMinor: 2469, payMinor: 120987, cutoff: "2026-12-11", daysLeft: 6, netDue: "2026-12-31", status: "open" });
  });
  it("agrees with the existing payment-timing plan to the cent", () => {
    const i = inv({ terms: "2/10 net 30" });
    expect(fromMinor(discountOpportunity(i, today)!.savingsMinor)).toBe(planTiming(i, today)!.savings);
  });
  it("counts the cutoff day itself as open and the next day as ended", () => {
    expect(discountOpportunity(inv({ terms: "2/10 net 30" }), "2026-12-11")).toMatchObject({ status: "open", daysLeft: 0 });
    expect(discountOpportunity(inv({ terms: "2/10 net 30" }), "2026-12-12")).toMatchObject({ status: "expired", daysLeft: -1 });
  });
  it("takes the discount on the part left to pay, not on a disputed part", () => {
    const o = discountOpportunity(inv({ terms: "2/10 net 30", paidAmount: "234.56" }), today, { disputedByInvoice: { } })!;
    expect(o.baseMinor).toBe(100000);
    expect(o.savingsMinor).toBe(2000);
    const i = inv({ terms: "2/10 net 30" });
    const d = discountOpportunity(i, today, { disputedByInvoice: { [i.id]: "34.56" } })!;
    expect(d).toMatchObject({ baseMinor: 120000, disputedMinor: 3456, savingsMinor: 2400 });
  });
  it("skips paid bills, credits, bills with no stated terms and 'discounts' that pay no earlier", () => {
    expect(discountOpportunity(inv({ terms: "2/10 net 30", paymentStatus: "paid" }), today)).toBeNull();
    expect(discountOpportunity(inv({ terms: "2/10 net 30", isCredit: true }), today)).toBeNull();
    expect(discountOpportunity(inv(), today)).toBeNull();
    expect(discountOpportunity(inv({ terms: "2/30 net 30" }), today)).toBeNull();
    expect(discountOpportunity(inv({ terms: "40/10 net 30" }), today)).toBeNull();
  });
  it("reads terms printed on a line when the bill carries no separate terms field", () => {
    const i = inv();
    i.lineItems.push({ id: "t", description: "Terms: 1.5/10 net 30", quantity: "1", unitPrice: "0.00", total: "0.00", kind: "item" });
    expect(discountOpportunity(i, today)).toMatchObject({ basisPoints: 150, savingsMinor: 1852 });
  });
  it("lists the soonest cutoff first, can limit to a window and show what was just missed", () => {
    const a = inv({ terms: "2/10 net 30" }), b = inv({ terms: "2/20 net 30" }), c = inv({ terms: "2/2 net 30" }), far = inv({ terms: "2/25 net 60" });
    expect(discountOpportunities([a, b, c, far], today).map((r) => r.invoiceId)).toEqual([a.id, b.id, far.id]);
    expect(discountOpportunities([a, b, far], today, { withinDays: 10 }).map((r) => r.invoiceId)).toEqual([a.id]);
    expect(discountOpportunities([a, c], today, { missedDays: 5 }).map((r) => r.invoiceId)).toEqual([c.id, a.id]);
  });
  it("totals savings per currency without mixing them", () => {
    const rows = discountOpportunities([inv({ terms: "2/10 net 30" }), inv({ terms: "2/10 net 30", currency: "USD" }), inv({ terms: "2/10 net 30" })], today);
    expect(savingsByCurrency(rows)).toEqual({ EUR: 4938, USD: 2469 });
  });
  it("words the days left", () => {
    expect([3, 1, 0, -1, -4].map(daysLeftText)).toEqual(["3 days left", "ends tomorrow", "ends today", "ended 1 day ago", "ended 4 days ago"]);
  });
});
