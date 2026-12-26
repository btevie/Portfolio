import { describe, expect, it } from "vitest";
import { bill, line } from "../pro/fixtures";
import type { Invoice, Vendor } from "../types";
import { blocksPayment, masterDataGate, reviewState, scanRails, scoreRail } from "./rail-signals";

const NL = "NL91ABNA0417164300", NL2 = "NL86ABNA0417164390";
const vendor: Vendor = { id: "v-t", name: "Test Vendor BV", category: "Software", billing: "fixed", monitoring: { enabled: true, notify: false } };
const paid = (n: number, date: string, iban = NL, total = "100.00", desc = "Managed hosting plan") => bill({ id: `h${n}`, date, paymentStatus: "paid", total, lineItems: [line(desc, "1", total, total)], payDetails: { iban }, createdAt: n });
const monthly = [paid(1, "2026-06-01"), paid(2, "2026-07-01"), paid(3, "2026-08-01"), paid(4, "2026-09-01"), paid(5, "2026-10-01")];

describe("rail change", () => {
  it("scores a changed IBAN against the vendor's paid history and requires review", () => {
    const cur = bill({ id: "cur", date: "2026-11-01", total: "100.00", lineItems: [line("Managed hosting plan", "1", "100.00", "100.00")], payDetails: { iban: NL2 }, createdAt: 99 });
    const r = scoreRail(cur, [...monthly, cur], { vendor });
    expect(r.signals.map((s) => s.kind)).toContain("rail_change");
    expect(r.score).toBeGreaterThanOrEqual(45);
    expect(r.requiresReview).toBe(true);
  });
  it("is quiet when the account matches", () => {
    const cur = bill({ id: "cur", date: "2026-11-01", total: "100.00", lineItems: [line("Managed hosting plan", "1", "100.00", "100.00")], payDetails: { iban: NL }, createdAt: 99 });
    expect(scoreRail(cur, [...monthly, cur], { vendor }).signals).toEqual([]);
  });
});

describe("structure and cadence", () => {
  it("flags an unlike, much larger bill that arrives early", () => {
    const cur = bill({ id: "cur", date: "2026-10-08", total: "900.00", lineItems: [line("Emergency consultancy retainer", "1", "900.00", "900.00")], payDetails: { iban: NL }, createdAt: 99 });
    const r = scoreRail(cur, [...monthly, cur], { vendor });
    expect(r.signals.map((s) => s.kind).sort()).toEqual(["cadence_shift", "structure_shift"]);
    expect(r.score).toBe(40);
    expect(r.requiresReview).toBe(true);
  });
  it("needs three bills of history before judging structure", () => {
    const cur = bill({ id: "cur", date: "2026-08-02", total: "900.00", lineItems: [line("Something else entirely", "1", "900.00", "900.00")], createdAt: 99 });
    expect(scoreRail(cur, [paid(1, "2026-06-01"), paid(2, "2026-07-01"), cur], { vendor }).signals).toEqual([]);
  });
});

describe("split below threshold", () => {
  const mk = (id: string, date: string, total: string): Invoice => bill({ id, date, total, lineItems: [line("Consulting", "1", total, total)], createdAt: Number(id.slice(1)) });
  const set = [mk("s1", "2026-11-02", "4800.00"), mk("s2", "2026-11-04", "4700.00"), mk("s3", "2026-11-05", "100.00")];
  it("scores every bill in a cluster that passes the limit together, with exact sums", () => {
    const r = scanRails(set, [vendor], { forensic: { thresholds: { EUR: "5000" } } });
    expect(Object.keys(r).sort()).toEqual(["s1", "s2"]);
    expect(r.s1.signals[0].evidence[0]).toContain("9500.00 EUR");
    expect(r.s1.requiresReview).toBe(true);
  });
  it("does nothing without a limit, or when the sum stays under it", () => {
    expect(scanRails(set, [vendor], {})).toEqual({});
    expect(scanRails(set, [vendor], { forensic: { thresholds: { EUR: "20000" } } })).toEqual({});
  });
});

describe("human review gate", () => {
  const cur = bill({ id: "cur", date: "2026-11-01", total: "100.00", lineItems: [line("Managed hosting plan", "1", "100.00", "100.00")], payDetails: { iban: NL2 }, createdAt: 99 });
  const all = [...monthly, cur];
  const r = scoreRail(cur, all, { vendor });
  it("blocks payment until the exact signals are cleared", () => {
    expect(reviewState(r, undefined)).toBe("needs_review");
    expect(blocksPayment(r, undefined)).toBe(true);
    expect(blocksPayment(r, { sig: r.sig, decision: "cleared", on: "2026-11-02" })).toBe(false);
    expect(blocksPayment(r, { sig: r.sig, decision: "escalated", on: "2026-11-02" })).toBe(true);
  });
  it("a review of different signals does not count", () => {
    expect(blocksPayment(r, { sig: "stale", decision: "cleared", on: "2026-11-02" })).toBe(true);
  });
  it("master data cannot change while changed details are unreviewed", () => {
    const scores = scanRails(all, [vendor]);
    expect(masterDataGate(scores, undefined, "v-t")).toMatchObject({ allowed: false, blockedInvoiceIds: ["cur"] });
    expect(masterDataGate(scores, { cur: { sig: scores.cur.sig, decision: "cleared", on: "2026-11-02" } }, "v-t").allowed).toBe(true);
    expect(masterDataGate(scores, undefined, "other").allowed).toBe(true);
  });
});
