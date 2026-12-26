import { describe, expect, it } from "vitest";
import { balanceDue } from "../bill-ops";
import { quoteDrift, type Quote } from "../recon/reconcile";
import { runRecon } from "../recon";
import type { AppState, Invoice } from "../types";
import { covers, governing } from "./interval";
import { dueOn, ledger } from "./ledger";
import { fromMinor, mulMinor, toMinor } from "./minor";
import { totalProof } from "./total-proof";

const bill = (over: Partial<Invoice> = {}): Invoice => ({ id: "a", vendorId: "v", vendorName: "Acme", number: "A-1", date: "2026-11-01", dueDate: "2026-11-15", currency: "EUR", lineItems: [{ id: "l", description: "Hosting", quantity: "3", unitPrice: "49.00", total: "147.00", kind: "item", taxRate: "21" }], subtotal: "147.00", discounts: "0.00", fees: "0.00", taxAmount: "30.87", total: "177.87", paymentStatus: "unpaid", source: "upload", extraction: "csv", createdAt: 1, ...over });
const state = (invoices: Invoice[], credits: AppState["credits"] = []) => ({ invoices, credits });

describe("minor units", () => {
  it("uses the currency's own decimals and rounds half away from zero", () => {
    expect([toMinor("1.005", "EUR"), toMinor("-1.005", "EUR"), toMinor("120", "JPY"), toMinor("1.2345", "KWD")]).toEqual([BigInt(101), BigInt(-101), BigInt(120), BigInt(1235)]);
    expect([fromMinor(BigInt(-5), "EUR"), fromMinor(BigInt(120), "JPY"), fromMinor(BigInt(1235), "KWD")]).toEqual(["-0.05", "120", "1.235"]);
    expect(mulMinor("3", "0.335", "EUR")).toBe(BigInt(101));
  });
  it("keeps a third decimal on a part payment", () => expect(balanceDue({ total: "1.234", paidAmount: "0.2" })).toBe("1.034"));
});

describe("ledger", () => {
  it("counts a re-sent copy once, on the first one", () => {
    const l = ledger(state([bill(), bill({ id: "b", date: "2026-11-03" })]));
    expect([dueOn(l, { id: "a" }), dueOn(l, { id: "b" })]).toEqual(["177.87", "0"]);
  });
  it("owes nothing on a copy of a paid bill", () => {
    const l = ledger(state([bill({ paymentStatus: "paid" }), bill({ id: "b", date: "2026-11-03" })]));
    expect(l.get("b")!.open).toBe("0.00");
  });
  it("subtracts only credit confirmed as applied, never below zero", () => {
    const note = bill({ id: "c", number: "CN-1", isCredit: true, total: "500.00" });
    const link = { id: "r", creditId: "c", relatedInvoiceId: "a", events: [] };
    expect(ledger(state([bill(), note], [link])).get("a")!.open).toBe("177.87");
    const applied = { ...link, events: [{ id: "e", at: "2026-11-05", kind: "applied" as const, amount: "200.00", invoiceId: "a", text: "" }] };
    expect(ledger(state([bill({ paidAmount: "100.00" }), note], [applied])).get("a")).toMatchObject({ paid: "100.00", credited: "77.87", open: "0.00" });
  });
  it("keeps currencies apart", () => {
    const l = ledger(state([bill(), bill({ id: "u", currency: "USD" })]));
    expect([l.get("a")!.copies, l.get("u")!.copies]).toEqual([1, 1]);
  });
});

describe("total proof", () => {
  it("is empty for a bill that adds up", () => expect(totalProof(bill())).toMatchObject({ gap: "0.00", steps: [] }));
  it("splits the whole gap into causes that add up", () => {
    const p = totalProof(bill({ lineItems: [{ ...bill().lineItems[0], total: "174.00" }], subtotal: "175.00", taxAmount: "40.00", total: "216.00" }))!;
    expect(p.expected).toBe("177.87");
    expect(p.steps.map((s) => s.key)).toEqual(["lines", "subtotal", "tax", "footing"]);
    expect(p.steps.reduce((t, s) => t + toMinor(s.amount, "EUR"), BigInt(0))).toBe(toMinor(p.gap, "EUR"));
  });
  it("does not add tax twice on tax-inclusive prices", () => {
    expect(totalProof(bill({ total: "147.00", subtotal: "121.49", taxAmount: "25.51" }))).toMatchObject({ taxInclusive: true, gap: "0.00" });
  });
  it("counts a fee stated only in the summary as part of an inclusive total", () => {
    expect(totalProof(bill({ fees: "5.00", total: "152.00", taxAmount: "25.51" }))).toMatchObject({ taxInclusive: true, gap: "0.00", steps: [] });
  });
  it("says when tax could not be checked", () => {
    expect(totalProof(bill({ lineItems: [{ ...bill().lineItems[0], taxRate: undefined }] }))!.taxChecked).toBe(false);
  });
});

describe("intervals", () => {
  const q = (id: string, unitPrice: string, validFrom?: string, validTo?: string): Quote => ({ id, vendorId: "v", label: id, match: "hosting", unitPrice, currency: "EUR", validFrom, validTo });
  it("includes both end dates", () => {
    const t = q("x", "1", "2026-11-01", "2026-11-30");
    expect([covers(t, "2026-11-01"), covers(t, "2026-11-30"), covers(t, "2026-12-01")]).toEqual([true, true, false]);
  });
  it("lets the newer term govern, whatever the list order", () => {
    const terms = [q("old", "40"), q("new", "45", "2026-10-01")];
    expect([governing(terms, "2026-11-01")!.id, governing([...terms].reverse(), "2026-11-01")!.id, governing(terms, "2026-09-30")!.id]).toEqual(["new", "new", "old"]);
  });
  it("takes the quote saved last when nothing else separates two", () => expect(governing([q("z", "40"), q("a", "45")], "2026-11-01")!.id).toBe("a"));
  it("keeps two charges that differ only by reference", () => {
    const st = (id: string, ref: string) => ({ id, vendorId: "v", label: `May "${id}"`, currency: "EUR", lines: [{ id: "l1", date: "2026-11-02", ref, description: "Extra", amount: "10.00", kind: "charge" as const }] });
    const r = runRecon({ state: { invoices: [bill()], recovery: [] }, quotes: [], statements: [st("s1", "ZZ-1"), st("s2", "ZZ-2")], holds: [], today: "2026-12-15" });
    expect(r.findings.filter((x) => x.kind === "orphan_charge")).toHaveLength(2);
  });
  it("judges a line against one quote, not every overlapping one", () => {
    const f = quoteDrift(bill(), [q("old", "40"), q("new", "45", "2026-10-01")]);
    expect(f.map((x) => x.amount)).toEqual(["12.00"]);
  });
  it("reports a charge once when two saved statements both list it", () => {
    const st = (id: string) => ({ id, vendorId: "v", label: id, currency: "EUR", lines: [{ id: "l1", date: "2026-11-02", ref: "ZZ-9", description: "Extra", amount: "10.00", kind: "charge" as const }] });
    const r = runRecon({ state: { invoices: [bill()], recovery: [] }, quotes: [], statements: [st("s1"), st("s2")], holds: [], today: "2026-12-15" });
    expect(r.findings.filter((x) => x.kind === "orphan_charge")).toHaveLength(1);
  });
});
