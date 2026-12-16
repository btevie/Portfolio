import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { applyEdit } from "./bill-ops";
import { creditPosition, linkCredit, recordSettlement } from "./credits";
import { createSeedState } from "./data/seed";
import { auditAll, paymentStatusAt } from "./data/selectors";
import { parseStoredState } from "./data/validate-state";
import { inspectWorkspace, readWorkspace, workspaceFile } from "./guard/sovereignty";
import { findImportDupe } from "./import-dupes";
import { line, invoice } from "./audit/eval/fixtures";
import { D } from "./audit/money";
import { MedicalVault, memoryStore, reconcileEob, redactDeep } from "./medical-audit";
import type { Eob, ProviderBill } from "./medical-audit";
import { parseCsv } from "./extraction/parsers";
import { reconcileStatement, parseStatement, type Statement } from "./recon/reconcile";
import { cleanRecon } from "./recon/store";
import { settle } from "./recon/settlement";
import { buildReviewCopy, isReviewCopy, verifyReviewCopy } from "./review-copy";
import { billPaymentDays, inTransit, postingFitsBill, settlementLagDays, timeliness } from "./timing";
import { tacticFindings } from "./audit/tactics";
import { ctx } from "./audit/eval/fixtures";
import type { AppState, Invoice } from "./types";

const base = (): AppState => {
  const s = createSeedState();
  s.user = { ...s.user, name: "Marieke de Vries", email: "marieke@example.nl", company: "Vries Consulting BV" };
  return s;
};
const real = (o: Partial<Invoice> & { lines?: ReturnType<typeof line>[] } = {}): Invoice => invoice({ vendorId: "v-1", vendorName: "Northwind Hosting", number: "NW-4471", ...o });

describe("review copy", () => {
  const withBills = () => {
    const s = base();
    s.vendors = [{ id: "v-1", name: "Northwind Hosting", category: "Software", billing: "fixed", monitoring: { enabled: true, notify: true } }];
    s.invoices = [
      real({ id: "a", lines: [line("Hosting for Vries Consulting BV, contact marieke@example.nl, IBAN NL91ABNA0417164300", "1", "100.00")] }),
      real({ id: "m", vendorName: "City Imaging", number: "MRN-8841", medical: true, lines: [line("MRI knee Jane Roe E11.65", "1", "1234.56")] }),
    ];
    s.medicalBills = { m: { forPerson: "Jane Roe", deadlines: {} } as never };
    return s;
  };
  const make = (s: AppState, includeMedical = false) => { const r = buildReviewCopy(s, auditAll(s), { today: "2026-12-16", includeMedical }); if (!r.ok) throw new Error(r.reason); return r; };

  it("keeps amounts and dates exactly and masks every identifier", () => {
    const s = withBills(), r = make(s);
    for (const secret of ["Marieke", "de Vries", "marieke@example.nl", "Vries Consulting", "NW-4471", "NL91ABNA0417164300", "Jane", "Roe", "MRN-8841", "City Imaging", "E11.65"]) expect(r.json, secret).not.toContain(secret);
    const b = r.copy.bills[0], src = s.invoices[0];
    expect([b.total, b.subtotal, b.taxAmount, b.date, b.dueDate]).toEqual([src.total, src.subtotal, src.taxAmount, src.date, src.dueDate]);
    expect(b.lines[0].total).toBe(src.lineItems[0].total);
    expect(r.copy.totals[0]).toMatchObject({ currency: "EUR", bills: 1, billed: D(src.total).toFixed(2) });
  });
  it("is marked read-only and leaves medical bills out unless asked, then keeps only dates and amounts", () => {
    const s = withBills(), plain = make(s);
    expect(plain.copy).toMatchObject({ kind: "overbill-review-copy", readOnly: true, medicalIncluded: false });
    expect(plain.copy.notice).toMatch(/REVIEW COPY/);
    expect(plain.copy.bills.some((b) => b.medical)).toBe(false);
    expect(plain.leftOut.medical).toBe(1);
    const med = make(s, true).copy.bills.find((b) => b.medical)!;
    expect(med.vendor).toMatch(/^Medical provider/);
    expect(med.lines[0].description).toBe("Medical line 1");
    expect(med.total).toBe(s.invoices[1].total);
  });
  it("cannot be imported as a workspace and shows any edit", () => {
    const r = make(withBills());
    expect(isReviewCopy(r.json)).toBe(true);
    expect(inspectWorkspace(r.json)).toMatchObject({ ok: false, reason: "not-a-workspace" });
    expect(readWorkspace(r.json)).toBeNull();
    expect(parseStoredState(r.json)).toBeNull();
    expect(verifyReviewCopy(r.json).ok).toBe(true);
    expect(verifyReviewCopy(r.json.replace(/"total": "(\d+)\.(\d\d)"/, '"total": "1.00"')).ok).toBe(false);
    expect(isReviewCopy(workspaceFile(base(), null))).toBe(false);
  });
  it("is deterministic and never reads live records back", () => {
    const s = withBills();
    expect(make(s).json).toBe(make(s).json);
    expect(s.invoices[0].number).toBe("NW-4471");
  });
});

describe("posting and settlement dates", () => {
  it("separates sending from clearing", () => {
    expect(timeliness("2026-10-31", { sent: "2026-10-30", settled: "2026-11-03" })).toBe("lag_only");
    expect(timeliness("2026-10-31", { sent: "2026-10-30", settled: "2026-10-31" })).toBe("on_time");
    expect(timeliness("2026-10-31", { sent: "2026-11-02", settled: "2026-11-03" })).toBe("late");
    expect(timeliness("2026-10-31", { settled: "2026-11-03" })).toBe("lag_only");
    expect(timeliness("2026-10-31", { settled: "2026-11-20" })).toBe("late");
    expect(timeliness("2026-10-31", {})).toBe("unknown");
    expect(timeliness("2026-10-31", { sent: "2026-11-02" }, 3)).toBe("on_time");
    expect(settlementLagDays({ sent: "2026-10-30", settled: "2026-11-03" })).toBe(4);
  });
  it("does not call a payment in transit overdue", () => {
    const i = real({ dueDate: "2026-10-31", paymentStatus: "unpaid", postedOn: "2026-11-01" });
    expect(paymentStatusAt(i, "2026-11-03")).toBe("unpaid");
    expect(paymentStatusAt(i, "2026-11-20")).toBe("overdue");
    expect(paymentStatusAt({ ...i, postedOn: undefined }, "2026-11-03")).toBe("overdue");
    expect(inTransit(billPaymentDays(i), "2026-11-03")).toBe(true);
    expect(inTransit({ ...billPaymentDays(i), settled: "2026-11-02" }, "2026-11-03")).toBe(false);
  });
  it("lets a direct debit post near the due day without becoming an orphan charge", () => {
    expect(postingFitsBill({ date: "2026-10-01", dueDate: "2026-10-31" }, "2026-11-02")).toBe(true);
    expect(postingFitsBill({ date: "2026-10-01", dueDate: "2026-10-31" }, "2026-11-20")).toBe(false);
    const bill = real({ id: "b", date: "2026-10-01", dueDate: "2026-10-31", total: "120.00" });
    const st: Statement = { id: "s", vendorId: "v-1", label: "Card", currency: "EUR", lines: [{ id: "l1", date: "2026-11-02", ref: "", description: "NORTHWIND", amount: "120.00", kind: "charge" }] };
    expect(reconcileStatement(st, [bill]).filter((f) => f.kind === "orphan_charge")).toEqual([]);
  });
  it("calls a payment sent just before the statement ended 'in transit', not short", () => {
    const bill = real({ id: "b", total: "120.00", paymentStatus: "paid", paidOn: "2026-11-29", date: "2026-11-01", dueDate: "2026-11-30" });
    const st: Statement = { id: "s", vendorId: "v-1", label: "Bank", currency: "EUR", lines: [
      { id: "l1", date: "2026-11-01", ref: "NW-4471", description: "Bill", amount: "120.00", kind: "charge" },
      { id: "l2", date: "2026-11-30", ref: "NW-4471", description: "Part payment", amount: "20.00", kind: "payment" }] };
    const found = reconcileStatement(st, [bill]).filter((f) => f.kind === "payment_mismatch");
    expect(found.map((f) => [f.severity, f.amount])).toEqual([["low", "0.00"]]);
    const old = { ...bill, paidOn: "2026-11-05" };
    expect(reconcileStatement(st, [old]).find((f) => f.kind === "payment_mismatch")?.severity).toBe("high");
  });
  it("reads an optional settled column and keeps it through a save", () => {
    const p = parseStatement("2026-11-02, NW-4471, Hosting, -120.00, 2026-11-04");
    expect(p.lines[0].settled).toBe("2026-11-04");
    const stored = cleanRecon({ statements: [{ id: "s", vendorId: "v-1", currency: "EUR", label: "x", lines: p.lines }] });
    expect(stored.statements[0].lines[0].settled).toBe("2026-11-04");
    expect(parseStatement("2026-11-02, NW-4471, Hosting, -120.00, not-a-date").lines[0].settled).toBeUndefined();
  });
  it("judges a settled bill by when the payment was sent", () => {
    const bill = real({ id: "b", total: "100.00", dueDate: "2026-10-31", paymentStatus: "paid" });
    const s = settle({ invoices: [bill], payments: [{ id: "p", vendorId: bill.vendorId, currency: "EUR", date: "2026-10-30", amount: "100.00", refs: [bill.number], settled: "2026-11-03" }] });
    expect(s.payments[0].class).toBe("exact");
    expect(s.bills[0]).toMatchObject({ status: "settled", timing: "lag_only" });
    expect(s.bills[0].installments[0]).toMatchObject({ date: "2026-10-30", settled: "2026-11-03" });
  });
  it("does not accuse a late-fee dispute of lateness when the payment was sent in time but cleared late", () => {
    const first = real({ id: "f", date: "2026-09-01", dueDate: "2026-09-30", paymentStatus: "paid", paidOn: "2026-09-29", settledOn: "2026-10-03" });
    const second = real({ id: "g", number: "NW-4500", date: "2026-10-05", dueDate: "2026-10-31", lines: [line("Subscription", "1", "100.00"), line("Late payment fee", "1", "15.00", { kind: "fee" })] });
    const hit = tacticFindings(second, ctx([first, second])).find((x) => x.id.includes("late-fee"));
    expect(hit?.confidence).toBe("high");
    expect(hit?.title).toContain("paid on time");
    const text = JSON.stringify(hit);
    expect(text).toContain("cleared 2026-10-03");
    // known only from the bank posting: still counts as sent
    const posted = { ...first, paidOn: undefined, postedOn: "2026-09-29" };
    expect(tacticFindings(second, ctx([posted, second])).find((x) => x.id.includes("late-fee"))?.title).toContain("paid on time");
  });
});

describe("two tabs", () => {
  const handlers: Record<string, ((e: unknown) => void)[]> = {};
  beforeEach(() => {
    vi.resetModules();
    for (const k of Object.keys(handlers)) delete handlers[k];
    const disk = new Map<string, string>();
    const ls = { getItem: (k: string) => disk.get(k) ?? null, setItem: (k: string, v: string) => void disk.set(k, v), removeItem: (k: string) => void disk.delete(k) };
    vi.stubGlobal("window", { localStorage: ls, addEventListener: (t: string, f: (e: unknown) => void) => void (handlers[t] ??= []).push(f), removeEventListener: () => {}, dispatchEvent: () => true });
    vi.stubGlobal("localStorage", ls);
    vi.stubGlobal("document", { addEventListener: () => {}, visibilityState: "visible", documentElement: { dataset: {} } });
  });
  afterEach(() => { vi.unstubAllGlobals(); });

  /** A repository whose disk can be switched to "another tab saved". */
  const twoTabs = () => {
    const theirs = base(); theirs.invoices = [real({ id: "theirs" })];
    const t = { stale: false, saved: [] as AppState[] };
    const repo = { load: () => ({ state: t.stale ? theirs : base(), dropped: 0 }), save: (st: AppState) => { t.saved.push(st); return true; }, clear: () => {}, changedElsewhere: () => t.stale };
    return { t, repo };
  };

  it("does not overwrite another tab's save: the unsaved edit is held aside until the person chooses", async () => {
    const store = await import("./data/store");
    const { t, repo } = twoTabs();
    store.setRepository(repo);
    store.actions.addInvoices([real({ id: "mine" })]);
    t.stale = true; // the other tab saved before this tab's delayed save ran
    store.flushSave();
    expect(t.saved).toEqual([]); // nothing was written over the other tab
    expect(store.tabConflict()?.mine.invoices.map((i) => i.id)).toContain("mine");
    const ids = () => store.getSnapshotState().invoices.map((i) => i.id);
    expect(ids()).toEqual(["theirs"]); // this tab now shows the other tab's data
    t.stale = false; // it has caught up with the disk
    store.keepThisTab();
    expect(ids()).toContain("mine");
    store.flushSave();
    expect(store.tabConflict()).toBeNull();
    expect(t.saved.at(-1)!.invoices.map((i) => i.id)).toContain("mine");
  });
  it("adopts the other tab's save quietly when there is nothing unsaved", async () => {
    const store = await import("./data/store");
    store.setRepository(twoTabs().repo);
    store.getSnapshotState();
    for (const h of handlers.storage ?? []) h({ key: "overbill:v1", newValue: null });
    expect(store.tabConflict()).toBeNull();
  });
  it("keeps the other tab's version when asked", async () => {
    const store = await import("./data/store");
    const { t, repo } = twoTabs();
    store.setRepository(repo);
    store.actions.addInvoices([real({ id: "mine" })]);
    t.stale = true; store.flushSave(); t.stale = false;
    expect(store.tabConflict()).not.toBeNull();
    store.keepOtherTab();
    expect(store.tabConflict()).toBeNull();
    expect(store.getSnapshotState().invoices.some((i) => i.id === "mine")).toBe(false);
    expect(t.saved).toEqual([]);
  });
});

describe("key flows end to end", () => {
  const csv = "description,quantity,unit_price,line_total,kind,vendor,invoice_number,invoice_date,due_date,currency,tax_rate,discounts,tax,total\nHosting,2,50.00,100.00,item,Northwind Hosting,NW-1,2026-11-01,2026-11-15,EUR,21,0,21.00,121.00\nSupport,1,10.00,10.00,item,,,,,,,,,\n";
  const toInvoice = (id: string): Invoice => {
    const e = parseCsv(csv, "EUR");
    return invoice({ id, vendorId: "v-1", vendorName: e.vendorName, number: e.number, date: e.date, dueDate: e.dueDate, lines: e.lines.map((l, k) => ({ ...l, id: `${id}-l${k}` })) });
  };

  it("reads a file and keeps exact decimals", () => {
    const e = parseCsv(csv, "EUR");
    expect(e).toMatchObject({ vendorName: "Northwind Hosting", number: "NW-1", date: "2026-11-01", dueDate: "2026-11-15", currency: "EUR" });
    expect(e.lines.map((l) => l.total)).toEqual(["100.00", "10.00"]);
    expect(D(e.lines[0].total).plus(e.lines[1].total).toFixed(2)).toBe("110.00");
    expect(() => parseCsv("not,a,bill\n", "EUR")).toThrow();
  });
  it("recalculates after an inline edit and can be put back", () => {
    const i = toInvoice("a");
    const fixed = applyEdit(i, "total", "999.99", "2026-12-16");
    expect(fixed.total).toBe("999.99");
    expect(fixed.edits?.total).toMatchObject({ from: i.total, to: "999.99" });
    const again = applyEdit(fixed, "total", i.total, "2026-12-16");
    expect(again.total).toBe(i.total);
    expect(again.edits).toBeUndefined();
    const s = base(); s.invoices = [i];
    const before = JSON.stringify(auditAll(s)), s2 = { ...s, invoices: [fixed] };
    expect(JSON.stringify(auditAll(s2))).not.toBe(before);
  });
  it("spots the same bill sent twice and counts a credit once", () => {
    const first = toInvoice("a"), again = { ...toInvoice("b"), createdAt: 9 };
    expect(findImportDupe(again, [first])?.kind).toBe("resend");
    const credit = invoice({ id: "c", vendorId: "v-1", vendorName: "Northwind Hosting", number: "CR-1", isCredit: true, total: "30.00", lines: [line("Credit", "1", "30.00")] });
    let s = base(); s.invoices = [first, credit];
    const ctx = { id: () => "e1", now: () => "2026-12-16T10:00:00Z" };
    const linked = linkCredit(s, "c", "a", ctx);
    expect(linked.ok).toBe(true);
    if (!linked.ok) return;
    s = linked.state;
    const done = recordSettlement(s, "c", { kind: "applied", amount: "30.00", date: "2026-12-16", reference: "CN-REF-1", appliedToId: "a", confirmed: true }, { ...ctx, today: "2026-12-16" });
    expect(done.ok).toBe(true);
    if (!done.ok) return;
    expect(D(creditPosition(done.state, credit).remaining).toFixed(2)).toBe("0.00");
    const unconfirmed = recordSettlement(s, "c", { kind: "applied", amount: "30.00", date: "2026-12-16", reference: "x", appliedToId: "a", confirmed: false }, { ...ctx, today: "2026-12-16" });
    expect(unconfirmed.ok).toBe(false);
  });
  it("checks a bill against the insurer's statement (EOB)", () => {
    const bill: ProviderBill = { currency: "USD", patientBalanceMinor: 40000, lines: [{ id: "l1", description: "MRI", units: 1, amountMinor: 120000, code: "73721", serviceDate: "2026-11-02" }] };
    const eob: Eob = { lines: [{ id: "e1", label: "MRI", code: "73721", serviceDate: "2026-11-02", billedMinor: 120000, allowedMinor: 45000, insurerPaidMinor: 36000, patientRespMinor: 9000 }] };
    const f = reconcileEob(bill, eob).find((x) => x.kind === "balance_billing" || x.kind === "patient_responsibility_mismatch")!;
    expect(f.amountMinor).toBe(31000);
    expect(Number.isInteger(f.amountMinor)).toBe(true);
  });
  it("locks the medical vault, hides its contents, and redacts what leaves it", async () => {
    const s = memoryStore(), v = new MedicalVault(s, { iterations: 100_000 });
    await v.create("correct horse battery staple");
    await v.putBill({ id: "b1", title: "Knee MRI", provider: "City Imaging", createdAt: "2026-12-01", bill: { currency: "USD", lines: [{ id: "l1", description: "MRI Jane Roe", units: 1, amountMinor: 123456 }] }, phi: { names: ["Jane Roe"] }, blobIds: [] });
    expect(JSON.stringify([...s.raw.values()])).not.toMatch(/Jane|City Imaging|123456/);
    v.lock();
    await expect(v.listBills()).rejects.toThrow();
    await v.unlock("correct horse battery staple");
    const got = (await v.getBill("b1"))!;
    const out = redactDeep(got.bill, got.phi);
    expect(JSON.stringify(out)).not.toContain("Jane");
    expect(out.lines[0].amountMinor).toBe(123456);
  });
  it("exports and imports a workspace without losing or changing anything", () => {
    const s = base(); s.invoices = [toInvoice("a"), applyEdit(toInvoice("b"), "total", "130.00", "2026-12-16")];
    const raw = workspaceFile(s, { plans: [1] }, undefined, undefined, new Date("2026-12-16T09:00:00Z"));
    const insp = inspectWorkspace(raw);
    expect(insp.ok && insp.ws.integrity).toBe("verified");
    const back = parseStoredState(readWorkspace(raw)!.state)!;
    expect(back.dropped).toBe(0);
    expect(back.state.invoices.map((i) => [i.id, i.total, i.edits?.total?.to])).toEqual(s.invoices.map((i) => [i.id, i.total, i.edits?.total?.to]));
    expect(inspectWorkspace(raw.replace('"130.00"', '"131.00"'))).toMatchObject({ ok: false, reason: "damaged" });
    // the new payment-day fields survive and a bad one is dropped, not trusted
    const t = base(); t.invoices = [real({ id: "p", postedOn: "2026-11-01", settledOn: "2026-11-04" })];
    const r2 = parseStoredState(readWorkspace(workspaceFile(t, null))!.state)!;
    expect(r2.state.invoices[0]).toMatchObject({ postedOn: "2026-11-01", settledOn: "2026-11-04" });
    const bad = JSON.parse(JSON.stringify(t)); bad.invoices[0].postedOn = "soon";
    expect(parseStoredState(JSON.stringify(bad))?.state.invoices[0].postedOn).toBeUndefined();
  });
});
