import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { invoice, line } from "../audit/eval/fixtures";
import { inspectWorkspace, readWorkspace, workspaceFile } from "../guard/sovereignty";
import type { AppState } from "../types";
import { createSeedState } from "./seed";
import { guardUpgrade, MIGRATIONS, migrate, migrateChecked, readSnapshot, SCHEMA_VERSION } from "./snapshot";
import { parseStoredState } from "./validate-state";

const base = () => {
  const s = createSeedState();
  const i = invoice({ id: "fx1", vendorId: s.vendors[0].id, vendorName: s.vendors[0].name, lines: [line("Licence", "1", "100.00")], fxCharged: { from: "USD", amount: "110.00", rate: "0.92", refRate: "0.90", refDate: "2026-10-01" } });
  return { ...s, invoices: [...s.invoices, i], decisions: { ...s.decisions, "fx1:price_history:tactic-fx-markup": "held" } } as AppState;
};

describe("portable workspace bundle", () => {
  it("round-trips with a verified checksum and keeps the new fields", () => {
    const state = base();
    const raw = workspaceFile(state, { plans: [1] }, { jars: [2] }, undefined, new Date("2026-12-15T10:00:00Z"));
    const r = inspectWorkspace(raw);
    expect(r.ok && r.ws.integrity).toBe("verified");
    expect(r.ok && r.ws.schema).toBe(SCHEMA_VERSION);
    expect(r.ok && r.ws.counts?.invoices).toBe(state.invoices.length);
    const back = parseStoredState(readWorkspace(raw)!.state)!;
    expect(back.dropped).toBe(0);
    expect(back.state.invoices.find((i) => i.id === "fx1")?.fxCharged).toEqual({ from: "USD", amount: "110.00", rate: "0.92", refRate: "0.90", refDate: "2026-10-01" });
    expect(back.state.decisions["fx1:price_history:tactic-fx-markup"]).toBe("held");
    expect(readWorkspace(raw)?.subscriptions).toEqual({ plans: [1] });
    expect(readWorkspace(raw)?.money).toEqual({ jars: [2] });
  });
  it("is deterministic for the same data", () => {
    const s = base(), d = new Date("2026-12-15T10:00:00Z");
    expect(workspaceFile(s, null, undefined, undefined, d)).toBe(workspaceFile(s, null, undefined, undefined, d));
  });
  it("refuses a file changed after export, before anything is replaced", () => {
    const raw = workspaceFile(base(), null);
    const edited = raw.replace('"rate": "0.92"', '"rate": "0.50"');
    expect(edited).not.toBe(raw);
    const r = inspectWorkspace(edited);
    expect(r).toMatchObject({ ok: false, reason: "damaged" });
    expect(readWorkspace(edited)).toBeNull();
    expect(inspectWorkspace(raw.slice(0, raw.length - 40))).toMatchObject({ ok: false });
  });
  it("refuses a newer file with a clear reason and reads older, unsigned ones", () => {
    const raw = JSON.parse(workspaceFile(base(), null));
    expect(inspectWorkspace(JSON.stringify({ ...raw, version: 9 }))).toMatchObject({ ok: false, reason: "newer" });
    expect(inspectWorkspace(JSON.stringify({ ...raw, schema: SCHEMA_VERSION + 1 }))).toMatchObject({ ok: false, reason: "newer" });
    const old = { kind: raw.kind, version: 2, exportedAt: raw.exportedAt, state: raw.state, subscriptions: null };
    const r = inspectWorkspace(JSON.stringify(old));
    expect(r.ok && r.ws.integrity).toBe("unsigned");
    expect(inspectWorkspace("{}")).toMatchObject({ ok: false, reason: "not-a-workspace" });
    expect(inspectWorkspace("not json")).toMatchObject({ ok: false, reason: "not-a-workspace" });
  });
  it("drops only a malformed conversion record, never the bill", () => {
    const s = base();
    s.invoices = s.invoices.map((i) => (i.id === "fx1" ? { ...i, fxCharged: { from: "EUR", amount: "1", rate: "1" } } : i));
    const back = parseStoredState(JSON.stringify(s))!;
    const bill = back.state.invoices.find((i) => i.id === "fx1");
    expect(bill).toBeDefined();
    expect(bill?.fxCharged).toBeUndefined();
  });
});

describe("checked migrations", () => {
  const saved = JSON.stringify({ version: 1, invoices: [{ id: "a" }, { id: "b" }], vendors: [{ id: "v" }], decisions: { x: "open" } });
  it("fills missing lists without losing anything", () => {
    const r = migrateChecked(saved, 1);
    expect(r.applied).toBe(true);
    const out = JSON.parse(r.raw);
    expect(out.invoices).toHaveLength(2);
    expect(out.decisions).toEqual({ x: "open" });
    expect(out.recovery).toEqual([]);
  });
  it("leaves current data and unreadable data exactly as they are", () => {
    expect(migrate(saved, SCHEMA_VERSION)).toBe(saved);
    expect(migrateChecked("{oops", 1)).toMatchObject({ applied: false, raw: "{oops" });
  });
  it("keeps the original when a step would lose records", () => {
    MIGRATIONS[2] = (d) => ({ ...d, invoices: [] });
    try {
      const r = migrateChecked(saved, 2);
      expect(r.applied).toBe(false);
      expect(r.raw).toBe(saved);
      expect(r.problem).toMatch(/invoices/);
    } finally { delete MIGRATIONS[2]; }
  });
  it("keeps the original when a step empties its own input in place", () => {
    MIGRATIONS[2] = (d) => { d.invoices = []; return d; };
    try {
      const r = migrateChecked(saved, 2);
      expect(r.applied).toBe(false);
      expect(r.raw).toBe(saved);
    } finally { delete MIGRATIONS[2]; }
  });
  it("keeps the original when a step throws", () => {
    MIGRATIONS[2] = () => { throw new Error("boom"); };
    try { expect(migrateChecked(saved, 2)).toMatchObject({ applied: false, raw: saved }); } finally { delete MIGRATIONS[2]; }
  });
});

describe("pre-upgrade safety snapshot", () => {
  const store = new Map<string, string>();
  beforeEach(() => {
    store.clear();
    const ls = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) };
    vi.stubGlobal("window", { localStorage: ls });
  });
  afterEach(() => vi.unstubAllGlobals());
  it("keeps the untouched text and moves the marker forward when the schema is older", async () => {
    store.set("overbill:schema", "2");
    await guardUpgrade("RAW-BEFORE", 0);
    expect((await readSnapshot())?.raw).toBe("RAW-BEFORE");
    expect((await readSnapshot())?.fromSchema).toBe(2);
    expect(store.get("overbill:schema")).toBe(String(SCHEMA_VERSION));
  });
  it("never moves the marker back when the data came from a newer version", async () => {
    store.set("overbill:schema", String(SCHEMA_VERSION + 2));
    await guardUpgrade("NEWER", 0);
    expect(store.get("overbill:schema")).toBe(String(SCHEMA_VERSION + 2));
  });
});

describe("workspace checksum", () => {
  it("verifies a file whose state holds undefined fields, and refuses a version 3 file with no checksum", () => {
    const s = { ...createSeedState(), activity: undefined, retainers: undefined } as AppState;
    const raw = workspaceFile(s, null);
    expect(inspectWorkspace(raw)).toMatchObject({ ok: true, ws: { integrity: "verified" } });
    const stripped = JSON.parse(raw) as Record<string, unknown>; delete stripped.manifest;
    expect(inspectWorkspace(JSON.stringify(stripped))).toMatchObject({ ok: false, reason: "damaged" });
  });
});
