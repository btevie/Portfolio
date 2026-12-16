import { describe, expect, it } from "vitest";
import type { Invoice } from "../types";
import { runRecon } from "./index";
import { isRoundTotal, medianMinor, payeeRisk, hasPoReference } from "./payee-risk";
import { parseStatement, type Statement, type StatementLine } from "./reconcile";
import { statementIntegrity, statementsIntegrity } from "./statement-integrity";
import { openMinor, unmatchedPayments } from "./unmatched-payments";

let n = 0;
const inv = (o: Partial<Invoice> & { id: string }): Invoice => ({ vendorId: "v1", vendorName: "Northwind", number: `INV-${o.id}`, date: "2026-10-01", dueDate: "2026-10-31", currency: "EUR", lineItems: [], subtotal: "0", discounts: "0", fees: "0", taxAmount: "0", total: "100.00", paymentStatus: "unpaid", source: "upload", createdAt: ++n, ...o }) as Invoice;
const ln = (id: string, kind: StatementLine["kind"], amount: string, o: Partial<StatementLine> = {}): StatementLine => ({ id, date: "2026-10-10", ref: "", description: "", amount, kind, ...o });
const st = (lines: StatementLine[], o: Partial<Statement> = {}): Statement => ({ id: "s1", vendorId: "v1", label: "Oct", currency: "EUR", lines, ...o });

describe("statement balance and unapplied credit", () => {
  it("passes when opening + charges - payments - credits equals closing", () => {
    const s = st([ln("a", "charge", "120.00", { ref: "INV-1" }), ln("b", "payment", "50.00"), ln("c", "credit", "10.00")], { opening: "200.00", closing: "260.00" });
    expect(statementIntegrity(s, [inv({ id: "1", total: "120.00" })]).filter((f) => f.kind === "balance_break")).toEqual([]);
  });
  it("flags a closing balance that does not follow from the rows, in exact minor units", () => {
    const s = st([ln("a", "charge", "0.10", { ref: "INV-1" }), ln("b", "charge", "0.20", { ref: "INV-2" })], { opening: "0.00", closing: "0.31" });
    const f = statementIntegrity(s, []).find((x) => x.kind === "balance_break")!;
    expect(f.expected).toContain("0.30");   // 0.10 + 0.20 is exactly 0.30, never 0.30000000000000004
    expect(f.amount).toBe("0.01");
    expect(f.severity).toBe("medium");
  });
  it("is high severity from 50 units and ignores a statement that prints no balances", () => {
    expect(statementIntegrity(st([ln("a", "charge", "10.00")], { opening: "0", closing: "60.00" }), []).find((x) => x.kind === "balance_break")!.severity).toBe("high");
    expect(statementIntegrity(st([ln("a", "charge", "10.00")]), []).filter((x) => x.kind === "balance_break")).toEqual([]);
  });
  it("checks that a statement opens where the previous one closed", () => {
    const a = st([ln("a", "charge", "10.00", { date: "2026-09-10" })], { id: "s0", label: "Sep", opening: "0", closing: "10.00" });
    const b = st([ln("b", "charge", "5.00")], { opening: "12.00", closing: "17.00" });
    const gap = statementsIntegrity([a, b], []).filter((x) => x.kind === "balance_gap");
    expect(gap).toHaveLength(1);
    expect(gap[0].amount).toBe("2.00");
    expect(statementsIntegrity([a, { ...b, opening: "10.00", closing: "15.00" }], []).filter((x) => x.kind === "balance_gap")).toEqual([]);
  });
  it("surfaces a credit balance left on the statement", () => {
    const f = statementIntegrity(st([ln("a", "payment", "300.00")], { opening: "100.00", closing: "-200.00" }), []).find((x) => x.kind === "unapplied_credit")!;
    expect(f.amount).toBe("200.00");
  });
  it("lists statement charges missing from your records", () => {
    const f = statementIntegrity(st([ln("a", "charge", "75.00", { ref: "INV-77" })]), [inv({ id: "1" })]);
    expect(f.some((x) => x.kind === "orphan_charge" && x.amount === "75.00")).toBe(true);
  });
  it("reads Opening and Closing balance rows when a statement is pasted", () => {
    const r = parseStatement("Date,Ref,Description,Amount\n2026-10-01,,Opening balance,100.00\n2026-10-05,INV-1,Hosting,120.00\n2026-10-31,,Closing balance,220.00");
    expect(r.error).toBeUndefined();
    expect([r.opening, r.closing, r.lines.length]).toEqual(["100.00", "220.00", 1]);
    expect(parseStatement("2026-10-05,INV-1,Hosting,120.00").opening).toBeUndefined();
  });
});

describe("dormant vendors and new payees", () => {
  const book = Array.from({ length: 6 }, (_, i) => inv({ id: `b${i}`, vendorId: `x${i}`, vendorName: `Vendor ${i}`, date: "2026-06-01", total: "100.00", paymentStatus: "paid", lineItems: [{ id: "l", description: "PO 4471 work", quantity: "1", unitPrice: "100.00", total: "100.00", kind: "item" }] }));
  const today = "2026-10-20";
  it("flags a vendor back after a year with an unusual, round, PO-less bill", () => {
    const old = inv({ id: "o1", vendorId: "d1", vendorName: "Dormant BV", date: "2025-06-01", total: "100.00", paymentStatus: "paid" });
    const back = inv({ id: "o2", vendorId: "d1", vendorName: "Dormant BV", date: "2026-10-05", total: "2500.00" });
    const f = payeeRisk([...book, old, back], today);
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({ kind: "dormant_vendor", severity: "high", invoiceId: "o2", amount: "0.00" });
  });
  it("stays quiet for an ordinary gap and for a dormant vendor whose bill looks normal and carries a PO", () => {
    const old = inv({ id: "o1", vendorId: "d1", date: "2026-03-01", total: "100.00", paymentStatus: "paid" });
    expect(payeeRisk([...book, old, inv({ id: "o2", vendorId: "d1", date: "2026-10-05", total: "2500.00" })], today)).toEqual([]);
    const oldYear = inv({ id: "o3", vendorId: "d2", date: "2025-06-01", total: "101.37", paymentStatus: "paid" });
    const ok = inv({ id: "o4", vendorId: "d2", date: "2026-10-05", total: "104.11", lineItems: [{ id: "l", description: "Purchase order PO-8812", quantity: "1", unitPrice: "104.11", total: "104.11", kind: "item" }] });
    expect(payeeRisk([...book, oldYear, ok], today)).toEqual([]);
  });
  it("flags a new payee only with a further signal, and only once there is a book to compare with", () => {
    const fresh = inv({ id: "n1", vendorId: "new", vendorName: "Brand New", date: "2026-10-10", total: "1234.56" });
    const f = payeeRisk([...book, fresh], today);
    expect(f[0]).toMatchObject({ kind: "new_payee_risk", severity: "medium" }); // far above a 100.00 typical bill + no PO
    expect(payeeRisk([fresh], today)).toEqual([]);                                // empty book: nothing to compare
    const withPo = { ...fresh, total: "101.01", lineItems: [{ id: "l", description: "PO #5521", quantity: "1", unitPrice: "101.01", total: "101.01", kind: "item" as const }] };
    expect(payeeRisk([...book, withPo], today)).toEqual([]);
  });
  it("does not flag a bill that is already paid, and runs inside the main reconciliation", () => {
    const paid = inv({ id: "n2", vendorId: "new", date: "2026-10-10", total: "5000.00", paymentStatus: "paid" });
    expect(payeeRisk([...book, paid], today)).toEqual([]);
    const r = runRecon({ state: { invoices: [...book, inv({ id: "n3", vendorId: "new", date: "2026-10-10", total: "5000.00" })], recovery: [] }, quotes: [], statements: [], holds: [], today });
    expect(r.findings.some((x) => x.kind === "new_payee_risk")).toBe(true);
  });
  it("round totals and medians use whole minor units", () => {
    expect(isRoundTotal("5000.00", "EUR")).toBe(true);
    expect(isRoundTotal("5000.01", "EUR")).toBe(false);
    expect(isRoundTotal("450.00", "EUR")).toBe(false);  // under the 500 floor
    expect(isRoundTotal("5000", "JPY")).toBe(true);
    expect(medianMinor([BigInt(10), BigInt(15)])).toBe(BigInt(13)); // 12.5 rounds half up
    expect(hasPoReference(inv({ id: "p", number: "PO-123" }))).toBe(true);
    expect(hasPoReference(inv({ id: "q", number: "INV-9" }))).toBe(false);
  });
});

describe("unmatched and misapplied payments", () => {
  const a = inv({ id: "a", number: "INV-A", total: "120.00" }), b = inv({ id: "b", number: "INV-B", total: "80.00" });
  it("is quiet when the reference and amount both fit an open bill", () => {
    expect(unmatchedPayments([st([ln("p", "payment", "120.00", { ref: "INV-A" })])], [a, b])).toEqual([]);
  });
  it("flags a payment whose reference names one bill but whose amount fits another", () => {
    const f = unmatchedPayments([st([ln("p", "payment", "80.00", { ref: "INV-A" })])], [a, b]);
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({ kind: "payment_misapplied", severity: "high", amount: "80.00" });
    expect(f[0].detail).toContain("INV-B");
  });
  it("suggests the bill when the reference is missing but the amount matches exactly, once", () => {
    const f = unmatchedPayments([st([ln("p", "payment", "80.00")])], [a, b]);
    expect(f[0]).toMatchObject({ kind: "payment_unmatched", severity: "medium", invoiceId: "b" });
  });
  it("flags a payment that equals no open bill, and one applied to a voided bill", () => {
    expect(unmatchedPayments([st([ln("p", "payment", "33.33", { ref: "INV-X" })])], [a, b])[0]).toMatchObject({ kind: "payment_unmatched", amount: "33.33" });
    const v = inv({ id: "v", number: "INV-V", total: "50.00", voided: { on: "2026-10-02" } });
    expect(unmatchedPayments([st([ln("p", "payment", "50.00", { ref: "INV-V" })])], [v])[0]).toMatchObject({ kind: "payment_misapplied", severity: "high" });
  });
  it("accepts a part payment against the named bill and does not offer one bill to two payments", () => {
    expect(unmatchedPayments([st([ln("p", "payment", "20.00", { ref: "INV-A" })])], [a, b])).toEqual([]);
    const f = unmatchedPayments([st([ln("p", "payment", "80.00"), ln("q", "payment", "80.00")])], [a, b]);
    expect(f.map((x) => x.id.split(":")[3]).length).toBe(2);
    expect(f.filter((x) => x.invoiceId === "b")).toHaveLength(1);
  });
  it("catches a bill marked paid that the vendor never shows, but allows for posting lag", () => {
    const paid = inv({ id: "c", number: "INV-C", total: "60.00", paymentStatus: "paid", paidOn: "2026-10-03" });
    const s = st([ln("x", "charge", "60.00", { ref: "INV-C", date: "2026-10-01" }), ln("y", "charge", "5.00", { ref: "INV-Z", date: "2026-10-31" })]);
    expect(unmatchedPayments([s], [paid])[0]).toMatchObject({ kind: "payment_unmatched", severity: "high", amount: "60.00" });
    expect(unmatchedPayments([s], [{ ...paid, paidOn: "2026-10-29" }])).toEqual([]);          // inside the 5-day lag at the end
    expect(unmatchedPayments([{ ...s, lines: [...s.lines, ln("z", "payment", "60.00", { date: "2026-10-05" })] }], [paid])).toEqual([]);
  });
  it("counts open amounts in minor units", () => {
    expect(openMinor(inv({ id: "m", total: "100.10", paidAmount: "0.05" }))).toBe(BigInt(10005));
    expect(openMinor(inv({ id: "m2", paymentStatus: "paid" }))).toBe(BigInt(0));
  });
});
