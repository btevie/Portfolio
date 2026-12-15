import { describe, expect, it } from "vitest";
import { D } from "../audit/money";
import type { Invoice } from "../types";
import { settle, settlementFindings, type Payment } from "./settlement";

let n = 0;
const bill = (id: string, total: string, o: Partial<Invoice> = {}): Invoice => ({ id, vendorId: "v1", vendorName: "Northwind", number: `INV-${id}`, date: "2026-10-01", dueDate: `2026-10-${String(10 + (n++ % 15)).padStart(2, "0")}`, currency: "EUR",
  lineItems: [], subtotal: total, discounts: "0", fees: "0", taxAmount: "0", total, paymentStatus: "unpaid", source: "upload", createdAt: n, ...o }) as Invoice;
const pay = (id: string, amount: string, o: Partial<Payment> = {}): Payment => ({ id, vendorId: "v1", currency: "EUR", date: "2026-11-01", amount, ...o });
const one = (s: ReturnType<typeof settle>, id: string) => s.bills.find((b) => b.invoiceId === id)!;

describe("one payment, several bills", () => {
  const bills = [bill("a", "100.00"), bill("b", "250.50"), bill("c", "49.50")];
  it("splits a payment across the invoices it names, in the order named", () => {
    const s = settle({ invoices: bills, payments: [pay("p1", "400.00", { refs: ["INV-b", "INV-a", "INV-c"] })] });
    expect(s.payments[0]).toMatchObject({ class: "exact", allocated: "400.00", unallocated: "0.00", invoiceIds: ["b", "a", "c"] });
    expect(s.allocations.map((a) => [a.invoiceId, a.amount])).toEqual([["b", "250.50"], ["a", "100.00"], ["c", "49.50"]]);
    expect(s.bills.every((b) => b.status === "settled")).toBe(true);
  });
  it("allocations always add up to the payment to the cent", () => {
    const s = settle({ invoices: bills, payments: [pay("p1", "300.10", { refs: ["INV-a", "INV-b"] })] });
    const total = s.allocations.reduce((a, x) => a + Math.round(Number(x.amount) * 100), 0);
    expect(total).toBe(30010);
    expect(one(s, "a").status).toBe("settled");
    expect(one(s, "b")).toMatchObject({ status: "partial", remaining: "50.40" });
  });
  it("matches with no reference only when exactly one set of bills adds up", () => {
    const s = settle({ invoices: bills, payments: [pay("p1", "300.00")] });
    expect(s.payments[0]).toMatchObject({ class: "exact", inferred: true });
    expect([...s.payments[0].invoiceIds].sort()).toEqual(["b", "c"]); // 250.50 + 49.50
  });
  it("leaves an ambiguous payment unallocated rather than guessing", () => {
    const twins = [bill("x", "100.00"), bill("y", "100.00")];
    const s = settle({ invoices: twins, payments: [pay("p1", "100.00")] });
    expect(s.payments[0]).toMatchObject({ class: "ambiguous", allocated: "0.00", unallocated: "100.00" });
    expect(s.allocations).toEqual([]);
    expect(s.bills.map((b) => b.status)).toEqual(["unpaid", "unpaid"]);
  });
  it("does not take bills from another vendor or currency", () => {
    const s = settle({ invoices: [bill("o", "100.00", { vendorId: "v2" }), bill("u", "100.00", { currency: "USD" })], payments: [pay("p1", "100.00", { refs: ["INV-o", "INV-u"] })] });
    expect(s.payments[0].class).toBe("unmatched");
  });
  it("reports money beyond what the named bills need as an overpayment", () => {
    const s = settle({ invoices: bills, payments: [pay("p1", "120.00", { refs: ["INV-a"] })] });
    expect(s.payments[0]).toMatchObject({ class: "overpayment", unallocated: "20.00" });
    expect(settlementFindings(s, bills, [pay("p1", "120.00", { refs: ["INV-a"] })])[0]).toMatchObject({ kind: "payment_mismatch", amount: "20.00" });
  });
});

describe("partial and instalment payments", () => {
  const b = bill("a", "300.00");
  it("accumulates instalments, oldest first, until the bill is settled", () => {
    const s = settle({ invoices: [b], payments: [pay("p2", "100.00", { date: "2026-12-01", refs: ["INV-a"] }), pay("p1", "100.00", { date: "2026-11-01", refs: ["INV-a"] }), pay("p3", "100.00", { date: "2027-01-01", refs: ["INV-a"] })] });
    expect(one(s, "a")).toMatchObject({ status: "settled", applied: "300.00", remaining: "0.00", payments: 3 });
    expect(one(s, "a").installments.map((i) => i.paymentId)).toEqual(["p1", "p2", "p3"]);
  });
  it("a short payment on an unpaid bill is an instalment, not an error", () => {
    const s = settle({ invoices: [b], payments: [pay("p1", "100.00", { refs: ["INV-a"] })] });
    expect(s.payments[0].class).toBe("partial");
    expect(one(s, "a")).toMatchObject({ status: "partial", remaining: "200.00" });
    expect(settlementFindings(s, [b], [pay("p1", "100.00")])).toEqual([]);
  });
  it("a payment on a bill your records call paid but that falls short is an underpayment", () => {
    const paid = bill("a", "300.00", { paymentStatus: "paid" });
    const s = settle({ invoices: [paid], payments: [pay("p1", "250.00", { refs: ["INV-a"] })] });
    expect(s.payments[0]).toMatchObject({ class: "underpayment", shortfall: "50.00" });
    expect(settlementFindings(s, [paid], [pay("p1", "250.00")])[0]).toMatchObject({ amount: "50.00" });
  });
  it("credits lower what is due before payments are applied", () => {
    const s = settle({ invoices: [b], credited: new Map([["a", D("40.00")]]), payments: [pay("p1", "260.00", { refs: ["INV-a"] })] });
    expect(one(s, "a")).toMatchObject({ due: "260.00", status: "settled" });
  });
  it("is deterministic: the same inputs in another order give the same result", () => {
    const ps = [pay("p1", "50.00", { refs: ["INV-a"] }), pay("p2", "60.00", { refs: ["INV-a"] })];
    expect(settle({ invoices: [b], payments: ps })).toEqual(settle({ invoices: [b], payments: [...ps].reverse() }));
  });
});

describe("fee-netted settlement", () => {
  const b = bill("a", "1000.00");
  const rule = { pct: "2.9", fixed: "0.30" }; // allows 29.30
  it("accepts a stated fee as the reason for the shortfall and settles the bill", () => {
    const s = settle({ invoices: [b], feeRule: rule, payments: [pay("p1", "970.70", { fee: "29.30", refs: ["INV-a"] })] });
    expect(s.payments[0]).toMatchObject({ class: "fee_netted", fee: "29.30", shortfall: "0.00" });
    expect(one(s, "a")).toMatchObject({ status: "settled", applied: "970.70", fee: "29.30" });
    expect(settlementFindings(s, [b], [])).toEqual([]);
  });
  it("accepts an unstated shortfall only when it is within the fee rule", () => {
    const s = settle({ invoices: [b], feeRule: rule, payments: [pay("p1", "975.00", { refs: ["INV-a"] })] });
    expect(s.payments[0]).toMatchObject({ class: "fee_netted", fee: "25.00" });
    expect(one(s, "a").status).toBe("settled");
  });
  it("flags a fee above the rule as a possible overcharge, for the excess only", () => {
    const s = settle({ invoices: [b], feeRule: rule, payments: [pay("p1", "950.00", { fee: "50.00", refs: ["INV-a"] })] });
    expect(s.payments[0]).toMatchObject({ class: "fee_excess", excessFee: "20.70" });
    expect(settlementFindings(s, [b], [pay("p1", "950.00", { fee: "50.00" })])[0]).toMatchObject({ amount: "20.70", title: "Fee above what you allowed" });
  });
  it("treats a shortfall beyond the rule as partial, not as a fee", () => {
    const s = settle({ invoices: [b], feeRule: rule, payments: [pay("p1", "900.00", { refs: ["INV-a"] })] });
    expect(s.payments[0]).toMatchObject({ class: "partial", fee: "0.00" });
    expect(one(s, "a")).toMatchObject({ status: "partial", remaining: "100.00" });
  });
  it("with no fee rule nothing unstated is excused, and a stated fee is marked unchecked", () => {
    expect(settle({ invoices: [b], payments: [pay("p1", "975.00", { refs: ["INV-a"] })] }).payments[0].class).toBe("partial");
    const stated = settle({ invoices: [b], payments: [pay("p1", "975.00", { fee: "25.00", refs: ["INV-a"] })] }).payments[0];
    expect(stated.class).toBe("fee_netted");
    expect(stated.note).toMatch(/not checked/);
  });
  it("matches a fee-netted payment with no reference to the one bill it falls short of", () => {
    const s = settle({ invoices: [b, bill("z", "5000.00")], feeRule: rule, payments: [pay("p1", "975.00")] });
    expect(s.payments[0]).toMatchObject({ class: "fee_netted", invoiceIds: ["a"], inferred: true });
  });
  it("keeps three-decimal currencies exact", () => {
    const k = bill("k", "10.005", { currency: "KWD" });
    const s = settle({ invoices: [k], payments: [pay("p1", "10.005", { currency: "KWD", refs: ["INV-k"] })] });
    expect(one(s, "k")).toMatchObject({ applied: "10.005", status: "settled" });
  });
  it("ignores a voided bill", () => {
    const v = bill("v", "100.00", { voided: { on: "2026-10-20" } });
    expect(settle({ invoices: [v], payments: [pay("p1", "100.00", { refs: ["INV-v"] })] }).payments[0].class).toBe("unmatched");
  });
});

describe("surplus", () => {
  it("marks the bill overpaid and records how much", () => {
    const b = bill("a", "100.00");
    const s = settle({ invoices: [b], payments: [pay("p1", "120.00", { refs: ["INV-a"] })] });
    expect(s.bills[0]).toMatchObject({ status: "overpaid", overpaid: "20.00", remaining: "0.00" });
  });
});

describe("a fee that does not explain the gap", () => {
  it("is a partial payment, not fee-netted, when the bill is still short", () => {
    const s = settle({ invoices: [bill("a", "1000.00")], payments: [pay("p1", "500.00", { fee: "10.00", refs: ["INV-a"] })] });
    expect(s.payments[0]).toMatchObject({ class: "partial", shortfall: "490.00" });
    expect(s.payments[0].note).toMatch(/does not explain/);
  });
  it("findings skip a payment the caller did not pass in instead of crashing", () => {
    const b = bill("a", "100.00");
    const s = settle({ invoices: [b], payments: [pay("p1", "130.00", { refs: ["INV-a"] })] });
    expect(settlementFindings(s, [b], [])).toEqual([]);
  });
});
