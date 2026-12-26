import { describe, expect, it } from "vitest";
import { auditInvoice, configFromSettings } from "./engine";
import { holdOf } from "./reconcile-gate";
import type { Invoice } from "../types";

const bill = (over: Partial<Invoice> = {}): Invoice => ({
  id: "i1", vendorId: "v1", vendorName: "Acme", number: "A-1", date: "2026-03-01", dueDate: "2026-03-31", currency: "EUR",
  lineItems: [{ id: "l1", description: "Hosting", quantity: "1", unitPrice: "100.00", total: "100.00", kind: "item" }],
  subtotal: "100.00", discounts: "0.00", fees: "0.00", taxAmount: "21.00", taxRate: "21", total: "121.00",
  paymentStatus: "unpaid", source: "upload", extraction: "pdf", createdAt: 1, ...over,
});
const priced = (n: number, price: string, total: string, tax: string, over: Partial<Invoice> = {}) => bill({
  id: `i${n}`, number: `A-${n}`, date: `2026-0${n}-01`, createdAt: n, lineItems: [{ id: "l1", description: "Hosting", quantity: "1", unitPrice: price, total: price, kind: "item" }], subtotal: price, taxAmount: tax, total, ...over,
});
const audit = (inv: Invoice, all: Invoice[]) => auditInvoice(inv, { today: "2026-06-02", invoices: all, contractRates: [], config: configFromSettings({ sensitivity: "balanced", disabledRules: [] }) });
const fields = (i: Invoice) => holdOf(i)?.fields.map((f) => f.field) ?? [];

describe("the verified gate names the field", () => {
  it("lets a clean bill through", () => expect(holdOf(bill())).toBeNull());
  it.each(["05/04/2026", "", "2026-02-30"])("holds the unreadable date %j, and a confirmation cannot release it", (date) => {
    const i = bill({ date, figuresConfirmed: "12100:12100" });
    expect(fields(i)).toEqual(["date"]);
    expect(holdOf(i)!.confirmable).toBe(false);
  });
  it("holds a photo line whose unit price does not give its total, though the total adds up", () => {
    const i = bill({ extraction: "ocr", ocrConfidence: 95, lineItems: [{ id: "l1", description: "Hosting", quantity: "1", unitPrice: "700.00", total: "100.00", kind: "item" }] });
    expect(fields(i)).toEqual(["line:l1"]);
    expect(holdOf({ ...i, figuresConfirmed: holdOf(i)!.residual!.stamp })).toBeNull();
  });
  it("holds a PDF line whose unit price does not give its total", () => {
    const i = bill({ lineItems: [{ id: "l1", description: "Hosting", quantity: "1", unitPrice: "700.00", total: "100.00", kind: "item" }] });
    expect(fields(i)).toEqual(["line:l1"]);
    expect(holdOf({ ...i, figuresConfirmed: holdOf(i)!.residual!.stamp })).toBeNull();
  });
  it("holds a total with no lines behind it, and a field nobody checked", () => {
    expect(fields(bill({ lineItems: [] }))).toEqual(["lines"]);
    expect(fields(bill({ unconfirmedFields: ["total"] }))).toEqual(["total"]);
  });
  it("says which field in the finding", () => {
    const r = audit(bill({ date: "05/04/2026" }), [bill({ date: "05/04/2026" })]);
    expect(r.findings.some((f) => f.title === "Needs quick review: check Invoice date")).toBe(true);
    expect(r.classification).toBe("REVIEW_NEEDED");
  });
});

describe("an unverified number cannot make a verdict on another bill", () => {
  const good = [priced(1, "100.00", "121.00", "21.00"), priced(2, "100.00", "121.00", "21.00")];
  const now = priced(4, "100.00", "121.00", "21.00");
  const misread = priced(3, "10.00", "121.00", "21.00"); // a lost digit: the bill does not add up
  it("leaves a held bill out of the price baseline", () => {
    expect(holdOf(misread)).not.toBeNull();
    const r = audit(now, [...good, misread, now]);
    expect(r.findings.filter((f) => f.ruleId === "price_history" && !f.informational)).toEqual([]);
    expect(r.comparison.sampleSize).toBe(2);
  });
  it("still sees a second copy of a held bill", () => {
    const first = priced(3, "100.00", "130.00", "21.00", { number: "D-9" });
    const again = priced(3, "100.00", "130.00", "21.00", { id: "i9", number: "D-9", createdAt: 9, figuresConfirmed: "13000:12100" });
    expect(audit(again, [first, again]).findings.some((f) => f.ruleId === "duplicate_invoice")).toBe(true);
  });
});
