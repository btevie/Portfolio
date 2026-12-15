import { describe, expect, it } from "vitest";
import { invoice, line } from "./audit/eval/fixtures";
import type { AuditResult } from "./audit/types";
import { createSeedState } from "./data/seed";
import { DECISION_FOR, planBulk, queueCsv, queueKey, rankFindings } from "./findings-queue";
import type { AppState, AuditFinding, Confidence, Invoice } from "./types";

const F = (inv: Invoice, key: string, amount: string, confidence: Confidence = "high", o: Partial<AuditFinding> = {}): AuditFinding => ({
  id: `${inv.id}:${key}`, invoiceId: inv.id, ruleId: "price_history", classification: "REVIEW_NEEDED", severity: "medium", title: key, explanation: "", expected: "€10.00", actual: "€20.00",
  difference: "+€10.00", evidence: [], confidence, confidenceReason: "", uncertainty: "", recommendedAction: "", amountAtRisk: amount, ...o,
});
const setup = (cur: Record<string, "EUR" | "USD">, findings: Record<string, AuditFinding[]>, patch: Partial<AppState> = {}) => {
  const invoices = Object.keys(cur).map((id) => invoice({ id, number: `N-${id}`, currency: cur[id], lines: [line("Plan", "1", "10.00")] }));
  const audits = Object.fromEntries(invoices.map((i) => [i.id, { invoiceId: i.id, findings: (findings[i.id] ?? []).map((f) => ({ ...f, invoiceId: i.id })) } as unknown as AuditResult]));
  return { state: { ...createSeedState(), invoices, vendors: [], recovery: [], decisions: {}, ...patch } as AppState, audits, invoices };
};
const a = invoice({ id: "a" }), b = invoice({ id: "b" });

describe("ranking", () => {
  it("orders by amount × confidence, exactly, and breaks ties by id", () => {
    const { state, audits } = setup({ a: "EUR", b: "EUR" }, { a: [F(a, "big-low", "100.00", "low"), F(a, "mid-high", "40.00", "high")], b: [F(b, "z", "20.00", "high"), F(b, "y", "20.00", "high")] });
    const [lane] = rankFindings(state, audits);
    expect(lane.items.map((i) => i.finding.title)).toEqual(["mid-high", "big-low", "y", "z"]); // 40 > 30 > 20 = 20
    expect(lane.items[1].score).toBe("30.0000");
    expect(lane.atStake).toBe("180.00");
  });
  it("never compares or sums across currencies", () => {
    const { state, audits } = setup({ a: "EUR", b: "USD" }, { a: [F(a, "eur", "5.00")], b: [F(b, "usd1", "900.00"), F(b, "usd2", "1.00")] });
    const lanes = rankFindings(state, audits);
    expect(lanes.map((l) => l.currency)).toEqual(["USD", "EUR"]);
    expect(lanes.map((l) => l.atStake)).toEqual(["901.00", "5.00"]);
    expect(lanes[1].items).toHaveLength(1);
  });
  it("does not depend on input order", () => {
    const fs = [F(a, "p", "3.00"), F(a, "q", "9.00", "medium"), F(a, "r", "6.00")];
    const x = setup({ a: "EUR" }, { a: fs }), y = setup({ a: "EUR" }, { a: [...fs].reverse() });
    expect(rankFindings(x.state, x.audits)[0].items.map((i) => i.id)).toEqual(rankFindings(y.state, y.audits)[0].items.map((i) => i.id));
  });
  it("splits decide-now from held, and leaves out dismissed, informational, credit notes and simulated bills", () => {
    const base = setup({ a: "EUR" }, { a: [F(a, "open", "5.00"), F(a, "held", "6.00"), F(a, "gone", "7.00"), F(a, "note", "0.00", "high", { informational: true })] });
    const s = { ...base.state, decisions: { "a:held": "held", "a:gone": "dismissed" } } as AppState;
    expect(rankFindings(s, base.audits, "decide")[0].items.map((i) => i.finding.title)).toEqual(["open"]);
    expect(rankFindings(s, base.audits, "held")[0].items.map((i) => i.finding.title)).toEqual(["held"]);
    expect(rankFindings(s, base.audits, "all")[0].items).toHaveLength(3);
    const credit = setup({ a: "EUR" }, { a: [F(a, "c", "5.00")] });
    credit.state.invoices[0] = { ...credit.state.invoices[0], isCredit: true };
    expect(rankFindings(credit.state, credit.audits)).toEqual([]);
  });
});

describe("bulk plans", () => {
  const { state, audits } = setup({ a: "EUR" }, { a: [F(a, "one", "5.00"), F(a, "two", "6.00"), F(a, "three", "7.00")] }, {
    decisions: { "a:two": "confirmed" }, recovery: [{ id: "r1", findingId: "a:three", status: "disputed" }] as never,
  });
  const items = rankFindings(state, audits, "all")[0].items;
  const all = new Set(items.map((i) => i.id));
  it("approves what is not already approved and says what it skipped", () => {
    const p = planBulk(items, all, "confirm");
    expect(p.ids.sort()).toEqual(["a:one", "a:three"]);
    expect(p.skipped).toEqual([{ id: "a:two", why: "Already confirmed" }]);
  });
  it("does not dismiss a finding with a running dispute", () => {
    const p = planBulk(items, all, "dismiss");
    expect(p.ids.sort()).toEqual(["a:one", "a:two"]);
    expect(p.skipped).toEqual([{ id: "a:three", why: "A dispute is running on it" }]);
  });
  it("holds, exports only what is selected, and maps to decisions", () => {
    expect(planBulk(items, new Set(["a:one"]), "hold").ids).toEqual(["a:one"]);
    expect(planBulk(items, new Set(), "export").ids).toEqual([]);
    expect(DECISION_FOR).toEqual({ confirm: "confirmed", hold: "held", dismiss: "dismissed" });
  });
  it("exports a safe CSV with the working, one row per chosen finding", () => {
    const evil = setup({ a: "EUR" }, { a: [F(a, "=HYPERLINK(1)", "5.00")] });
    const it2 = rankFindings(evil.state, evil.audits)[0].items;
    const csv = queueCsv(it2, new Set([it2[0].id]), evil.invoices).split("\r\n");
    expect(csv).toHaveLength(2);
    expect(csv[1]).toContain("'=HYPERLINK(1)");
    expect(csv[1]).toContain("€20.00 − €10.00 = +€10.00");
  });
});

describe("keys", () => {
  const idle = { typing: false, dialogOpen: false };
  it("maps single keys to actions", () => {
    expect(queueKey({ key: "x" }, idle)).toEqual({ type: "select" });
    expect(queueKey({ key: "C" }, idle)).toEqual({ type: "bulk", kind: "confirm" });
    expect(queueKey({ key: "h" }, idle)).toEqual({ type: "bulk", kind: "hold" });
    expect(queueKey({ key: "d" }, idle)).toEqual({ type: "bulk", kind: "dismiss" });
    expect(queueKey({ key: "e" }, idle)).toEqual({ type: "bulk", kind: "export" });
    expect(queueKey({ key: "A", shiftKey: true }, idle)).toEqual({ type: "all" });
    expect(queueKey({ key: "Escape" }, idle)).toEqual({ type: "clear" });
  });
  it("stays out of the way while typing, in a dialog, with modifiers, repeating or composing", () => {
    expect(queueKey({ key: "d" }, { typing: true, dialogOpen: false })).toBeNull();
    expect(queueKey({ key: "d" }, { typing: false, dialogOpen: true })).toBeNull();
    for (const m of [{ ctrlKey: true }, { metaKey: true }, { altKey: true }, { repeat: true }, { isComposing: true }, { defaultPrevented: true }, { shiftKey: true }]) expect(queueKey({ key: "d", ...m }, idle)).toBeNull();
    expect(queueKey({ key: "j" }, idle)).toBeNull(); // movement belongs to the shared list handler
  });
});
