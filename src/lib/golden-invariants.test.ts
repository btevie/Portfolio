/** Golden figures: exact values worked out by hand. A change here means the maths changed. */
import { describe, expect, it } from "vitest";
import { D, str2, sum } from "./audit/money";
import { creditBalanceByCurrency, allCreditPositions } from "./credits";
import { createSeedState } from "./data/seed";
import { auditAll, atStakeByCurrency, stakeSplit } from "./data/selectors";
import { synth } from "./data/testref/synth";
import { parseStoredState } from "./data/validate-state";
import { escalationFor } from "./escalation";
import { findDuplicatePayments, type BankTx } from "./payments/match";
import { prioritise } from "./payments/priority";
import { matchSettlements } from "./payments/settle";
import { cycleAnalytics } from "./quant/cycle";
import { digitTest } from "./quant/digits";
import { spendBreakdown } from "./quant/spend";
import { centsToString, toCents } from "./quant/extreme/core";
import * as take from "./quant/takeaways";
import type { AppState, Invoice, RecoveryRecord } from "./types";
import { eProcess } from "@/quant/frontier/eValueMartingale";
import { buildComplex, decompose } from "@/quant/frontier/hodgeLedger";
import { fisherRaoGaussian } from "@/quant/frontier/infoGeometry";
import { ASSUMED, solve } from "@/quant/frontier/optimalStopping";

const base = synth(1)[0];
const bill = (id: string, p: Partial<Invoice> = {}): Invoice => ({ ...base, id, vendorId: "v", vendorName: "Acme Cloud", number: `AC-${id}`, date: "2026-10-01", dueDate: "2026-12-20", currency: "EUR", total: "100.10", subtotal: "100.10", paymentStatus: "unpaid", ...p });
const dispute = (id: string, p: Partial<RecoveryRecord> = {}): RecoveryRecord => ({ id, vendorId: "v", vendorName: "Acme Cloud", title: id, amount: "40.20", currency: "EUR", status: "disputed", notes: "", createdAt: "2026-11-01", updatedAt: "2026-12-05", ...p });
const stateWith = (p: Partial<AppState>): AppState => ({ ...createSeedState(), invoices: [], recovery: [], credits: [], decisions: {}, ...p });
const tx = (amount: string, description: string, line = 2, date = "2026-11-03"): BankTx => ({ amount, description, line, date });
const NOW = Date.parse("2026-12-06T12:00:00Z");

describe("exact-cent ledger maths", () => {
  it("adds without floating error", () => {
    expect(str2(sum(Array.from({ length: 1000 }, () => D("0.10"))))).toBe("100.00");
    expect(str2(D("1.005"))).toBe("1.01");
    expect(centsToString(toCents("0.10") + toCents("0.20"))).toBe("0.30");
  });
  it("splits the money at stake to the cent, one currency at a time", () => {
    const s = createSeedState(), audits = auditAll(s);
    for (const t of stakeSplit(s, audits)) expect(t.disputed.plus(t.drafted).plus(t.noCase).toFixed(2)).toBe(t.total.toFixed(2));
    const currencies = atStakeByCurrency(s, audits).totals.map((t) => t.currency);
    expect(new Set(currencies).size).toBe(currencies.length);
  });
  it("keeps credit balances apart by currency", () => {
    const s = stateWith({ invoices: [bill("a", { isCredit: true, total: "10.00" }), bill("b", { isCredit: true, total: "7.00", currency: "USD" })] });
    expect(creditBalanceByCurrency(allCreditPositions(s)).map((t) => `${t.currency} ${t.amount.toFixed(2)}`)).toEqual(["EUR 10.00", "USD 7.00"]);
  });
});

describe("dispute age and contact lag", () => {
  const sent = dispute("d", { events: [{ id: "1", at: "2026-11-01T10:00:00Z", kind: "disputed", text: "sent", date: "2026-11-01" }] });
  it("counts days from the first contact, across the month end", () => {
    expect(escalationFor(sent, "2026-11-15")).toMatchObject({ daysSinceSent: 14, stage: "ingebrekestelling" });
    expect(escalationFor(sent, "2026-12-06")).toMatchObject({ daysSinceSent: 35, stage: "external" });
  });
  it("measures the reply lag", () => {
    const replied = { ...sent, events: [...sent.events!, { id: "2", at: "2026-11-10T10:00:00Z", kind: "vendor_response" as const, text: "no", date: "2026-11-10" }] };
    expect(cycleAnalytics([replied], "EUR", "2026-12-06").overall.responseDays).toBe(9);
    expect(cycleAnalytics([replied], "USD", "2026-12-06").overall.cases).toBe(0);
  });
});

describe("Benford and spend analytics", () => {
  it("scores all-ones as nonconforming, with the exact deviation", () => {
    const t = digitTest(Array.from({ length: 100 }, () => "100.00"), "first")!;
    expect(t.conformity).toBe("nonconforming");
    expect(t.mad).toBeCloseTo((2 * (1 - Math.log10(2))) / 9, 12);
  });
  it("splits each month into parts that add to its total", () => {
    const line = (total: string) => [{ ...base.lineItems[0], description: "plan", total }];
    const s = spendBreakdown([["09", "10.00"], ["10", "10.00"], ["11", "25.00"]].map(([m, v]) => bill(m, { date: `2026-${m}-01`, total: v, lineItems: line(v) })), "EUR")!;
    expect(s.months.map((m) => [m.total, m.baseline, m.variable])).toEqual([[1000, 1000, 0], [1000, 1000, 0], [2500, 1000, 1500]]);
  });
});

describe("frontier golden values", () => {
  it("e-process: the first bill has p = 1 and costs 2.5% of wealth", () => expect(eProcess([5])[0].wealth).toBeCloseTo(0.975, 12));
  it("optimal stopping: a full offer is settled", () => expect(solve({ ...ASSUMED, claim: 100, offer: 4, weeks: 4, daysSent: 0 })).toMatchObject({ now: "Settle", worth: 100 }));
  it("Hodge: a three-vendor ring is pure curl", () => {
    const h = decompose(buildComplex([{ from: "a", to: "b", amount: 3 }, { from: "b", to: "c", amount: 3 }, { from: "c", to: "a", amount: 3 }]));
    expect(h.loopShare).toBeCloseTo(1, 9);
    expect(h.energy.curl).toBeCloseTo(27, 9);
  });
  it("Fisher-Rao: a pure scale change", () => expect(fisherRaoGaussian({ mu: 0, sigma: 1 }, { mu: 0, sigma: Math.E })).toBeCloseTo(Math.SQRT2, 9));
});

describe("statement settlement matching", () => {
  it("matches a quoted invoice number to the open bill, once", () => {
    const s = stateWith({ invoices: [bill("1")] });
    const m = matchSettlements([tx("100.10", "ACME AC-1"), tx("100.10", "ACME AC-1", 3)], [], s);
    expect(m).toHaveLength(1);
    expect(m[0]).toMatchObject({ kind: "bill", strength: "strong", targetId: "1" });
  });
  it("matches the unpaid remainder of a part-paid bill", () => expect(matchSettlements([tx("60.10", "AC-1")], [], stateWith({ invoices: [bill("1", { paidAmount: "40.00" })] }))).toHaveLength(1));
  it("never guesses: wrong currency, paid bill, or a vendor with two bills of that amount", () => {
    expect(matchSettlements([{ ...tx("100.10", "AC-1"), currency: "USD" }], [], stateWith({ invoices: [bill("1")] }))).toEqual([]);
    expect(matchSettlements([tx("100.10", "AC-1")], [], stateWith({ invoices: [bill("1", { paymentStatus: "paid" })] }))).toEqual([]);
    expect(matchSettlements([tx("100.10", "ACME CLOUD")], [], stateWith({ invoices: [bill("1"), bill("2", { paymentStatus: "paid" })] }))).toEqual([]);
    expect(matchSettlements([], [tx("40.20", "ACME CLOUD refund")], stateWith({ recovery: [dispute("a"), dispute("b")] }))).toEqual([]);
  });
  it("offers a refund to the waiting dispute, and not again once recorded", () => {
    const s = stateWith({ recovery: [dispute("a")] });
    const [m] = matchSettlements([], [tx("40.20", "ACME CLOUD refund")], s);
    expect(m).toMatchObject({ kind: "case", targetId: "a" });
    const done = stateWith({ recovery: [dispute("a", { amount: "80.40", events: [{ id: "1", at: "2026-11-03T00:00:00Z", kind: "received", text: "x", amount: "40.20", reference: m.reference }] })] });
    expect(matchSettlements([], [tx("40.20", "ACME CLOUD refund")], done)).toEqual([]);
  });
});

describe("priority order", () => {
  const prio = (s: AppState) => prioritise(s, auditAll(s), "2026-12-06", NOW);
  it("puts the larger of two equally urgent bills first and marks high value per currency", () => {
    const s = stateWith({ invoices: ["10.00", "20.00", "30.00", "900.00"].map((total, i) => bill(String(i), { total })) .concat(bill("u", { total: "5000.00", currency: "USD" })) });
    const rows = prio(s);
    expect(rows.filter((r) => r.highValue).map((r) => r.id)).toEqual(["3"]);
    expect(rows[0].id).toBe("3");
  });
  it("raises a dispute whose deadline is close, even if it was updated yesterday", () => {
    const [r] = prio(stateWith({ recovery: [dispute("a", { deadline: { date: "2026-12-08", label: "Reply by", source: "user" } })] }));
    expect(r).toMatchObject({ lane: "chase", urgent: true, score: 74 });
  });
});

describe("large and long histories", () => {
  it("keeps a long repeat-charge id short enough to be saved and reloaded", () => {
    const [d] = findDuplicatePayments(Array.from({ length: 60 }, (_, i) => tx("9.99", "SOME APP", i + 2)), []);
    expect(`bank:${d.id}`.length).toBeLessThanOrEqual(600);
    const s = { ...createSeedState() };
    s.recovery = [dispute("a", { findingId: `bank:${d.id}`, vendorId: s.vendors[0].id })];
    expect(parseStoredState(JSON.stringify(s))?.dropped).toBe(0);
  });
  it("matches 3,000 payments against 5,000 bills quickly", () => {
    const invoices = synth(5000, 80);
    const txs = invoices.slice(0, 3000).map((b, i) => tx(b.total, `${b.vendorName} ${b.number}`, i + 2));
    const t0 = performance.now();
    findDuplicatePayments(txs, invoices);
    matchSettlements(txs, [], stateWith({ invoices }));
    const ms = performance.now() - t0;
    console.log(`[bench] statement matching 3000 x 5000: ${ms.toFixed(0)} ms`);
    expect(ms).toBeLessThan(30_000);
  }, 60_000);
});

describe("plain-English takeaways", () => {
  it("follows the figure", () => {
    expect(take.bridgeTake(100, 80, [{ label: "Tax", delta: 5 }, { label: "Usage", delta: -25 }])).toBe("This bill is lower than the previous one, mostly from “Usage”.");
    expect(take.bandTake([10, 20], 25)).toContain("above");
    expect(take.outlierTake(-9)).toContain("below");
    expect(take.stopTake({ solution: { now: "Wait" } })).toContain("Waiting");
  });
});
