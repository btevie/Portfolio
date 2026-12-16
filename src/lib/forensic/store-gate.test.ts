import { beforeEach, describe, expect, it, vi } from "vitest";
import { createSeedState } from "../data/seed";
import { actions, getSnapshotState, setRepository } from "../data/store";
import { parseStoredState } from "../data/validate-state";
import { bill, line } from "../pro/fixtures";
import type { AppState } from "../types";
import { scanRails } from "./rail-signals";
import { cleanForensic } from "./validate";

const mem = new Map<string, string>();
beforeEach(() => {
  mem.clear();
  const ls = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v), removeItem: (k: string) => void mem.delete(k), get length() { return mem.size; }, key: (i: number) => [...mem.keys()][i] ?? null };
  (globalThis as unknown as { window: unknown }).window = { localStorage: ls, addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => true };
  vi.stubGlobal("localStorage", ls);
});
const NL = "NL91ABNA0417164300", NL2 = "NL86ABNA0417164390";
function start(): AppState {
  const s = createSeedState(), v = s.vendors[0];
  const mk = (id: string, date: string, iban: string, createdAt: number) => bill({ id, vendorId: v.id, vendorName: v.name, date, paymentStatus: "paid", total: "100.00", lineItems: [line("Managed hosting plan", "1", "100.00", "100.00")], payDetails: { iban }, createdAt });
  return { ...s, invoices: [mk("a", "2026-07-01", NL, 1), mk("b", "2026-08-01", NL, 2), mk("c", "2026-09-01", NL, 3), { ...mk("d", "2026-10-01", NL2, 4), paymentStatus: "unpaid" }], ap: undefined, forensic: undefined };
}
const load = (s: AppState) => { let saved = s; setRepository({ load: () => ({ state: saved, dropped: 0 }), save: (x: AppState) => { saved = x; return true; }, clear: () => {} }); };

describe("master-data gate", () => {
  it("refuses to rewrite the confirmed account while changed details are unreviewed, then allows it after a review", () => {
    const s = start();
    load(s);
    const vendorId = s.vendors[0].id;
    const blocked = actions.setPayeeBaseline(vendorId, { iban: NL2 });
    expect(blocked).toMatchObject({ ok: false });
    expect(getSnapshotState().ap?.payeeBaselines?.[vendorId]).toBeUndefined();

    // the person reviews the exact signals shown, then the change goes through
    const sig = scanRails(getSnapshotState().invoices, getSnapshotState().vendors)["d"].sig;
    actions.reviewRailSignals("d", sig, "cleared", "Called the vendor");
    expect(getSnapshotState().forensic?.reviews?.d).toMatchObject({ decision: "cleared", note: "Called the vendor" });
    expect(actions.setPayeeBaseline(vendorId, { iban: NL2 })).toEqual({ ok: true });
    expect(getSnapshotState().ap?.payeeBaselines?.[vendorId]?.iban).toBe(NL2);
  });
  it("stores contract limits and amount limits only in clean form", () => {
    const s = start();
    load(s);
    const id = s.vendors[0].id;
    actions.setContractTerms(id, { currency: "EUR", caps: [{ id: "c1", match: "hosting", maxUnitPrice: "1.00" }, { id: "c2", match: "x", maxUnitPrice: "-5" }], escalation: { maxPct: "abc" } });
    expect(getSnapshotState().forensic?.terms?.[id]).toEqual({ currency: "EUR", caps: [{ id: "c1", match: "hosting", maxUnitPrice: "1.00" }] });
    actions.setForensicLimit("thresholds", "EUR", "5000");
    actions.setForensicLimit("highValue", "EUR", "oops");
    expect(getSnapshotState().forensic?.thresholds).toEqual({ EUR: "5000" });
    expect(getSnapshotState().forensic?.highValue).toBeUndefined();
    actions.setContractTerms(id, null);
    expect(getSnapshotState().forensic?.terms).toBeUndefined();
  });
});

describe("saved data", () => {
  it("survives a backup round trip and drops hostile or orphaned entries", () => {
    const s = start(), id = s.vendors[0].id;
    const state: AppState = { ...s, forensic: { terms: { [id]: { currency: "EUR", maxInvoiceTotal: "500" } }, reviews: { d: { sig: "abc123", decision: "cleared", on: "2026-11-01" } }, thresholds: { EUR: "5000" } } };
    const back = parseStoredState(JSON.stringify(state));
    expect(back?.state.forensic).toEqual(state.forensic);
    const bad = cleanForensic({ terms: { ghost: { currency: "EUR" }, __proto__: { currency: "EUR" }, [id]: { currency: "euro" } }, reviews: { x: { sig: "<script>", decision: "cleared", on: "2026-01-01" } }, thresholds: { EUR: "-1", XX: "5" } }, new Set([id]));
    expect(bad.forensic).toBeUndefined();
    expect(bad.dropped).toBeGreaterThanOrEqual(3);
  });
});
