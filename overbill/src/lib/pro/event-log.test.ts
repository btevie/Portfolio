import { describe, expect, it } from "vitest";
import { parseStoredState } from "../data/validate-state";
import type { AppState } from "../types";
import { activityCsv, appendActivity, diffState, kindOf, logChange, undoActivity, undoneSet, verifyActivity } from "./event-log";
import { bill, stateWith } from "./fixtures";

const T = (n: number) => `2026-12-01T10:00:0${n}.000Z`;
/** Applies a change to a state and logs it, as the store does. */
function step(s: AppState, label: string, fn: (s: AppState) => AppState, n: number): AppState {
  const after = fn(s);
  const log = logChange(s.activity, label, s, after, T(n));
  return log ? { ...after, activity: log } : after;
}
const base = () => stateWith([bill({ id: "b1", total: "100.00" }), bill({ id: "b2", total: "50.00" })]);

describe("diff", () => {
  it("records only the records that changed, with before and after", () => {
    const s = base();
    const d = diffState(s, { ...s, invoices: s.invoices.map((i) => (i.id === "b1" ? { ...i, total: "120.00" } : i)) });
    expect(d.changes).toHaveLength(1);
    expect(d.changes[0]).toMatchObject({ key: "invoices", id: "b1", before: { total: "100.00" }, after: { total: "120.00" } });
  });
  it("sees adds, removals, decisions and nested maps", () => {
    const s = base();
    const d = diffState(s, { ...s, invoices: [s.invoices[0], bill({ id: "b3" })], decisions: { "f1": "dismissed" }, ap: { payeeBaselines: { "v-t": { iban: "NL91ABNA0417164300", confirmedOn: "2026-11-01" } } } });
    expect(d.changes.map((c) => `${c.key}:${c.id}`).sort()).toEqual(["ap.payeeBaselines:v-t", "decisions:f1", "invoices:b2", "invoices:b3"]);
  });
  it("is empty when nothing changed, even if objects were recreated", () => {
    const s = base();
    expect(diffState(s, { ...s, invoices: s.invoices.map((i) => ({ ...i })) }).changes).toEqual([]);
    expect(logChange(undefined, "x", s, { ...s }, T(0))).toBeNull();
  });
  it("a huge change is logged but cannot be undone", () => {
    const s = base();
    const many = Array.from({ length: 80 }, (_, i) => bill({ id: `x${i}` }));
    const d = diffState(s, { ...s, invoices: [...s.invoices, ...many] });
    expect(d.partial).toBe(true);
    expect(d.changes.every((c) => c.after === undefined && c.before === undefined)).toBe(true);
  });
  it("labels the kind of change", () => {
    expect(kindOf("Triage approved", [])).toBe("triage");
    expect(kindOf("Rate added", [{ key: "contractRates" }])).toBe("rate");
    expect(kindOf("Case updated", [{ key: "recovery" }])).toBe("dispute");
    expect(kindOf("Bill edited", [{ key: "invoices" }])).toBe("edit");
    expect(kindOf("Undone: x", [])).toBe("undo");
  });
});

describe("the chain", () => {
  it("verifies, and any edit or removal is detected", () => {
    let s = base();
    s = step(s, "Edit one", (x) => ({ ...x, invoices: x.invoices.map((i) => (i.id === "b1" ? { ...i, total: "101.00" } : i)) }), 1);
    s = step(s, "Edit two", (x) => ({ ...x, invoices: x.invoices.map((i) => (i.id === "b2" ? { ...i, total: "51.00" } : i)) }), 2);
    s = step(s, "Edit three", (x) => ({ ...x, decisions: { f: "resolved" } }), 3);
    const log = s.activity!;
    expect(log.map((e) => e.seq)).toEqual([0, 1, 2]);
    expect(verifyActivity(log)).toBe(-1);
    expect(verifyActivity([log[0], { ...log[1], label: "tampered" }, log[2]])).toBe(1);
    expect(verifyActivity([log[0], log[2]])).toBe(1);
    expect(verifyActivity(log.slice(1))).toBe(-1); // cut from the front still verifies
  });
  it("survives saving and loading, and old data without a log loads", () => {
    let s = base();
    s = step(s, "Edit", (x) => ({ ...x, invoices: x.invoices.map((i) => (i.id === "b1" ? { ...i, total: "101.00" } : i)) }), 1);
    const back = parseStoredState(JSON.stringify(s))!.state;
    expect(back.activity).toHaveLength(1);
    expect(verifyActivity(back.activity!)).toBe(-1);
    const { activity: _a, ...old } = s; void _a;
    expect(parseStoredState(JSON.stringify(old))!.state.activity).toBeUndefined();
  });
  it("drops lines that are not lines, keeps a broken chain visible", () => {
    let s = base();
    s = step(s, "Edit", (x) => ({ ...x, invoices: x.invoices.map((i) => (i.id === "b1" ? { ...i, total: "101.00" } : i)) }), 1);
    const raw = JSON.parse(JSON.stringify(s));
    raw.activity.push({ nonsense: true });
    raw.activity[0].label = "changed after the fact";
    const back = parseStoredState(JSON.stringify(raw))!;
    expect(back.state.activity).toHaveLength(1);
    expect(verifyActivity(back.state.activity!)).toBe(0);
  });
  it("is capped without breaking the chain", () => {
    let log: ReturnType<typeof appendActivity> = [];
    for (let i = 0; i < 900; i++) log = appendActivity(log, { kind: "edit", label: `n${i}`, changes: [] }, T(0));
    expect(log).toHaveLength(800);
    expect(verifyActivity(log)).toBe(-1);
  });
});

describe("field-level changes", () => {
  it("an edit of two fields stores only those two, and undo leaves other fields alone", () => {
    let s = base();
    s = step(s, "Edit", (x) => ({ ...x, invoices: x.invoices.map((i) => (i.id === "b1" ? { ...i, total: "120.00", number: "N-9" } : i)) }), 1);
    const c = s.activity![0].changes[0];
    expect(c.fields?.sort()).toEqual(["number", "total"]);
    expect(Object.keys(c.after as object).sort()).toEqual(["number", "total"]);
    // An unrelated field of the same bill changes afterwards: undo still works and keeps it.
    s = { ...s, invoices: s.invoices.map((i) => (i.id === "b1" ? { ...i, dueDate: "2027-01-01" } : i)) };
    const r = undoActivity(s, 0, T(2)); if (!r.ok) throw new Error(r.error);
    const b1 = r.state.invoices.find((i) => i.id === "b1")!;
    expect([b1.total, b1.dueDate]).toEqual(["100.00", "2027-01-01"]);
  });
  it("a field that did not exist is removed again on undo", () => {
    let s = base();
    s = step(s, "Edit", (x) => ({ ...x, invoices: x.invoices.map((i) => (i.id === "b1" ? { ...i, paidOn: "2026-11-30", paymentStatus: "paid" as const } : i)) }), 1);
    const r = undoActivity(s, 0, T(2)); if (!r.ok) throw new Error(r.error);
    const b1 = r.state.invoices.find((i) => i.id === "b1")!;
    expect("paidOn" in b1).toBe(false);
    expect(b1.paymentStatus).toBe("unpaid");
  });
});

describe("undo and redo", () => {
  const edited = () => {
    let s = base();
    s = step(s, "Edit total", (x) => ({ ...x, invoices: x.invoices.map((i) => (i.id === "b1" ? { ...i, total: "120.00" } : i)) }), 1);
    return s;
  };
  it("puts the record back, as a new line", () => {
    const s = edited();
    const r = undoActivity(s, 0, T(2));
    if (!r.ok) throw new Error(r.error);
    expect(r.state.invoices.find((i) => i.id === "b1")!.total).toBe("100.00");
    expect(r.state.activity).toHaveLength(2);
    expect(r.entry).toMatchObject({ kind: "undo", undoes: 0 });
    expect(verifyActivity(r.state.activity!)).toBe(-1);
    expect(undoneSet(r.state.activity!)).toEqual(new Set([0]));
  });
  it("redo is the undo of the undo", () => {
    const s = edited();
    const u = undoActivity(s, 0, T(2)); if (!u.ok) throw new Error(u.error);
    const r = undoActivity(u.state, 1, T(3)); if (!r.ok) throw new Error(r.error);
    expect(r.state.invoices.find((i) => i.id === "b1")!.total).toBe("120.00");
    expect(undoneSet(r.state.activity!)).toEqual(new Set([1]));
    expect(r.entry.label).toMatch(/^Redone:/);
    const again = undoActivity(r.state, 0, T(4)); if (!again.ok) throw new Error(again.error);
    expect(again.state.invoices.find((i) => i.id === "b1")!.total).toBe("100.00");
  });
  it("refuses to undo twice", () => {
    const u = undoActivity(edited(), 0, T(2)); if (!u.ok) throw new Error();
    expect(undoActivity(u.state, 0, T(3))).toMatchObject({ ok: false, error: expect.stringMatching(/already/) });
  });
  it("refuses when the record has moved on since (never wipes newer work)", () => {
    let s = edited();
    s = step(s, "Edit again", (x) => ({ ...x, invoices: x.invoices.map((i) => (i.id === "b1" ? { ...i, total: "130.00" } : i)) }), 2);
    expect(undoActivity(s, 0, T(3))).toMatchObject({ ok: false, error: expect.stringMatching(/changed since/) });
    const second = undoActivity(s, 1, T(3)); if (!second.ok) throw new Error();
    expect(second.state.invoices.find((i) => i.id === "b1")!.total).toBe("120.00");
  });
  it("undoes an added and a deleted record, a decision, and a nested baseline", () => {
    let s = base();
    s = step(s, "Bill added", (x) => ({ ...x, invoices: [...x.invoices, bill({ id: "b9" })] }), 1);
    s = step(s, "Bill deleted", (x) => ({ ...x, invoices: x.invoices.filter((i) => i.id !== "b2") }), 2);
    s = step(s, "Decision", (x) => ({ ...x, decisions: { f1: "dismissed" } }), 3);
    s = step(s, "Baseline", (x) => ({ ...x, ap: { payeeBaselines: { "v-t": { iban: "NL91ABNA0417164300", confirmedOn: "2026-11-01" } } } }), 4);
    for (const seq of [3, 2, 1, 0]) { const r = undoActivity(s, seq, T(5)); if (!r.ok) throw new Error(`${seq}: ${r.error}`); s = r.state; }
    expect(s.invoices.map((i) => i.id).sort()).toEqual(["b1", "b2"]);
    expect(s.decisions).toEqual({});
    expect(s.ap?.payeeBaselines).toBeUndefined();
  });
  it("cannot undo a change that was too big to record", () => {
    let s = base();
    s = step(s, "Bulk", (x) => ({ ...x, invoices: [...x.invoices, ...Array.from({ length: 80 }, (_, i) => bill({ id: `x${i}` }))] }), 1);
    expect(undoActivity(s, 0, T(2))).toMatchObject({ ok: false });
  });
});

describe("workpaper export", () => {
  it("lists every line, marks undone ones and neutralises spreadsheet formulas", () => {
    let s = base();
    s = step(s, "=HYPERLINK(\"x\") edit", (x) => ({ ...x, invoices: x.invoices.map((i) => (i.id === "b1" ? { ...i, total: "120.00" } : i)) }), 1);
    const u = undoActivity(s, 0, T(2)); if (!u.ok) throw new Error();
    const csv = activityCsv(u.state.activity!);
    expect(csv.split("\n")).toHaveLength(3);
    expect(csv).toContain('"undone"');
    expect(csv).toContain("\"'=HYPERLINK");
  });
});
