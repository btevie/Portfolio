import { describe, expect, it } from "vitest";
import { startSteps } from "./get-started-steps";
import type { AppState } from "./types";

const inv = (o: object) => ({ id: "i1", isCredit: false, source: "upload", ...o });
const mk = (o: Partial<Record<keyof AppState, unknown>>) => ({ invoices: [], decisions: {}, recovery: [], ...o }) as unknown as AppState;
const done = (s: AppState) => startSteps(s).map((x) => x.done);

describe("get started steps", () => {
  it("starts with only the workspace step done", () => expect(done(mk({}))).toEqual([true, false, false, false]));
  it("ticks 'own invoice' for any non-demo invoice, even without a source field", () => {
    expect(done(mk({ invoices: [inv({})] }))[1]).toBe(true);
    expect(done(mk({ invoices: [inv({ source: undefined })] }))[1]).toBe(true);
    expect(done(mk({ invoices: [inv({ source: "demo" })] }))[1]).toBe(false);
    expect(done(mk({ invoices: [inv({ isCredit: true })] }))[1]).toBe(false);
  });
  it("ticks 'review a finding' on a real decision, not on a bare reopen", () => {
    expect(done(mk({ decisions: { f1: "dismissed" } }))[2]).toBe(true);
    expect(done(mk({ decisions: { f1: "confirmed" } }))[2]).toBe(true);
    expect(done(mk({ decisions: { f1: "open" } }))[2]).toBe(false);
  });
  it("ticks 'draft a dispute note' from the dispute event the app records", () => {
    const rec = (text: string, source?: string) => ({ id: "r", findingId: "f1", source, events: [{ kind: "disputed", text }] });
    expect(done(mk({ recovery: [rec("Dispute note sent (drafted in Overbill)")] }))[3]).toBe(true);
    expect(done(mk({ recovery: [rec("Dispute message sent (drafted in Overbill)")] }))[3]).toBe(true);
    expect(done(mk({ recovery: [rec("Rang them")] }))[3]).toBe(false);
    expect(done(mk({ recovery: [rec("Dispute note sent (drafted in Overbill)", "demo")] }))[3]).toBe(false);
  });
});

import { applyEvent } from "./recovery";
describe("get started against the real recorder", () => {
  it("ticks 'draft a dispute note' after the app records its own contacted event", () => {
    const r = applyEvent({ id: "r", vendorId: "v", vendorName: "A", title: "t", amount: "10.00", currency: "EUR", status: "flagged", notes: "", findingId: "f1", createdAt: "2026-11-01", updatedAt: "2026-11-01" } as never,
      { kind: "contacted", date: "2026-11-02", text: "Dispute note sent (drafted in Overbill)" }, "2026-11-02");
    expect(startSteps(mk({ recovery: [r] }))[3].done).toBe(true);
  });
});
