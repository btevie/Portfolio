import { beforeEach, describe, expect, it, vi } from "vitest";
import { invoice, line, vendor } from "./audit/eval/fixtures";
import { contractCountdowns } from "./contract-end";
import { createSeedState } from "./data/seed";
import { actions, getSnapshotState, setRepository } from "./data/store";
import { validateFxCharged } from "./bill-ops";
import type { AppState, Vendor } from "./types";

const memoryRepo = (initial: AppState) => { let saved = initial; return { load: () => ({ state: saved, dropped: 0 }), save: (s: AppState) => { saved = s; return true; }, clear: () => {} }; };
beforeEach(() => { vi.stubGlobal("window", { localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} }, addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => true }); });

const bill = invoice({ id: "b1", lines: [line("Licence", "1", "100.00")] });
const start = (): AppState => ({ ...createSeedState(), invoices: [bill], vendors: [vendor], recovery: [], decisions: {}, decisionReasons: {} });

describe("bulk decisions", () => {
  it("confirms, holds and dismisses many findings with one undo each", () => {
    setRepository(memoryRepo(start()));
    actions.bulkDecide(["a", "b", "c"], "held");
    expect(getSnapshotState().decisions).toEqual({ a: "held", b: "held", c: "held" });
    actions.bulkDecide(["a"], "confirmed");
    actions.bulkDecide(["b"], "dismissed");
    expect(getSnapshotState().decisions).toEqual({ a: "confirmed", b: "dismissed", c: "held" });
    actions.undo();
    expect(getSnapshotState().decisions.b).toBe("held");
  });
  it("does nothing for an empty selection", () => {
    setRepository(memoryRepo(start()));
    actions.bulkDecide([], "held");
    expect(getSnapshotState().decisions).toEqual({});
  });
});

describe("conversion record", () => {
  const ok = { from: "USD" as const, amount: "110.00", rate: "0.92", refRate: "0.90" };
  it("saves, replaces and removes it, and refuses nonsense", () => {
    setRepository(memoryRepo(start()));
    expect(actions.setFxCharged("b1", ok)).toBeNull();
    expect(getSnapshotState().invoices[0].fxCharged).toEqual(ok);
    expect(actions.setFxCharged("b1", { ...ok, from: "EUR" })).toMatch(/differ/);
    expect(actions.setFxCharged("b1", { ...ok, rate: "0" })).toMatch(/rate/);
    expect(actions.setFxCharged("nope", ok)).toMatch(/no longer exists/);
    expect(getSnapshotState().invoices[0].fxCharged).toEqual(ok);
    expect(actions.setFxCharged("b1", null)).toBeNull();
    expect(getSnapshotState().invoices[0].fxCharged).toBeUndefined();
  });
  it("validates every field", () => {
    expect(validateFxCharged(bill, ok)).toBeNull();
    expect(validateFxCharged(bill, { ...ok, amount: "-1" })).toMatch(/price/);
    expect(validateFxCharged(bill, { ...ok, refRate: "x" })).toMatch(/reference/);
    expect(validateFxCharged(bill, { ...ok, refDate: "2026-13-40" })).toMatch(/date/);
  });
});

describe("renewal notice windows", () => {
  const v = (end: string, noticeDays?: number): Vendor => ({ ...vendor, contract: { renewalDate: end, ...(noticeDays !== undefined ? { noticeDays } : {}) } });
  const now = Date.UTC(2026, 10, 7);
  const usd = invoice({ id: "u", currency: "USD", date: "2026-10-01", lines: [line("Licence", "1", "50.00")] });
  const eur = invoice({ id: "e", currency: "EUR", date: "2026-11-01", lines: [line("Licence", "1", "80.00")] });
  it("labels open, closing and passed windows", () => {
    expect(contractCountdowns([v("2027-01-20")], now)[0]).toMatchObject({ phase: "open", noticeEntered: false });
    expect(contractCountdowns([v("2026-12-15")], now)[0].phase).toBe("closing"); // cancel by 15 Nov, 8 days away
    expect(contractCountdowns([v("2026-11-20")], now)[0].phase).toBe("passed");
  });
  it("uses the notice the person entered, literally", () => {
    const [c] = contractCountdowns([v("2026-12-31", 60)], now);
    expect(c).toMatchObject({ noticeEntered: true, noticeDays: 60, cancelBy: "2026-11-01", phase: "passed" });
  });
  it("shows the latest bill in its own currency, never converted or summed", () => {
    const [c] = contractCountdowns([v("2026-12-31")], now, 120, [usd, eur]);
    expect(c.lastBill).toMatchObject({ amount: eur.total, currency: "EUR" });
    expect(c.lastBill?.label).toContain("€");
    expect(contractCountdowns([v("2026-12-31")], now)[0].lastBill).toBeUndefined();
  });
});
