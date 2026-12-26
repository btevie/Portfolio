import { describe, expect, it } from "vitest";
import { closeChecklist } from "../ap/period-close";
import { creditPosition, baselinePolicy, creditTargets } from "../credits";
import { createSeedState } from "../data/seed";
import { auditAll } from "../data/selectors";
import { cashFlow } from "../insights";
import { realBills } from "../parity/bills";
import type { AppState, CreditRecord, Invoice } from "../types";
import { brokenReplacements, creditTimings, priorPeriodAdjustments, refundsOnVoided, restoreInvoice, voidInvoice } from "./adjustments";
import { billPosition, allPositions } from "./position";
import { closeDrift, closeSnapshot } from "./snapshot";

const bill = (id: string, o: Partial<Invoice> = {}): Invoice => ({ id, vendorId: "v", vendorName: "Acme", number: `A-${id}`, date: "2026-10-05", dueDate: "2026-10-30", currency: "EUR",
  lineItems: [{ id: "l1", description: "Hosting", quantity: "1", unitPrice: "100.00", total: "100.00", kind: "item" }], subtotal: "100.00", discounts: "0.00", fees: "0.00", taxAmount: "0.00", total: "100.00", paymentStatus: "unpaid", source: "upload", createdAt: 1, ...o });
const credit = (id: string, total: string, date = "2026-10-20"): Invoice => bill(id, { isCredit: true, number: `CN-${id}`, total, date, subtotal: total });
const rec = (creditId: string, relatedInvoiceId: string | undefined, events: CreditRecord["events"] = []): CreditRecord => ({ id: `r-${creditId}`, creditId, relatedInvoiceId, events });
const applied = (id: string, invoiceId: string, amount: string, date: string) => ({ id, at: `${date}T10:00:00Z`, kind: "applied" as const, text: "", amount, date, invoiceId });
const state = (invoices: Invoice[], extra: Partial<AppState> = {}): AppState => ({ ...createSeedState(), invoices, credits: [], recovery: [], ...extra });

describe("voiding and superseding", () => {
  const list = [bill("a"), bill("b", { date: "2026-10-12" })];
  it("voids a bill, keeps the record, and can be undone exactly", () => {
    const r = voidInvoice(list, "a", "2026-11-02", { reason: "  Billed in error  ", supersededBy: "b" });
    expect(r.ok && r.invoices[0].voided).toEqual({ on: "2026-11-02", reason: "Billed in error", supersededBy: "b" });
    if (r.ok) expect(restoreInvoice(r.invoices, "a")).toEqual(list);
  });
  it("refuses what would make the books wrong", () => {
    const cn = credit("c", "10.00");
    const v = voidInvoice([...list, cn, bill("x", { vendorId: "other" }), bill("usd", { currency: "USD" })], "a", "2026-11-02");
    expect(v.ok).toBe(true);
    expect(voidInvoice([...list, cn], "c", "2026-11-02")).toMatchObject({ ok: false });
    expect(voidInvoice(list, "zzz", "2026-11-02")).toMatchObject({ ok: false });
    expect(voidInvoice(list, "a", "not a date")).toMatchObject({ ok: false });
    expect(voidInvoice(list, "a", "2026-11-02", { supersededBy: "a" })).toMatchObject({ ok: false });
    expect(voidInvoice([...list, bill("x", { vendorId: "other" })], "a", "2026-11-02", { supersededBy: "x" })).toMatchObject({ ok: false, error: expect.stringMatching(/same vendor/) });
    expect(voidInvoice([...list, bill("usd", { currency: "USD" })], "a", "2026-11-02", { supersededBy: "usd" })).toMatchObject({ ok: false });
    const once = voidInvoice(list, "a", "2026-11-02"); if (once.ok) expect(voidInvoice(once.invoices, "a", "2026-11-03")).toMatchObject({ ok: false });
    const dead = voidInvoice(list, "b", "2026-11-02"); if (dead.ok) expect(voidInvoice(dead.invoices, "a", "2026-11-03", { supersededBy: "b" })).toMatchObject({ ok: false, error: expect.stringMatching(/itself voided/) });
  });
  it("a voided bill is not owed, not a payable, not a position, not price history", () => {
    const v = bill("a", { voided: { on: "2026-10-10" } });
    const s = state([v, bill("b", { date: "2026-10-12" })]);
    expect(realBills(s.invoices).map((i) => i.id)).toEqual(["b"]);
    expect(allPositions(s).map((p) => p.invoiceId)).toEqual(["b"]);
    expect(cashFlow(s.invoices, "2026-11-15").flatMap((c) => c.buckets.flatMap((b) => b.invoices.map((i) => i.id)))).toEqual(["b"]);
    expect(baselinePolicy(s).exclude.has("a")).toBe(true);
    expect(closeChecklist(s, auditAll(s), "2026-10", "2026-11-15").items.find((i) => i.id === "overdue")!.rows.map((r) => r.id)).toEqual(["b"]);
  });
  it("a payment on a voided bill is money to get back, or to move to the replacement", () => {
    const s = state([bill("a", { paymentStatus: "paid", voided: { on: "2026-11-01", supersededBy: "b" } }), bill("b")]);
    const r = refundsOnVoided(s);
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ invoiceId: "a", paid: "100.00" });
    expect(r[0].text).toMatch(/apply it to A-b/);
    expect(refundsOnVoided(state([bill("a", { voided: { on: "2026-11-01" } })]))).toEqual([]); // unpaid: nothing to get back
    expect(refundsOnVoided(state([bill("a", { paidAmount: "30.00", voided: { on: "2026-11-01" } })]))[0].paid).toBe("30.00");
  });
  it("reports a replacement that is missing or itself voided", () => {
    const s = state([bill("a", { voided: { on: "2026-11-01", supersededBy: "gone" } }), bill("b", { voided: { on: "2026-11-01", supersededBy: "c" } }), bill("c", { voided: { on: "2026-11-02" } })]);
    expect(brokenReplacements(s)).toEqual([{ invoiceId: "a", replacementId: "gone", why: "missing" }, { invoiceId: "b", replacementId: "c", why: "voided" }]);
  });
  it("a credit pointing at a voided bill is unmatched, and does not claim to reverse it", () => {
    const s = state([bill("a", { voided: { on: "2026-11-01" } }), credit("c", "100.00")], { credits: [rec("c", "a")] });
    expect(creditPosition(s, s.invoices[1])).toMatchObject({ status: "unmatched", related: undefined });
    expect(creditTargets(s).has("c")).toBe(false);
    expect(closeChecklist(s, auditAll(s), "2026-10", "2026-11-15").items.find((i) => i.id === "credits")!.count).toBe(1);
  });
});

describe("credits before and after settlement", () => {
  const events = (date: string) => [applied("e1", "a", "30.00", date)];
  it("before payment: pay the lower amount", () => {
    const s = state([bill("a"), credit("c", "30.00")], { credits: [rec("c", "a", events("2026-10-20"))] });
    const t = creditTimings(s, s.invoices[0]);
    expect(t).toHaveLength(1);
    expect(t[0]).toMatchObject({ when: "before_payment", amount: "30.00" });
    expect(t[0].effect).toMatch(/pay 70\.00, not 100\.00/);
    expect(billPosition(s, s.invoices[0]).outstanding).toBe("70.00");
  });
  it("after payment: the credit is money owed back, and the position says so", () => {
    const a = bill("a", { paymentStatus: "paid", paidOn: "2026-10-25" });
    const s = state([a, credit("c", "30.00")], { credits: [rec("c", "a", events("2026-11-03"))] });
    const t = creditTimings(s, a)[0];
    expect(t.when).toBe("after_payment");
    expect(t.effect).toMatch(/30\.00 of it is owed back/);
    expect(billPosition(s, a)).toMatchObject({ overpaid: "30.00", outstanding: "0.00" });
  });
  it("does not guess when a paid bill has no payment date, and ignores reversed applications", () => {
    const a = bill("a", { paymentStatus: "paid" });
    const s = state([a, credit("c", "30.00")], { credits: [rec("c", "a", events("2026-11-03"))] });
    expect(creditTimings(s, a)[0].when).toBe("unknown");
    const rev = { id: "e2", at: "2026-11-04T10:00:00Z", kind: "reversed" as const, text: "", reverses: "e1" };
    const s2 = state([a, credit("c", "30.00")], { credits: [rec("c", "a", [...events("2026-11-03"), rev])] });
    expect(creditTimings(s2, a)).toEqual([]);
  });
  it("a part-paid bill with an after-payment credit keeps the rest open", () => {
    const a = bill("a", { paidAmount: "60.00", paidOn: "2026-10-25" });
    const s = state([a, credit("c", "30.00")], { credits: [rec("c", "a", events("2026-11-03"))] });
    const t = creditTimings(s, a)[0];
    expect(t.when).toBe("after_payment");
    expect(t.effect).toMatch(/0\.00 of it is owed back/);
    expect(billPosition(s, a)).toMatchObject({ outstanding: "10.00", overpaid: "0.00" });
  });
});

describe("undated credits", () => {
  it("count from the day they were recorded", () => {
    const ev = [{ id: "e1", at: "2026-11-10T10:00:00Z", kind: "applied" as const, text: "", amount: "30.00", invoiceId: "a" }];
    const s = state([bill("a"), credit("c", "30.00")], { ap: { signoffs: { "2026-10": { period: "2026-10", at: "2026-11-05T09:00:00Z", openItems: 0 } } }, credits: [rec("c", "a", ev)] });
    const adj = priorPeriodAdjustments(s, "2026-11");
    expect(adj.items.map((i) => i.on)).toEqual(["2026-11-10"]);
    expect(priorPeriodAdjustments(s, "2026-12").items.length).toBe(1);
  });
});

describe("prior-period corrections", () => {
  const signed = { "2026-10": { period: "2026-10", at: "2026-11-05T09:00:00Z", openItems: 0 } };
  const base = (extra: Partial<Invoice> = {}) => [bill("a", extra), bill("keep", { date: "2026-10-08" })];
  it("a bill voided after its month was signed off is carried into the current month, not subtracted from the closed one", () => {
    const s = state(base({ voided: { on: "2026-11-12", reason: "Duplicate" } }), { ap: { signoffs: signed } });
    const adj = priorPeriodAdjustments(s, "2026-11");
    expect(adj.items).toHaveLength(1);
    expect(adj.items[0]).toMatchObject({ period: "2026-10", kind: "voided", amount: "-100.00", on: "2026-11-12" });
    expect(adj.carry).toEqual([{ currency: "EUR", amount: "-100.00" }]);
  });
  it("a void on or before the sign-off day is part of that close, not a correction", () => {
    const before = state(base({ voided: { on: "2026-11-05" } }), { ap: { signoffs: signed } });
    expect(priorPeriodAdjustments(before, "2026-11").items).toEqual([]);
    const unsigned = state(base({ voided: { on: "2026-11-12" } }));
    expect(priorPeriodAdjustments(unsigned, "2026-11").items).toEqual([]); // that month was never closed: it can still change
  });
  it("a credit applied after sign-off is listed once and nets to the right currency total", () => {
    const s = state([bill("a"), credit("c", "30.00", "2026-11-10")], { ap: { signoffs: signed }, credits: [rec("c", "a", [applied("e1", "a", "30.00", "2026-11-10")])] });
    const adj = priorPeriodAdjustments(s, "2026-11");
    expect(adj.items.map((i) => [i.kind, i.amount])).toEqual([["credit_applied", "-30.00"]]);
    expect(priorPeriodAdjustments(s, "2026-10").items).toEqual([]); // an open month never lists its own changes as prior-period
  });
  it("the close checklist shows the correction in the month it was made, and does not block that close", () => {
    const s = state([bill("a", { voided: { on: "2026-11-12" } }), bill("keep", { date: "2026-10-08", paymentStatus: "paid" })], { ap: { signoffs: signed } });
    const nov = closeChecklist(s, auditAll(s), "2026-11", "2026-11-30");
    const item = nov.items.find((i) => i.id === "adjustments")!;
    expect(item.count).toBe(1);
    expect(nov.ready).toBe(true);
    expect(closeChecklist(s, auditAll(s), "2026-12", "2026-12-31").items.find((i) => i.id === "adjustments")!.count).toBe(0); // not repeated every month
  });
  it("the signed-off snapshot keeps its figures, and the drift names what moved", () => {
    const open = state(base());
    const then = closeSnapshot(open, "2026-10");
    expect(then.totals[0]).toMatchObject({ bills: 2, billed: "200.00", outstanding: "200.00" });
    const after = state(base({ voided: { on: "2026-11-12" } }));
    const now = closeSnapshot(after, "2026-10");
    expect(then.totals[0].billed).toBe("200.00"); // the stored snapshot is a value: it did not move
    expect(now.totals[0]).toMatchObject({ bills: 1, billed: "100.00", outstanding: "100.00" });
    expect(closeDrift(then, now)).toEqual(expect.arrayContaining(["EUR bills: 2 → 1", "EUR billed: 200.00 → 100.00"]));
  });
  it("a partly paid voided bill carries only the unpaid part as a lower payable", () => {
    const s = state(base({ paidAmount: "40.00", voided: { on: "2026-11-12" } }), { ap: { signoffs: signed } });
    expect(priorPeriodAdjustments(s, "2026-11").items[0].amount).toBe("-60.00");
    expect(refundsOnVoided(s)[0].paid).toBe("40.00"); // the paid part is a separate refund
  });
});
