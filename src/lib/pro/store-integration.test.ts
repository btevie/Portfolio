import { beforeEach, describe, expect, it, vi } from "vitest";
import { createSeedState } from "../data/seed";
import { actions, getSnapshotState, setRepository } from "../data/store";
import type { AppState } from "../types";
import { verifyActivity } from "./event-log";
import { retainerPosition } from "./retainer";
import { bill, line } from "./fixtures";

const mem = new Map<string, string>();
beforeEach(() => {
  mem.clear();
  const ls = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v), removeItem: (k: string) => void mem.delete(k), get length() { return mem.size; }, key: (i: number) => [...mem.keys()][i] ?? null };
  (globalThis as unknown as { window: unknown }).window = { localStorage: ls, addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => true };
  vi.stubGlobal("localStorage", ls);
});
const start = (): AppState => {
  const s = createSeedState();
  const v = s.vendors[0].id;
  return { ...s, invoices: [bill({ id: "mine", vendorId: v, vendorName: s.vendors[0].name, total: "300.00", subtotal: "300.00", lineItems: [line("Hosting", "3", "100.00", "300.00", { id: "a" })] })] };
};
const load = (s: AppState) => { let saved = s; setRepository({ load: () => ({ state: saved, dropped: 0 }), save: (x: AppState) => { saved = x; return true; }, clear: () => {} }); };

describe("the store logs every change and can undo from the log", () => {
  it("logs an edit, a decision and a triage choice, then undoes one from the log without touching the others", () => {
    load(start());
    expect(actions.editInvoiceField("mine", "number", "NEW-1")).toBeNull();
    actions.setDecision("mine:x:y", "dismissed");
    actions.setTriage("mine", { status: "approved" });
    const log = getSnapshotState().activity!;
    expect(log.map((e) => e.kind)).toEqual(["edit", "decision", "triage"]);
    expect(verifyActivity(log)).toBe(-1);
    expect(actions.undoActivity(log[1].seq)).toEqual({ ok: true });
    const s = getSnapshotState();
    expect(s.decisions).toEqual({});
    expect(s.invoices[0].number).toBe("NEW-1");
    expect(s.triage?.mine).toEqual({ status: "approved" });
    expect(s.activity!.at(-1)).toMatchObject({ kind: "undo", undoes: log[1].seq });
    expect(actions.undoActivity(log[1].seq)).toMatchObject({ ok: false });
  });
  it("the quick undo is logged too", () => {
    load(start());
    actions.editInvoiceField("mine", "number", "NEW-1");
    actions.undo();
    expect(getSnapshotState().activity!.map((e) => e.kind)).toEqual(["edit", "undo"]);
    expect(getSnapshotState().invoices[0].number).not.toBe("NEW-1");
  });
  it("removing sample data leaves no log of it behind", () => {
    load(createSeedState());
    actions.setDecision("x", "dismissed");
    expect(getSnapshotState().activity).toHaveLength(1);
    actions.removeSample();
    expect(getSnapshotState().activity).toBeUndefined();
  });
});

describe("line edits through the store", () => {
  it("split, combine and fix, each logged and undoable", () => {
    load(start());
    expect(actions.editLines("mine", { kind: "split", lineId: "a", parts: [{ description: "Hosting week 1", total: "100.00" }, { description: "Hosting rest" }], lastTakesRest: true })).toBeNull();
    expect(getSnapshotState().invoices[0].lineItems.map((l) => l.total)).toEqual(["100.00", "200.00"]);
    const ids = getSnapshotState().invoices[0].lineItems.map((l) => l.id);
    expect(actions.editLines("mine", { kind: "merge", ids })).toBeNull();
    expect(getSnapshotState().invoices[0].lineItems).toHaveLength(1);
    expect(actions.editLines("mine", { kind: "fix", lineId: ids[0], patch: { quantity: "4" } })).toBeNull();
    expect(getSnapshotState().invoices[0].lineItems[0].total).toBe("1200.00");
    expect(actions.editLines("mine", { kind: "fix", lineId: "zz", patch: {} })).toMatch(/no longer/);
    const kinds = getSnapshotState().activity!.map((e) => e.label);
    expect(kinds).toEqual(["Line split", "Lines combined", "Line corrected"]);
    expect(actions.undoActivity(getSnapshotState().activity!.at(-1)!.seq)).toEqual({ ok: true });
    expect(getSnapshotState().invoices[0].lineItems[0].total).toBe("300.00");
  });
  it("refuses to change the lines of a paid bill", () => {
    const s = start(); load({ ...s, invoices: [{ ...s.invoices[0], paymentStatus: "paid" }] });
    expect(actions.editLines("mine", { kind: "split", lineId: "a", parts: [{ description: "a", total: "1" }, { description: "b" }], lastTakesRest: true })).toMatch(/paid/);
  });
});

describe("retainers through the store", () => {
  it("add, apply in parts, refuse over-application, reverse", () => {
    const s = start(); load(s);
    const vendorId = s.invoices[0].vendorId;
    expect(actions.addRetainer({ vendorId, currency: "EUR", amount: "500", receivedOn: "2026-01-01", label: "Retainer" })).toEqual({ ok: true });
    const id = getSnapshotState().retainers![0].id;
    const a = { invoiceId: "mine", date: "2026-01-02", confirmed: true };
    expect(actions.applyRetainer(id, { ...a, amount: "120.50", reference: "R1" })).toEqual({ ok: true });
    expect(actions.applyRetainer(id, { ...a, amount: "179.51", reference: "R2" })).toMatchObject({ ok: false });
    expect(actions.applyRetainer(id, { ...a, amount: "179.50", reference: "R2" })).toEqual({ ok: true });
    const st = getSnapshotState();
    expect(retainerPosition(st.retainers![0], st.invoices).remaining).toBe("200.00");
    expect(actions.reverseRetainerApplication(id, st.retainers![0].events[0].id, "typo")).toEqual({ ok: true });
    expect(retainerPosition(getSnapshotState().retainers![0], st.invoices).remaining).toBe("320.50");
    expect(getSnapshotState().activity!.some((e) => e.kind === "retainer")).toBe(true);
  });
});

describe("attached documents through the store", () => {
  it("attaches and removes, and the check sees them", () => {
    load(start());
    expect(actions.attachApproved("mine", { kind: "quote", name: "Q1", lines: [{ match: "Hosting", quantity: "2" }] })).toBeNull();
    const doc = getSnapshotState().invoices[0].approved![0];
    expect(doc.name).toBe("Q1");
    expect(actions.attachApproved("mine", { kind: "quote", name: "Q2", lines: [] })).toMatch(/nothing/);
    actions.removeApproved("mine", doc.id);
    expect(getSnapshotState().invoices[0].approved).toBeUndefined();
  });
});
