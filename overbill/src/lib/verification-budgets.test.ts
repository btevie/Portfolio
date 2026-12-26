import { describe, expect, it } from "vitest";
import { completenessFindings, completenessGaps, sealSpans } from "./audit/completeness";
import { canReach, MAX_SOLVES, solveBudget } from "./audit/escalation";
import { reconcileMathFindings } from "./audit/reconcile-math";
import { NO_EFFORT, priorityMinor, recoveryFloor } from "./dispute-priority";
import { lineProofs } from "./extraction/line-provenance";
import { regressions } from "./fixtures/ratchet";
import type { Invoice, InvoiceLineItem } from "./types";

const B = BigInt;
const line = (id: string, description: string, total: string): InvoiceLineItem => ({ id, description, quantity: "1", unitPrice: total, total, kind: "item" });
const lines = [line("a", "Hosting", "100.00"), line("b", "Support", "50.00")];
const text = "Hosting 1 100.00 100.00\nSupport 1 50.00 50.00\nTotal 150.00";
const bill = (over: Partial<Invoice> = {}): Invoice => ({ id: "i1", vendorId: "v1", vendorName: "Acme", number: "INV-1", date: "2026-11-01", dueDate: "2026-11-30", currency: "EUR", lineItems: lines, subtotal: "150.00", discounts: "0.00", fees: "0.00", taxAmount: "0.00", total: "150.00", paymentStatus: "unpaid", source: "upload", extraction: "text", createdAt: 1, proofVersion: 1, lineProofs: sealSpans(lineProofs({ lines, currency: "EUR", rawText: text })), ...over });

describe("escalation gate", () => {
  it("never shuts on amounts that do have an answer", () => {
    // Every subset of two or more of a few amounts, with and without the one-cent tolerance.
    const amounts = [125, 300, 455, 700, 995, 1250];
    for (let mask = 0; mask < 64; mask++) {
      const picked = amounts.filter((_, i) => mask & (1 << i));
      if (picked.length < 2) continue;
      const sum = picked.reduce((a, c) => a + c, 0);
      for (const off of [-1, 0, 1]) expect(canReach(amounts, sum + off, 1)).toBe(true);
    }
  });
  it("shuts when no answer is possible", () => {
    expect(canReach([500, 900], 1000, 1)).toBe(false); // the two smallest already overshoot
    expect(canReach([100, 200], 1000, 1)).toBe(false); // everything together falls short
    expect(canReach([500, 500, 1000], 1250, 1)).toBe(false); // no multiple of 500 is near 1250
  });
  it("stops after its budget", () => {
    const spend = solveBudget();
    expect(Array.from({ length: MAX_SOLVES + 2 }, spend).filter(Boolean)).toHaveLength(MAX_SOLVES);
  });
  it("still finds a labelled rollup and one that sums every other line", () => {
    const rolled = [line("a", "Power", "20.00"), line("b", "Gas", "30.00"), line("c", "Water", "25.00"), line("s", "Service package", "50.00")];
    expect(reconcileMathFindings(bill({ lineItems: rolled, total: "125.00" }))).toHaveLength(1);
    const all = [line("a", "Power", "20.00"), line("b", "Gas", "30.00"), line("s", "Charges", "50.00")];
    expect(reconcileMathFindings(bill({ lineItems: all, total: "100.00" }))).toHaveLength(1);
  });
});

describe("proof of absence", () => {
  it("passes a fully sourced bill", () => expect(completenessGaps(bill())).toEqual([]));
  it("gives a new set of gaps its own id, so an old dismissal does not hide it", () => {
    const id = (over: Partial<Invoice>) => completenessFindings(bill(over), [])[0].id;
    expect(id({ number: "" })).not.toBe(id({ vendorName: "" }));
  });
  it("names a missing anchor, a switched-off check, a missing line and a changed source", () => {
    expect(completenessGaps(bill({ number: "" }))).toEqual(["No invoice number."]);
    expect(completenessGaps(bill(), ["arithmetic"])[0]).toMatch(/switched off/);
    expect(completenessGaps(bill({ lineItems: [] }))[0]).toMatch(/No line items/);
    expect(completenessGaps(bill({ lineProofs: [] }))).toHaveLength(2);
    const tampered = bill();
    tampered.lineProofs![0].fields.total.span!.text = "999.00";
    expect(completenessGaps(tampered)[0]).toMatch(/no longer matches/);
  });
  it("accepts the person's confirmation in place of spans, and leaves older bills alone", () => {
    expect(completenessGaps(bill({ lineProofs: [], figuresConfirmed: "15000:15000" }))).toEqual([]);
    expect(completenessGaps(bill({ lineProofs: undefined, proofVersion: undefined }))).toEqual([]);
  });
});

describe("dispute priority", () => {
  const f = { amountAtRisk: "100.00", confidence: "low" as const, ruleId: "price_history" as const };
  it("uses the certain floor, and nothing when the interval is withheld", () => {
    expect(recoveryFloor(B(10000), { kind: "range", minMinor: B(4000), maxMinor: B(12000), reasons: [] })).toBe(B(4000));
    expect(recoveryFloor(B(10000), { kind: "withheld", reasons: [] })).toBe(B(0));
  });
  it("shares the floor between a bill's findings and prices a minute in the bill's currency", () => {
    const range = { kind: "range" as const, minMinor: B(9000), maxMinor: B(20000), reasons: [] };
    expect(recoveryFloor(B(10000), range, B(20000))).toBe(B(4500));
    expect(priorityMinor({ ...f, amountAtRisk: "1000" }, "JPY", null, { centsPerMinute: 200, frictionPct: 0 })).toBe(B(1000 - 2 * 30));
  });
  it("takes off effort and friction in whole cents", () => {
    expect(priorityMinor(f, "EUR", null, NO_EFFORT)).toBe(B(10000));
    expect(priorityMinor(f, "EUR", null, { centsPerMinute: 50, frictionPct: 25 })).toBe(B(10000 - 2500 - 1500));
  });
});

describe("ratchet", () => {
  const base = { golden: { signs: { right: 10, of: 11 }, abstention: { right: 8, of: 10, silent: ["x"] } } };
  it("passes equal or better and fails fewer right, fewer cases or a new silent miss", () => {
    expect(regressions({ golden: { signs: { right: 11, of: 11 }, abstention: { right: 8, of: 10, silent: ["x"] } } }, base)).toEqual([]);
    expect(regressions({ golden: { signs: { right: 9, of: 9 }, abstention: { right: 8, of: 10, silent: ["y"] } } }, base)).toHaveLength(3);
  });
});
