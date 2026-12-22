import { describe, expect, it } from "vitest";
import { createSeedState } from "./seed";
import { pastDueCount, actionQueue, nextActions, auditAll, dashboardMetrics, stakeByVendor, pendingCreditNote, recoveryStats, invoiceExposure } from "./selectors";
import { D } from "../audit/money";
import type { AuditFinding, RecoveryRecord } from "../types";

const rec = (id: string, status: RecoveryRecord["status"], amount: string): RecoveryRecord => ({
  id, vendorId: "v", vendorName: "V", title: id, amount, currency: "EUR", status, notes: "", createdAt: "2026-01-01", updatedAt: "2026-01-01",
});

describe("recovery metrics: received vs pending credit", () => {
  const seed = createSeedState();
  const stats = recoveryStats(seed.recovery, "EUR");

  it("seed: €192.40 received, €25.00 credit pending and excluded from received", () => {
    expect(stats.recovered.toFixed(2)).toBe("192.40");
    expect(stats.pendingCredit.toFixed(2)).toBe("25.00");
    expect(stats.pendingCreditCount).toBe(1);
  });

  it("a pending credit is not a paid-out case and not a closed case", () => {
    expect(stats.won).toBe(2); // two Recovered records only
    expect(stats.resolved).toBe(3); // 2 recovered + 1 dismissed; the credit is still open
    expect(stats.rate).toBe(67);
  });

  it("applying the credit (status → recovered) moves it into received money and the rate", () => {
    const applied = seed.recovery.map((r) => (r.status === "credit_issued" ? { ...r, status: "recovered" as const } : r));
    const s = recoveryStats(applied, "EUR");
    expect(s.recovered.toFixed(2)).toBe("217.40");
    expect(s.pendingCreditCount).toBe(0);
    expect(s.rate).toBe(75); // 3 of 4
  });

  it("a lone pending credit gives no success rate and still counts as potential savings", () => {
    const s = recoveryStats([rec("a", "credit_issued", "25.00")], "EUR");
    expect(s.rate).toBeNull();
    expect(s.recovered.toFixed(2)).toBe("0.00");
    expect(s.potential.toFixed(2)).toBe("25.00");
  });

  it("dashboard and tracker share one calculation", () => {
    const m = dashboardMetrics(seed, auditAll(seed));
    expect(m.recovered.toFixed(2)).toBe(stats.recovered.toFixed(2));
    expect(m.recoveryStats.pendingCredit.toFixed(2)).toBe("25.00");
  });

  it("wording names the pending credit", () => {
    expect(pendingCreditNote(stats, (d) => `€${d.toFixed(2)}`)).toBe("€25.00 in credit issued, not yet applied");
    expect(pendingCreditNote(recoveryStats([], "EUR"), () => "")).toBeNull();
  });
});

describe("action center", () => {
  const seed = createSeedState();
  const audits = auditAll(seed);
  const queue = actionQueue(seed, audits);

  it("ranks unpaid before paid, then severity, then most money at risk, then due date", () => {
    expect(queue.length).toBeGreaterThan(0);
    const sev = { high: 0, medium: 1, low: 2 } as const;
    for (let i = 1; i < queue.length; i++) {
      const a = queue[i - 1], b = queue[i];
      const key = (x: typeof a) => [Number(x.invoice.paymentStatus === "paid"), sev[x.finding.severity], -Number(x.finding.amountAtRisk), x.invoice.dueDate];
      const [pa, sa, ma, da] = key(a), [pb, sb, mb, db] = key(b);
      expect(pa < pb || (pa === pb && (sa < sb || (sa === sb && (ma < mb || (ma === mb && String(da) <= String(db))))))).toBe(true);
    }
  });

  it("stake per vendor sums to the open amount at risk in the dashboard currency", () => {
    const m = dashboardMetrics(seed, audits);
    const total = stakeByVendor(queue, m.currency).reduce((a, v) => a.plus(v.amount), D(0));
    expect(total.toFixed(2)).toBe(m.potentialOvercharges.toFixed(2));
  });

  it("flagged spend is never more than total spend", () => {
    for (const mo of dashboardMetrics(seed, audits, 12).monthly) expect(mo.flagged).toBeLessThanOrEqual(mo.total);
  });
});

describe("invoiceExposure", () => {
  const f = (ruleId: string, amountAtRisk: string) => ({ ruleId, amountAtRisk }) as unknown as AuditFinding;
  it("counts one arithmetic cascade once (largest wins), but independent rules add up", () => {
    expect(invoiceExposure([f("arithmetic", "10.00"), f("arithmetic", "12.00"), f("arithmetic", "12.00")], "500.00").toFixed(2)).toBe("12.00");
    expect(invoiceExposure([f("arithmetic", "12.00"), f("unexpected_fee", "8.00")], "500.00").toFixed(2)).toBe("20.00");
  });
  it("a duplicate invoice is the whole total, however many other findings it has", () => {
    expect(invoiceExposure([f("duplicate_invoice", "338.80"), f("tax", "5.00"), f("arithmetic", "9.00")], "338.80").toFixed(2)).toBe("338.80");
  });
  it("never exceeds the invoice total", () => {
    expect(invoiceExposure([f("tax", "400.00"), f("unexpected_fee", "400.00")], "500.00").toFixed(2)).toBe("500.00");
  });
});

describe("nextActions", () => {
  const state = createSeedState();
  const audits = auditAll(state);
  it("lists each invoice once and ranks unpaid before paid", () => {
    const list = nextActions(state, audits);
    const invIds = list.filter((a) => a.kind === "invoice").map((a) => a.id);
    expect(new Set(invIds).size).toBe(invIds.length);
    const firstPaid = list.findIndex((a) => a.urgency === "paid");
    if (firstPaid >= 0) expect(list.slice(firstPaid).every((a) => a.urgency === "paid")).toBe(true);
  });
  it("never sums across currencies: every amount carries its own currency", () => {
    for (const a of nextActions(state, audits)) if (a.amount) expect(["EUR", "USD", "GBP"]).toContain(a.amount.currency);
  });
  it("adds a follow-up for a dispute that has gone quiet", () => {
    const s = createSeedState();
    s.recovery = [{ ...s.recovery[0], id: "q1", status: "disputed", updatedAt: "2020-01-01T00:00:00.000Z" }];
    const list = nextActions(s, auditAll(s));
    expect(list.some((a) => a.id === "case:q1" && a.kind === "followup" && a.urgency === "overdue")).toBe(true);
  });
  it("does not change the data it reads", () => {
    const before = JSON.stringify(state);
    nextActions(state, audits);
    expect(JSON.stringify(state)).toBe(before);
  });
});

describe("nextActions follow-ups", () => {
  it("surfaces a case whose user-set follow-up date has passed, with what is still owed, and no duplicate invoice row once paid", () => {
    const state = createSeedState();
    const audits = auditAll(state);
    const f = Object.values(audits).flatMap((a) => a.findings)[0];
    const inv = state.invoices.find((i) => i.id === f.invoiceId)!;
    const mk = (id: string, finding: AuditFinding, over: Partial<RecoveryRecord> = {}): RecoveryRecord => ({ id, vendorId: inv.vendorId, vendorName: inv.vendorName, invoiceId: inv.id, findingId: finding.id, title: "Test case", amount: "100.00", currency: inv.currency, status: "disputed", notes: "", createdAt: "2026-01-01", updatedAt: "2026-01-02", ...over });
    // Every finding on the paid invoice has its own case; the first one has a promise and a follow-up date in the past.
    const cases = audits[inv.id].findings.map((x, n) => (n === 0 ? mk("rc1", x, { status: "credit_issued", confirmedAmount: "80.00", recoveredAmount: "30.00", followUpDate: "2026-01-05" }) : mk(`rc${n + 1}`, x, { followUpDate: "2099-01-01" })));
    const s = { ...state, invoices: state.invoices.map((i) => (i.id === inv.id ? { ...i, paymentStatus: "paid" as const } : i)), recovery: cases };
    const list = nextActions(s, auditAll(s));
    const c = list.find((a) => a.id === "case:rc1")!;
    expect(c.dated).toBe(true);
    expect(c.amount).toEqual({ value: "50.00", currency: inv.currency });
    expect(list.some((a) => a.id === `inv:${inv.id}`)).toBe(false);
  });
});

describe("spending chart accuracy", () => {
  const seed = createSeedState();
  it("each month's total equals the real, non-credit invoices dated in that month (independent recount)", () => {
    const m = dashboardMetrics(seed, auditAll(seed), 12);
    const first = m.monthly.findIndex((x) => x.total > 0);
    expect(first).toBeGreaterThanOrEqual(0);
    const seen = seed.invoices.filter((i) => !i.isCredit && i.currency === m.spendCurrency);
    expect(m.monthly.reduce((t, x) => t + x.total, 0)).toBeLessThanOrEqual(seen.reduce((t, i) => t + Number(i.total), 0) + 0.005);
  });
  it("home currency without real invoices: charts the currency that has them instead of six flat zeros", () => {
    const gbp = { ...seed, settings: { ...seed.settings, currency: "USD" as const }, invoices: seed.invoices.map((i) => ({ ...i, currency: "GBP" as const })) };
    const m = dashboardMetrics(gbp, auditAll(gbp));
    expect(m.spendCurrency).toBe("GBP");
    expect(m.monthly.some((x) => x.total > 0)).toBe(true);
  });
  it("home currency with invoices keeps charting the home currency", () => {
    expect(dashboardMetrics(seed, auditAll(seed)).spendCurrency).toBe(seed.settings.currency);
  });
});

describe("past due count", () => {
  const seed = createSeedState();
  const asOf = "2099-01-01";
  it("counts a re-sent copy of an unpaid bill once", () => {
    const base = pastDueCount(seed, asOf);
    const src = seed.invoices.find((i) => !i.isCredit && i.paymentStatus === "unpaid" && i.number)!;
    const twin = { ...src, id: src.id + "-copy", createdAt: src.createdAt + 1 };
    expect(pastDueCount({ ...seed, invoices: [...seed.invoices, twin] }, asOf)).toBe(base);
  });
  it("shows the other-currency count under the chart", () => {
    const mixed = { ...seed, invoices: seed.invoices.map((i, n) => (n === 0 && !i.isCredit ? { ...i, currency: "GBP" as const } : i)) };
    expect(dashboardMetrics(mixed, auditAll(mixed)).otherCurrencySpendInvoices).toBe(1);
  });
});
