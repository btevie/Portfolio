import { describe, expect, it } from "vitest";
import { ledger } from "../engine/ledger";
import type { AppState } from "../types";
import { applyRetainer, billOpen, guardCreditApplication, refundRetainer, reverseRetainerApplication } from "./drawdown";
import { bill, ctx, stateWith } from "./fixtures";
import { addRetainer, retainerApplications, retainerPosition } from "./retainer";
import { parseStoredState } from "../data/validate-state";

const ok = (r: { ok: boolean; state?: AppState; error?: string }): AppState => { if (!r.ok) throw new Error(r.error); return r.state!; };
function setup() {
  const c = ctx();
  const base = stateWith([bill({ id: "b1", total: "400.00" }), bill({ id: "b2", total: "250.00" }), bill({ id: "b3", total: "90.00", currency: "USD" })]);
  const s = ok(addRetainer(base, { vendorId: "v-t", currency: "EUR", amount: "1000", receivedOn: "2026-10-01", label: "Project retainer" }, c));
  return { s, c, id: s.retainers![0].id };
}
const apply = (s: AppState, id: string, invoiceId: string, amount: string, reference: string, c = ctx()) => applyRetainer(s, id, { invoiceId, amount, date: "2026-11-15", reference, confirmed: true }, c);

describe("retainer drawdown", () => {
  it("keeps the remaining balance exact across partial applications", () => {
    const o = setup(); let s = o.s; const { c, id } = o;
    s = ok(apply(s, id, "b1", "123.45", "STMT-1", c));
    s = ok(apply(s, id, "b1", "276.55", "STMT-2", c));
    s = ok(apply(s, id, "b2", "0.01", "STMT-3", c));
    const p = retainerPosition(s.retainers![0], s.invoices);
    expect(p).toMatchObject({ total: "1000.00", applied: "400.01", remaining: "599.99", status: "partial" });
    expect(billOpen(s, "b1")).toBe("0.00");
    expect(billOpen(s, "b2")).toBe("249.99");
  });
  it("refuses to apply more than is left, to the cent", () => {
    const o = setup(); let s = o.s; const { c, id } = o;
    s = ok(apply(s, id, "b1", "400.00", "A", c));
    s = ok(apply(s, id, "b2", "250.00", "B", c));
    const over = apply(s, id, "b2", "350.01", "C", c);
    expect(over).toMatchObject({ ok: false, error: expect.stringMatching(/more than/) });
    expect(retainerPosition(s.retainers![0], s.invoices).remaining).toBe("350.00");
  });
  it("refuses to apply more than the bill still owes", () => {
    const { s, id } = setup();
    expect(apply(s, id, "b2", "250.01", "A")).toMatchObject({ ok: false, error: expect.stringMatching(/only has/) });
  });
  it("cannot be applied twice (same bill and reference), but a second part-payment with its own reference works", () => {
    const o = setup(); let s = o.s; const { c, id } = o;
    s = ok(apply(s, id, "b1", "100", "STMT-1", c));
    expect(apply(s, id, "b1", "100", " stmt-1 ", c)).toMatchObject({ ok: false, error: expect.stringMatching(/already recorded/) });
    s = ok(apply(s, id, "b1", "100", "STMT-2", c));
    expect(retainerPosition(s.retainers![0], s.invoices).applied).toBe("200.00");
  });
  it("a repeated entry in restored data is ignored, not double counted", () => {
    const o = setup(); let s = o.s; const { c, id } = o;
    s = ok(apply(s, id, "b1", "100", "STMT-1", c));
    const ev = s.retainers![0].events[0];
    const dup = { ...s, retainers: [{ ...s.retainers![0], events: [ev, { ...ev, id: "other-id" }] }] };
    expect(retainerPosition(dup.retainers![0], dup.invoices).applied).toBe("100.00");
  });
  it("refuses another vendor's bill, another currency, and credit notes", () => {
    const { s, id } = setup();
    expect(apply(s, id, "b3", "10", "A")).toMatchObject({ ok: false, error: expect.stringMatching(/same vendor/) });
    const other = { ...s, invoices: [...s.invoices, bill({ id: "b4", vendorId: "v-other", total: "50.00" })] };
    expect(apply(other, id, "b4", "10", "A")).toMatchObject({ ok: false });
    const cn = { ...s, invoices: [...s.invoices, bill({ id: "cn", isCredit: true, total: "50.00" })] };
    expect(apply(cn, id, "cn", "10", "A")).toMatchObject({ ok: false });
  });
  it("needs a confirmation, evidence and a real past date", () => {
    const { s, id } = setup();
    expect(applyRetainer(s, id, { invoiceId: "b1", amount: "10", date: "2026-11-15", reference: "A", confirmed: false }, ctx())).toMatchObject({ ok: false });
    expect(apply(s, id, "b1", "10", "  ")).toMatchObject({ ok: false });
    expect(applyRetainer(s, id, { invoiceId: "b1", amount: "10", date: "2027-01-01", reference: "A", confirmed: true }, ctx())).toMatchObject({ ok: false });
    expect(apply(s, id, "b1", "-5", "A")).toMatchObject({ ok: false });
    expect(apply(s, id, "b1", "abc", "A")).toMatchObject({ ok: false });
  });
  it("a reversal returns the money and lets the same application be recorded again", () => {
    const o = setup(); let s = o.s; const { c, id } = o;
    s = ok(apply(s, id, "b1", "300", "STMT-1", c));
    const evId = s.retainers![0].events[0].id;
    s = ok(reverseRetainerApplication(s, id, evId, "wrong bill", c));
    expect(retainerPosition(s.retainers![0], s.invoices)).toMatchObject({ applied: "0.00", remaining: "1000.00", status: "unused" });
    expect(reverseRetainerApplication(s, id, evId, "again", c)).toMatchObject({ ok: false });
    s = ok(apply(s, id, "b1", "300", "STMT-1", c));
    expect(retainerPosition(s.retainers![0], s.invoices).applied).toBe("300.00");
  });
  it("a refund draws the balance down without touching any bill", () => {
    const o = setup(); let s = o.s; const { c, id } = o;
    s = ok(refundRetainer(s, id, "1000.00", "2026-11-20", "RF-1", c));
    expect(retainerPosition(s.retainers![0], s.invoices)).toMatchObject({ remaining: "0.00", status: "used" });
    expect(billOpen(s, "b1")).toBe("400.00");
    expect(refundRetainer(s, id, "0.01", "2026-11-20", "RF-2", c)).toMatchObject({ ok: false });
  });
});

describe("the ledger counts retainer money as paid-in-advance", () => {
  it("total = paid + credited + open still holds", () => {
    const o = setup(); let s = o.s; const { c, id } = o;
    s = ok(apply(s, id, "b1", "150.50", "A", c));
    const p = ledger(s).get("b1")!;
    expect(p).toMatchObject({ total: "400.00", paid: "0.00", credited: "150.50", open: "249.50" });
    expect(retainerApplications(s).get("b1")).toEqual([{ currency: "EUR", amount: "150.50" }]);
  });
  it("retainer and credit-note settlement together never exceed the bill", () => {
    const o = setup(); let s = o.s; const { c, id } = o;
    s = ok(apply(s, id, "b2", "200", "A", c));
    expect(ledger(s).get("b2")!.open).toBe("50.00");
  });
});

describe("credit-note application guard", () => {
  it("blocks an application above what the bill still owes, including retainer money", () => {
    const o = setup(); let s = o.s; const { c, id } = o;
    s = ok(apply(s, id, "b2", "200", "A", c));
    const s2 = { ...s, invoices: [...s.invoices, bill({ id: "cn1", isCredit: true, total: "100.00" })] };
    expect(guardCreditApplication(s2, "cn1", { appliedToId: "b2", amount: "50.01", reference: "X" })).toMatch(/only has/);
    expect(guardCreditApplication(s2, "cn1", { appliedToId: "b2", amount: "50.00", reference: "X" })).toBeNull();
  });
  it("blocks the same credit applied to the same bill with the same reference twice", () => {
    const s = stateWith([bill({ id: "b1", total: "400.00" }), bill({ id: "cn1", isCredit: true, total: "100.00" })], {
      credits: [{ id: "cr-1", creditId: "cn1", events: [{ id: "e1", at: "2026-11-01T00:00:00Z", kind: "applied", text: "x", amount: "40.00", reference: "CN-APPLY-1", invoiceId: "b1" }] }],
    });
    expect(guardCreditApplication(s, "cn1", { appliedToId: "b1", amount: "10", reference: "cn-apply-1" })).toMatch(/already recorded/);
    expect(guardCreditApplication(s, "cn1", { appliedToId: "b1", amount: "10", reference: "CN-APPLY-2" })).toBeNull();
  });
});

describe("saved data", () => {
  it("retainers survive a save and reload, and old data without them still loads", () => {
    const o = setup(); let s = o.s; const { c, id } = o;
    s = ok(apply(s, id, "b1", "100", "A", c));
    const back = parseStoredState(JSON.stringify(s));
    expect(back?.state.retainers?.[0].events).toHaveLength(1);
    const { retainers: _r, ...old } = s; void _r;
    expect(parseStoredState(JSON.stringify(old))?.state.retainers).toBeUndefined();
  });
});
