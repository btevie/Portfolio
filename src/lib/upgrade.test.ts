import { describe, expect, it } from "vitest";
import { clearHistory, record, step } from "./data/history";
import { actions, getSnapshotState } from "./data/store";
import { createSeedState } from "./data/seed";
import { migrate } from "./data/snapshot";
import { parseStoredState } from "./data/validate-state";
import { ROLLING_KEY, ROLLING_MAX, listRolling, takeRolling } from "./data/rolling-snapshots";
import { exportCsv, exportJson, filterInvoices } from "./filtered-export";
import { quickRefs } from "./prefs";
import { hasPrivate, maskText, matcher } from "./redact";

describe("undo and redo", () => {
  it("steps back and forward, keeping unrelated later changes", () => {
    clearHistory();
    const a = createSeedState(), b = { ...a, decisions: { x: "dismissed" as const } };
    record("Dismissed", a, b);
    const c = { ...b, user: { ...b.user, name: "Later" } };
    const u = step(c, "undo");
    expect(u.ok && u.state.decisions).toBe(a.decisions);
    expect(u.ok && u.state.user.name).toBe("Later");
    const r = u.ok ? step(u.state, "redo") : u;
    expect(r.ok && r.state.decisions).toBe(b.decisions);
  });
  it("refuses to overwrite a newer change to the same data", () => {
    clearHistory();
    const a = createSeedState(), b = { ...a, invoices: [] };
    record("Cleared", a, b);
    expect(step({ ...b, invoices: [a.invoices[0]] }, "undo")).toEqual({ ok: false, reason: "stale" });
  });
  it("works through store actions", () => {
    const id = getSnapshotState().invoices[0].id;
    actions.setPaymentStatus(id, "paid");
    actions.setDecision("f-1", "dismissed");
    actions.undo();
    expect(getSnapshotState().decisions["f-1"]).toBeUndefined();
    actions.undo();
    actions.redo();
    expect(getSnapshotState().invoices[0].paymentStatus).toBe("paid");
  });
  it("cannot bring erased data back", async () => {
    actions.setDecision("f-2", "dismissed");
    await actions.clearAll();
    actions.undo();
    expect(getSnapshotState().invoices).toHaveLength(0);
  });
});

describe("rolling snapshots", () => {
  it("keeps only the newest five", () => {
    const m = new Map<string, string>();
    const g = globalThis as { window?: unknown };
    const had = g.window;
    g.window = { localStorage: { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) } };
    try {
      for (let i = 0; i < 8; i++) takeRolling(`s${i}`, `{"n":${i}}`);
      expect(listRolling().map((s) => s.label)).toEqual(["s7", "s6", "s5", "s4", "s3"]);
      expect(listRolling()).toHaveLength(ROLLING_MAX);
      expect(m.has(ROLLING_KEY)).toBe(true);
    } finally { g.window = had; }
  });
});

describe("migration", () => {
  it("fills lists an early save lacks", () => {
    const { invoices, vendors } = createSeedState();
    expect(parseStoredState(migrate(JSON.stringify({ version: 1, invoices, vendors }), 1))?.state.recovery).toEqual([]);
  });
  it("leaves damaged data rejected", () => {
    expect(parseStoredState(migrate("{oops", 1))).toBeNull();
    expect(parseStoredState(migrate("null", 1))).toBeNull();
  });
});

describe("redaction and filtered export", () => {
  const res = matcher(["Sam Example", "NW-47"]);
  it("masks names, accounts and addresses but not amounts or dates", () => {
    for (const t of ["Sam Example", "NL91 ABNA 0417 1643 00", "a@b.co", "12 Baker Street", "Keizersgracht 12", "Account no: 4471-992", "Invoice NW-47"]) expect(hasPrivate(t, res), t).toBe(true);
    for (const t of ["€1,234.56", "5 Dec 2026", "2026-12-05", "Northwind Hosting"]) expect(maskText(t, res)).toBe(t);
  });
  const s = createSeedState();
  const first = s.invoices[0];
  it("filters by vendor and date range", () => {
    const out = filterInvoices(s, { vendorId: first.vendorId, from: first.date, to: first.date, dispute: "all" });
    expect(out.invoices.length).toBeGreaterThan(0);
    expect(out.invoices.every((i) => i.vendorId === first.vendorId && i.date === first.date)).toBe(true);
  });
  it("splits by dispute status", () => {
    const n = (d: "any" | "none" | "all") => filterInvoices(s, { dispute: d }).invoices.length;
    expect(n("any") + n("none")).toBe(n("all"));
  });
  it("masks invoice numbers and cannot be restored as a backup", () => {
    expect(exportCsv(s, { dispute: "all", redact: true }).text).not.toContain(first.number);
    const json = exportJson(s, { dispute: "all", redact: true }).text;
    expect(json).not.toContain(`"${first.number}"`);
    expect(json).toContain(first.id);
    expect(parseStoredState(json)).toBeNull();
  });
});

describe("quick jumps", () => {
  it("shows pinned first, three at most, skipping deleted records", () => {
    const v = (id: string) => ({ type: "vendor" as const, id });
    expect(quickRefs({ pinned: [v("a"), v("gone")], recent: [v("a"), v("b"), v("c"), v("d")] }, (r) => r.id !== "gone").map((r) => r.id)).toEqual(["a", "b", "c"]);
  });
});
