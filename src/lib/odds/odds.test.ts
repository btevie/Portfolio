import { describe, expect, it } from "vitest";
import type { Invoice, RecoveryRecord } from "../types";
import { checkProof, makeProof } from "./attestation";
import { billVaR, monthlyTotals, steadiness } from "./bill-risk";
import { caseChain } from "./case-chain";
import { chargeMix, entropy } from "./charge-mix";
import { counterOffer } from "./counter-offer";
import { simulateDeductible } from "./deductible-sim";
import { suggestTone } from "./letter-bandit";

const bill = (date: string, lines: [string, string][], id = date): Invoice => ({
  id, vendorId: "v", vendorName: "Telco", number: id, date, dueDate: date, currency: "EUR", subtotal: "0", discounts: "0", fees: "0", taxAmount: "0",
  total: String(lines.reduce((a, [, t]) => a + Number(t), 0)), paymentStatus: "unpaid", source: "upload", createdAt: 1,
  lineItems: lines.map(([description, total], n) => ({ id: `${id}-${n}`, description, quantity: "1", unitPrice: total, total, kind: "item" as const })),
});

describe("charge mix", () => {
  const usual: [string, string][] = [["Data usage January", "40"], ["Line rental", "10"]];
  const past = ["2026-01-01", "2026-02-01", "2026-03-01"].map((d) => bill(d, usual));
  it("measures entropy in bits", () => { expect(entropy([1, 1])).toBeCloseTo(1); expect(entropy([5])).toBe(0); });
  it("flags fees expanding while usage drops, though the total is unchanged", () => {
    const m = chargeMix([...past, bill("2026-04-01", [["Data usage April", "20"], ["Line rental", "10"], ["Network fee", "10"], ["Admin fee", "10"]])])!;
    expect(m.splitUp).toBe(true); expect(m.moved).toBe(true);
    expect(m.shifts[0]).toMatchObject({ before: 80, now: 40 });
  });
  it("stays quiet when only the month name changes, and needs history", () => {
    const m = chargeMix([...past, bill("2026-04-01", [["Data usage April", "40"], ["Line rental", "10"]])])!;
    expect(m.drift).toBeCloseTo(0); expect(m.moved).toBe(false);
    expect(chargeMix(past)).toBeNull();
  });
});

describe("bill risk", () => {
  it("counts empty months, skips the current one and reads the tail", () => {
    const list = [bill("2026-01-05", [["a", "100"]]), bill("2026-03-05", [["a", "300"]]), bill("2026-07-05", [["a", "999"]])];
    expect(monthlyTotals(list, "EUR", "2026-07-20")).toEqual([100, 0, 300, 0, 0, 0]);
    expect(billVaR([100, 0, 300, 0, 0, 0])).toMatchObject({ var95: 300, cvar95: 300, thin: true });
    expect(billVaR([1, 2])).toBeNull();
  });
  it("labels identical bills without dividing by zero", () => {
    const list = ["2026-01-01", "2026-02-01", "2026-03-01"].map((d) => bill(d, [["a", "9.99"]]));
    expect(steadiness(list, "EUR")[0]).toMatchObject({ ratio: null, label: "Same every time" });
  });
});

describe("deductible simulation", () => {
  const base = { visitsPerYear: 6, typicalCost: 120, spread: "medium" as const, deductible: 385, used: 0, fromMonth: 1 };
  it("only ever gets more likely, and repeats exactly", () => {
    const r = simulateDeductible(base);
    r.byMonth.reduce((last, m) => { expect(m.chance).toBeGreaterThanOrEqual(last); return m.chance; }, 0);
    expect(simulateDeductible(base)).toEqual(r);
  });
  it("handles no visits and an already used deductible", () => {
    expect(simulateDeductible({ ...base, visitsPerYear: 0 }).byYearEnd).toBe(0);
    expect(simulateDeductible({ ...base, used: 385 }).likelyMonth).toBe(1);
  });
});

const rec = (id: string, status: RecoveryRecord["status"], extra: Partial<RecoveryRecord> = {}): RecoveryRecord =>
  ({ id, vendorId: "v", vendorName: "Telco", title: "t", amount: "20.00", currency: "EUR", status, notes: "", createdAt: "2026-01-01", updatedAt: "2026-02-01", ...extra });

describe("case chain", () => {
  const move = (from: RecoveryRecord["status"], to: RecoveryRecord["status"], day: string, n: number) => [
    { id: `c${day}${n}`, at: `${day}T10:00:00Z`, kind: "note" as const, text: "", date: day },
    { id: `s${day}${n}`, at: `${day}T10:00:00Z`, kind: "status" as const, text: "", from, to },
  ];
  it("gives the share paid and the expected days from each stage", () => {
    const list = [1, 2, 3, 4, 5, 6].map((n) => rec(`r${n}`, n <= 3 ? "recovered" : "dismissed",
      { events: [...move("flagged", "disputed", "2026-01-03", n), ...move("disputed", n <= 3 ? "recovered" : "dismissed", "2026-01-13", n)] }));
    const { stages } = caseChain(list);
    expect(stages[0]).toMatchObject({ stage: "flagged", paid: 0.5, days: 12 });
    expect(stages[1]).toMatchObject({ stage: "disputed", paid: 0.5, days: 10 });
  });
  it("says nothing under five closed cases", () => expect(caseChain([rec("a", "recovered")]).stages).toEqual([]));
});

describe("letter tones", () => {
  const kind = () => "Telecom";
  it("waits for results, then favours the tone that worked", () => {
    expect(suggestTone([], rec("x", "flagged"), kind, "2026-03-01")).toBeNull();
    const history = Array.from({ length: 30 }, (_, n) => rec(`h${n}`, n < 15 ? "recovered" : "disputed", n < 15
      ? { letterTone: "firm", confirmedAmount: "20.00" }
      : { letterTone: "polite", events: [{ id: "e", at: "2026-01-02T00:00:00Z", kind: "vendor_response", text: "no", outcome: "rejected" }] }));
    expect(suggestTone(history, rec("x", "flagged"), kind, "2026-03-01")?.tone).toBe("firm");
  });
});

describe("counter-offer", () => {
  it("splits the room between the two walk-aways", () => {
    expect(counterOffer({ claimCents: 2664, offerCents: 1500, batnaCents: 1200, winBps: 6000, vendorCostCents: 1000 })).toEqual({ verdict: "counter", counterCents: 1899, floorCents: 1200, ceilingCents: 2598 });
    expect(counterOffer({ claimCents: 2664, offerCents: 2000, batnaCents: 1200, winBps: 6000, vendorCostCents: 1000 }).verdict).toBe("accept");
  });
});

describe("selective disclosure", () => {
  it("verifies openings and catches edits", async () => {
    const { proof, key } = await makeProof({ vendor: "Telco" }, { total: "50.00" });
    expect(JSON.stringify(proof)).not.toContain("50.00");
    expect(await checkProof(proof, key)).toEqual({ intact: true, matches: ["total"], mismatches: [] });
    expect((await checkProof({ ...proof, disclosed: { vendor: "Other" } })).intact).toBe(false);
    expect((await checkProof(proof, { ...key, fields: { total: { ...key.fields.total, value: "60.00" } } })).mismatches).toEqual(["total"]);
  });
});
