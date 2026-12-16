import { beforeEach, describe, expect, it, vi } from "vitest";
import { createSeedState } from "../data/seed";
import { actions, getSnapshotState, setRepository } from "../data/store";
import { parseStoredState } from "../data/validate-state";
import { bill } from "../pro/fixtures";
import { holdFor } from "../pay-run-guard";
import { verifyWorkpaper } from "./workpaper";
import { timingFlag, timingHeld } from "./pre-payment";
import type { AppState } from "../types";

const mem = new Map<string, string>();
beforeEach(() => {
  mem.clear();
  const ls = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v), removeItem: (k: string) => void mem.delete(k), get length() { return mem.size; }, key: () => null, clear: () => mem.clear() };
  (globalThis as unknown as { window: unknown }).window = { localStorage: ls, addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => true };
  vi.stubGlobal("localStorage", ls);
});
const start = (date: string): AppState => { const s = createSeedState(); return { ...s, invoices: [bill({ id: "mine", vendorId: s.vendors[0].id, vendorName: s.vendors[0].name, date })] }; };
const load = (s: AppState) => { let saved = s; setRepository({ load: () => ({ state: saved, dropped: 0 }), save: (x: AppState) => { saved = x; return true; }, clear: () => {} }); };

describe("timing confirmation and held-bill choices are recorded locally", () => {
  it("confirming releases the hold, leaves a timestamped decision, and survives a reload", () => {
    load(start("2026-12-23"));
    expect(timingHeld(timingFlag(getSnapshotState().invoices[0], getSnapshotState().ap))).toBe(true);
    actions.confirmTiming("mine");
    const s = getSnapshotState();
    expect(timingHeld(timingFlag(s.invoices[0], s.ap))).toBe(false);
    const w = s.ap!.workpaper!;
    expect(w.at(-1)).toMatchObject({ kind: "override", ref: "inv:mine" });
    expect(w.at(-1)!.summary).toMatch(/timing confirmed/i);
    expect(Date.parse(w.at(-1)!.at)).not.toBeNaN();
    expect(verifyWorkpaper(w)).toBe(-1);
    expect(parseStoredState(JSON.stringify(s))!.state.ap?.timingOk?.mine?.sig).toBe(s.ap!.timingOk!.mine.sig);
  });
  it("does nothing for a bill with no rush timing", () => {
    load(start("2026-12-10"));
    const before = getSnapshotState().ap?.workpaper?.length ?? 0;
    actions.confirmTiming("mine");
    expect(getSnapshotState().ap?.timingOk).toBeUndefined();
    expect(getSnapshotState().ap?.workpaper?.length ?? 0).toBe(before);
  });
  it("logs each held bill included in a payment list, with its reasons", () => {
    load(start("2026-12-23"));
    actions.logHeldIncluded([{ invoiceId: "mine", reasons: ["Arrived before Christmas Day"] }]);
    const last = getSnapshotState().ap!.workpaper!.at(-1)!;
    expect(last).toMatchObject({ kind: "override", ref: "inv:mine", detail: { reasons: ["Arrived before Christmas Day"] } });
    const n = getSnapshotState().ap!.workpaper!.length;
    actions.logHeldIncluded([]);
    expect(getSnapshotState().ap!.workpaper!.length).toBe(n);
  });
  it("a timing hold shows in the pay-run list reasons", () => {
    const h = holdFor({ open: [], disputed: false, timingHeadline: "Arrived at month end", audited: true });
    expect(h).toEqual({ kinds: ["timing"], reasons: ["Arrived at month end"] });
  });
});
