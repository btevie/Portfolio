import { beforeEach, describe, expect, it, vi } from "vitest";
import { createSeedState } from "../data/seed";
import { actions, getSnapshotState, setRepository } from "../data/store";
import { bill } from "../pro/fixtures";
import { buildShortPay } from "../short-pay";
import { exceptionRows } from "../exception-export";

const mem = new Map<string, string>();
beforeEach(() => {
  mem.clear();
  const ls = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v), removeItem: (k: string) => void mem.delete(k), get length() { return mem.size; }, key: (i: number) => [...mem.keys()][i] ?? null, clear: () => mem.clear() };
  (globalThis as unknown as { window: unknown }).window = { localStorage: ls, addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => true };
  vi.stubGlobal("localStorage", ls);
  const s = createSeedState();
  let saved = { ...s, invoices: [bill({ id: "mine", vendorId: s.vendors[0].id, total: "300.00" })] };
  setRepository({ load: () => ({ state: saved, dropped: 0 }), save: (x) => { saved = x; return true; }, clear: () => {} });
});

describe("short-pay and gate records", () => {
  it("records a short-pay, lists it as an exception, and clears it when the credit note arrives", () => {
    const inv = getSnapshotState().invoices[0];
    const plan = buildShortPay(inv, [{ ref: "CR-1", amount: "25.00" }]);
    if ("error" in plan) throw new Error(plan.error);
    actions.recordShortPay(plan);
    const sp = () => exceptionRows(getSnapshotState()).filter((r) => r.type === "short_pay_offset");
    expect(sp().map((r) => r.reference)).toEqual(["CR-1"]);
    expect(getSnapshotState().ap!.workpaper!.at(-1)!.detail).toMatchObject({ creditMinor: "2500", netPaidMinor: "27500" });
    actions.clearShortPay("mine");
    expect(sp()).toEqual([]);
  });

  it("confirming a gate needs a reason and is written to the workpaper", () => {
    const g = { ref: "pack:f1", sig: "abc", kinds: ["high_value" as const], amountMinor: "3000000", currency: "EUR" };
    expect(actions.confirmGate(g, "ok")).toMatch(/at least/);
    expect(actions.confirmGate(g, "Checked the contract amount")).toBeNull();
    const s = getSnapshotState();
    expect(s.ap!.gateOk!["pack:f1"]).toMatchObject({ sig: "abc", reason: "Checked the contract amount" });
    expect(s.ap!.workpaper!.at(-1)).toMatchObject({ kind: "override", ref: "pack:f1" });
  });
});
