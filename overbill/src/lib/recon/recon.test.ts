import { describe, expect, it } from "vitest";
import type { Invoice, InvoiceLineItem, RecoveryRecord } from "../types";
import { disputeWindows, lateFeeInDispute } from "./guards";
import { holdStatus, recoverySnapshot, type RateHold } from "./hold";
import { runRecon } from "./index";
import { parseStatement, quoteDrift, reconcileStatement, type Quote } from "./reconcile";
import { billingWindow, unitScale } from "./scale";
import { washCredits } from "./guards";

const line = (id: string, description: string, quantity: string, unitPrice: string, total?: string, o: Partial<InvoiceLineItem> = {}): InvoiceLineItem => ({ id, description, quantity, unitPrice, total: total ?? (Number(quantity) * Number(unitPrice)).toFixed(2), kind: "item", ...o });
let n = 0;
const inv = (o: Partial<Invoice> & { id: string }): Invoice => ({ vendorId: "v1", vendorName: "Northwind", number: `INV-${o.id}`, date: "2026-10-01", dueDate: "2026-10-31", currency: "EUR", lineItems: [], subtotal: "0", discounts: "0", fees: "0", taxAmount: "0", total: "0.00", paymentStatus: "unpaid", source: "upload", createdAt: ++n, ...o }) as Invoice;
const bill = (id: string, date: string, lines: InvoiceLineItem[], o: Partial<Invoice> = {}) => inv({ id, date, lineItems: lines, total: lines.reduce((a, l) => a + Number(l.total), 0).toFixed(2), ...o });
const rec = (o: Partial<RecoveryRecord> = {}): RecoveryRecord => ({ id: "r1", vendorId: "v1", vendorName: "Northwind", title: "t", amount: "50.00", currency: "EUR", status: "disputed", notes: "", createdAt: "2026-09-01", updatedAt: "2026-09-01", source: "user", ...o }) as RecoveryRecord;

describe("quote-to-invoice drift", () => {
  const q: Quote = { id: "q1", vendorId: "v1", label: "Hosting quote", match: "hosting", unitPrice: "100.00", qty: "10", currency: "EUR" };
  it("splits the overrun exactly into rate and quantity", () => {
    const b = bill("1", "2026-10-01", [line("a", "Hosting plan", "12", "110.00")]);
    const f = quoteDrift(b, [q]);
    const rate = f.find((x) => x.kind === "quote_rate_drift")!, qty = f.find((x) => x.kind === "quote_qty_drift")!;
    expect(rate.amount).toBe("120.00");                     // (110 - 100) x 12
    expect(qty.amount).toBe("200.00");                      // 2 extra units x 100
    expect(Number(rate.amount) + Number(qty.amount)).toBe(12 * 110 - 10 * 100);
  });
  it("stays quiet on the agreed price and quantity, under-use, other vendors, other currencies and outside the validity window", () => {
    expect(quoteDrift(bill("2", "2026-10-01", [line("a", "Hosting plan", "10", "100.00")]), [q])).toEqual([]);
    expect(quoteDrift(bill("3", "2026-10-01", [line("a", "Hosting plan", "8", "100.00")]), [q])).toEqual([]);
    expect(quoteDrift(bill("4", "2026-10-01", [line("a", "Hosting plan", "10", "120.00")], { vendorId: "v2" }), [q])).toEqual([]);
    expect(quoteDrift(bill("5", "2026-10-01", [line("a", "Hosting plan", "10", "120.00")], { currency: "USD" }), [q])).toEqual([]);
    expect(quoteDrift(bill("6", "2027-03-01", [line("a", "Hosting plan", "10", "120.00")]), [{ ...q, validTo: "2026-12-31" }])).toEqual([]);
  });
  it("prices several lines of one item together", () => {
    const b = bill("7", "2026-10-01", [line("a", "Hosting plan A", "5", "105.00"), line("b", "Hosting plan B", "5", "105.00")]);
    expect(quoteDrift(b, [q]).map((x) => [x.kind, x.amount])).toEqual([["quote_rate_drift", "50.00"]]);
  });
});

describe("statement-to-invoice reconciliation", () => {
  const b1 = bill("1", "2026-10-05", [line("a", "Hosting", "1", "120.00")], { number: "INV-1001" });
  const b2 = bill("2", "2026-10-12", [line("a", "Support", "1", "80.00")], { number: "INV-1002", paymentStatus: "paid" });
  const credit = bill("c", "2026-10-20", [line("a", "Goodwill", "1", "15.00")], { number: "CN-9", isCredit: true });
  const st = (text: string) => ({ id: "s1", vendorId: "v1", label: "October", currency: "EUR", lines: parseStatement(text).lines });
  it("parses rows and rejects a bad one with its row number", () => {
    expect(parseStatement("2026-10-05, INV-1001, Hosting, 120.00\n2026-10-06, , Payment, -50").lines.map((l) => l.kind)).toEqual(["charge", "payment"]);
    expect(parseStatement("2026-10-05, INV-1001, Hosting, 12x").error).toMatch(/Row 1/);
  });
  it("flags an orphan charge, a differing amount, a short payment and an unapplied credit", () => {
    const s = st(["2026-10-05, INV-1001, Hosting, 125.00", "2026-10-09, INV-7777, Mystery fee, 49.99", "2026-10-13, INV-1002, Support, 80.00", "2026-10-14, INV-1002, Payment received, -60.00", "2026-10-25, INV-1003, Late item, 1.00"].join("\n"));
    const f = reconcileStatement(s, [b1, b2, credit]);
    const by = (k: string) => f.filter((x) => x.kind === k);
    expect(by("orphan_charge").map((x) => x.amount).sort()).toEqual(["1.00", "49.99"]);
    expect(by("statement_amount")[0]).toMatchObject({ invoiceId: "1", amount: "5.00" });
    expect(by("payment_mismatch")[0]).toMatchObject({ invoiceId: "2", amount: "20.00" });     // marked paid (80) but 60 on the statement
    expect(by("credit_mismatch")[0]).toMatchObject({ invoiceId: "c", amount: "15.00" });       // credit note not on the statement
  });
  it("matches by exact cents and date when the reference is missing, and finds nothing wrong on a clean statement", () => {
    const s = st(["2026-10-06, , Hosting, 120.00", "2026-10-12, INV-1002, Support, 80.00", "2026-10-13, INV-1002, Payment, -80.00", "2026-10-21, CN-9, Credit, -15.00"].join("\n"));
    expect(reconcileStatement(s, [b1, b2, credit])).toEqual([]);
  });
  it("catches a credit applied for less than the note and an overpayment", () => {
    const s = st(["2026-10-05, INV-1001, Hosting, 120.00", "2026-10-06, INV-1001, Payment, -150.00", "2026-10-21, CN-9, Credit, -10.00"].join("\n"));
    const f = reconcileStatement(s, [b1, credit]);
    expect(f.find((x) => x.kind === "credit_mismatch")!.amount).toBe("5.00");
    expect(f.find((x) => x.kind === "payment_mismatch")).toMatchObject({ amount: "30.00", severity: "medium" });
  });
});

describe("dispute-period late-fee guard", () => {
  const disputed = rec({ events: [{ id: "e", at: "2026-09-10T10:00:00Z", kind: "disputed", text: "sent", date: "2026-09-10" }] });
  const fee = (id: string, date: string, o: Partial<Invoice> = {}) => bill(id, date, [line("a", "Hosting", "1", "100.00"), line("f", "Late payment fee", "1", "12.50", "12.50", { kind: "fee" })], o);
  it("flags a late fee dated inside an open dispute and ignores one before it", () => {
    const w = disputeWindows([disputed]);
    expect(w).toEqual([{ caseId: "r1", vendorId: "v1", start: "2026-09-10", end: null }]);
    const f = lateFeeInDispute(fee("1", "2026-10-02"), w);
    expect(f).toHaveLength(1); expect(f[0]).toMatchObject({ kind: "late_fee_in_dispute", amount: "12.50", severity: "high" });
    expect(lateFeeInDispute(fee("2", "2026-09-01"), w)).toEqual([]);
  });
  it("stops at the day the dispute closed and skips cases that were only flagged", () => {
    const closed = rec({ status: "recovered", updatedAt: "2026-09-30", events: disputed.events });
    expect(lateFeeInDispute(fee("3", "2026-10-02"), disputeWindows([closed]))).toEqual([]);
    expect(lateFeeInDispute(fee("4", "2026-09-25"), disputeWindows([closed]))).toHaveLength(1);
    expect(disputeWindows([rec({ status: "flagged" }), rec({ source: "demo" })])).toEqual([]);
  });
  it("flags a fee on the disputed bill itself and on a bill where you hold a line", () => {
    expect(lateFeeInDispute(fee("5", "2026-08-01"), disputeWindows([rec({ invoiceId: "5" })]))).toHaveLength(1);
    const held = bill("6", "2026-10-02", [line("a", "Hosting", "1", "100.00", "100.00", { action: "hold" }), line("f", "Reminder fee", "1", "7.00", "7.00", { kind: "fee" })]);
    expect(lateFeeInDispute(held, [])[0].amount).toBe("7.00");
    expect(lateFeeInDispute(fee("7", "2026-10-02"), [])).toEqual([]);   // no dispute, no flag
  });
});

describe("review fixes", () => {
  it("orphan charges carry no empty invoice id and keep the statement date", () => {
    const s = { id: "s", vendorId: "v1", label: "S", currency: "EUR", lines: parseStatement("2026-10-09, INV-7, Mystery, 49.99").lines };
    const [f] = reconcileStatement(s, [bill("1", "2026-10-05", [line("a", "Hosting", "1", "120.00")])]);
    expect(f.kind).toBe("orphan_charge"); expect(f.invoiceId).toBeUndefined(); expect(f.date).toBe("2026-10-09");
  });
  it("a charge without a reference cannot take the bill another line names", () => {
    const b = bill("1", "2026-10-05", [line("a", "Hosting", "1", "120.00")], { number: "INV-1001" });
    const s = { id: "s", vendorId: "v1", label: "S", currency: "EUR", lines: parseStatement("2026-10-05, , Hosting, 120.00\n2026-10-06, INV-1001, Hosting, 120.00").lines };
    expect(reconcileStatement(s, [b]).map((f) => f.kind)).toEqual(["orphan_charge"]);   // the unreferenced duplicate is the orphan
  });
  it("a dismissed case is not an active dispute", () => {
    expect(disputeWindows([rec({ status: "dismissed", invoiceId: "5" })])).toEqual([]);
  });
  it("a hold that ends with no bill seen is not reported as held", () => {
    const h: RateHold = { id: "h", vendorId: "v1", vendorName: "N", match: "fibre", agreedUnit: "50.00", currency: "EUR", start: "2026-01-01" };
    expect(holdStatus(h, [], "2026-06-01").state).toBe("empty");
  });
});

describe("wash credit masking a rate rise", () => {
  const svc = (id: string, date: string, unit: string, credit?: string) => bill(id, date, [line("a", "Fibre internet", "1", unit), ...(credit ? [line("c", "Goodwill credit", "1", `-${credit}`, `-${credit}`, { kind: "fee" })] : [])]);
  it("confirms the wash once the next bill keeps the higher rate without the credit", () => {
    const f = washCredits([svc("1", "2026-07-01", "50.00"), svc("2", "2026-08-01", "50.00"), svc("3", "2026-09-01", "60.00", "10.00"), svc("4", "2026-10-01", "60.00")]);
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({ kind: "wash_credit", severity: "high", invoiceId: "4", amount: "10.00" });
  });
  it("only warns while the next bill does not exist yet, and a repeating credit is not yet exposed", () => {
    const warn = washCredits([svc("1", "2026-08-01", "50.00"), svc("3", "2026-09-01", "60.00", "10.00")]);
    expect(warn).toHaveLength(1); expect(warn[0]).toMatchObject({ severity: "medium", invoiceId: "3", amount: "0.00" });
    expect(washCredits([svc("1", "2026-08-01", "50.00"), svc("3", "2026-09-01", "60.00", "10.00"), svc("4", "2026-10-01", "60.00", "10.00")])).toEqual([]);
  });
  it("is quiet when the rate went back down, when the rise has no covering credit, or the credit is a credit note for something else", () => {
    expect(washCredits([svc("1", "2026-08-01", "50.00"), svc("3", "2026-09-01", "60.00", "10.00"), svc("4", "2026-10-01", "50.00")])).toEqual([]);
    expect(washCredits([svc("1", "2026-08-01", "50.00"), svc("3", "2026-09-01", "60.00", "2.00"), svc("4", "2026-10-01", "60.00")])).toEqual([]);
    expect(washCredits([svc("1", "2026-08-01", "50.00"), svc("3", "2026-09-01", "50.00", "10.00"), svc("4", "2026-10-01", "50.00")])).toEqual([]);
  });
  it("sees a separate credit note dated around the hike bill", () => {
    const note = bill("n", "2026-09-05", [line("a", "Goodwill", "1", "10.00")], { isCredit: true });
    expect(washCredits([svc("1", "2026-08-01", "50.00"), svc("3", "2026-09-01", "60.00"), note, svc("4", "2026-10-01", "60.00")])).toHaveLength(1);
  });
});

describe("unit-scale slips and billing window", () => {
  const energy = (id: string, date: string, qty: string, unit: string, label = "kWh", total?: string) => bill(id, date, [line("a", `Electricity ${label}`, qty, unit, total)], { dueDate: date.replace(/-\d\d$/, "-28") });
  const base = [energy("1", "2026-07-01", "300", "0.30"), energy("2", "2026-08-01", "310", "0.30"), energy("3", "2026-09-01", "290", "0.30")];
  it("catches a line total that is exactly 10x qty x price", () => {
    const f = unitScale([bill("9", "2026-10-01", [line("a", "Energy", "100", "0.30", "300.00")])]);
    expect(f[0]).toMatchObject({ kind: "unit_scale", severity: "high", amount: "270.00" });
  });
  it("catches a quantity 10x higher at the same price, with the exact overcharge", () => {
    const f = unitScale([...base, energy("4", "2026-10-01", "3000", "0.30")]);
    expect(f).toHaveLength(1); expect(f[0]).toMatchObject({ severity: "high", invoiceId: "4", amount: "810.00" });   // 900 - 90
  });
  it("catches a unit price 100x higher at the same quantity", () => {
    const f = unitScale([...base, energy("4", "2026-10-01", "300", "30.00")]);
    expect(f[0]).toMatchObject({ invoiceId: "4", amount: "8910.00" });   // 9000 - 90
  });
  it("calls a kWh to MWh relabel with an unchanged total low, with no money", () => {
    const f = unitScale([...base, energy("4", "2026-10-01", "0.3", "300.00", "MWh")]);
    expect(f.map((x) => [x.severity, x.amount])).toEqual([["low", "0.00"]]);
    expect(f[0].evidence.join(" ")).toContain("Unit label changed from kwh to mwh");
  });
  it("leaves ordinary variation alone", () => {
    expect(unitScale([...base, energy("4", "2026-10-01", "420", "0.31")])).toEqual([]);
  });
  const win = (id: string, date: string, due: string) => bill(id, date, [line("a", "Plan", "1", "40.00")], { dueDate: due });
  it("flags a payment window squeezed from 30 to 7 days and a bill that arrives 10 days early", () => {
    const hist = [win("1", "2026-06-01", "2026-07-01"), win("2", "2026-07-01", "2026-07-31"), win("3", "2026-08-01", "2026-08-31")];
    const f = billingWindow([...hist, win("4", "2026-09-01", "2026-09-08")]);
    expect(f.map((x) => x.kind)).toEqual(["compressed_window"]); expect(f[0]).toMatchObject({ severity: "high", amount: "40.00" });
    const early = billingWindow([...hist, win("5", "2026-08-22", "2026-09-21")]);
    expect(early.map((x) => x.kind)).toEqual(["cutoff_shift"]);
  });
  it("needs three earlier bills and ignores normal drift", () => {
    expect(billingWindow([win("1", "2026-06-01", "2026-07-01"), win("2", "2026-07-01", "2026-07-31"), win("4", "2026-08-01", "2026-08-08")])).toEqual([]);
    const hist = [win("1", "2026-06-01", "2026-07-01"), win("2", "2026-07-01", "2026-07-31"), win("3", "2026-08-01", "2026-08-31")];
    expect(billingWindow([...hist, win("4", "2026-09-02", "2026-09-27")])).toEqual([]);
  });
});

describe("90-day rate hold and recovery snapshot", () => {
  const hold: RateHold = { id: "h", vendorId: "v1", vendorName: "Northwind", match: "fibre", agreedUnit: "50.00", highUnit: "60.00", currency: "EUR", start: "2026-09-01" };
  const svc = (id: string, date: string, unit: string, qty = "1") => bill(id, date, [line("a", "Fibre internet", qty, unit)]);
  it("alerts when the higher rate comes back inside 90 days, with exact cents", () => {
    const s = holdStatus(hold, [svc("1", "2026-09-05", "50.00"), svc("2", "2026-10-05", "60.00", "2")], "2026-10-10");
    expect(s.state).toBe("breached"); expect(s.billsChecked).toBe(2); expect(s.daysLeft).toBe(51);
    expect(s.breaches[0]).toMatchObject({ kind: "rate_reapplied", severity: "high", invoiceId: "2", amount: "20.00" });
  });
  it("uses medium for a smaller rise, ignores bills before the start or after day 90, and reports clear after the window", () => {
    const s = holdStatus(hold, [svc("0", "2026-08-20", "60.00"), svc("1", "2026-10-05", "55.00"), svc("9", "2026-12-05", "60.00")], "2026-10-10");
    expect(s.breaches.map((b) => [b.invoiceId, b.severity, b.amount])).toEqual([["1", "medium", "5.00"]]);
    const done = holdStatus(hold, [svc("1", "2026-09-05", "50.00"), svc("2", "2026-10-05", "50.00")], "2026-12-01");
    expect(done).toMatchObject({ state: "clear", endsOn: "2026-11-30", daysLeft: 0 });
    expect(holdStatus(hold, [], "2026-09-02").state).toBe("waiting");
  });
  it("sums exact cents recovered per currency at zero fee, skipping demo cases", () => {
    const s = recoverySnapshot([rec({ id: "a", status: "recovered", recoveredAmount: "49.99" }), rec({ id: "b", appliedAmount: "10.01", confirmedAmount: "40.00", status: "credit_issued" }), rec({ id: "c", currency: "USD", amount: "5.00", status: "recovered", recoveredAmount: "5.00" }), rec({ id: "d", source: "demo", status: "recovered", recoveredAmount: "999.00" })], []);
    expect(s.rows).toEqual([{ currency: "EUR", received: "49.99", applied: "10.01", resolved: "60.00", outstanding: "30.00", cases: 2 }, { currency: "USD", received: "5.00", applied: "0.00", resolved: "5.00", outstanding: "0.00", cases: 1 }]);
    expect(s.fee).toBe("0.00"); expect(s.feePct).toBe(0);
  });
});

describe("runRecon", () => {
  it("is deterministic, sorted most serious first, and de-duplicated", () => {
    const state = { invoices: [bill("1", "2026-10-01", [line("a", "Hosting plan", "12", "110.00")])], recovery: [] };
    const input = { state, quotes: [{ id: "q", vendorId: "v1", label: "Q", match: "hosting", unitPrice: "100.00", qty: "10", currency: "EUR" }], statements: [], holds: [], today: "2026-10-10" };
    const a = runRecon(input), b = runRecon(input);
    expect(a.findings).toEqual(b.findings);
    expect(a.findings.map((f) => f.kind)).toEqual(["quote_qty_drift", "quote_rate_drift"]);     // 200.00 before 120.00
    expect(new Set(a.findings.map((f) => f.id)).size).toBe(a.findings.length);
  });
});
