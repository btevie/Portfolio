import { describe, expect, it } from "vitest";
import type { Invoice, Vendor } from "../../types";
import { auditInvoice } from "../engine";
import { ctx, invoice, line, vendor } from "../eval/fixtures";
import { parsePeriod } from "./util";
import { tacticFindings } from "./index";

const find = (inv: Invoice, all: Invoice[], v: Vendor = vendor) => tacticFindings(inv, ctx([...all, inv], v));
const keys = (inv: Invoice, all: Invoice[], v: Vendor = vendor) => find(inv, all, v).map((f) => f.id.split(":tactic-")[1]);
const withContract = (contract: NonNullable<Vendor["contract"]>): Vendor => ({ ...vendor, contract });
/** Four monthly bills (Jan to Apr) with the given extra lines each, oldest first. */
const hist = (extra: () => ReturnType<typeof line>[] = () => [], price = "100.00") =>
  [1, 2, 3, 4].map((mo, i) => invoice({ id: `h${i}`, number: `H-${i}`, date: `2026-0${mo}-01`, dueDate: `2026-0${mo}-28`, createdAt: i + 1, lines: [line("Plan", "1", price), ...extra()] }));
const next = (lines: ReturnType<typeof line>[], o: Partial<Invoice> = {}) => invoice({ id: "now", number: "NOW-1", date: "2026-05-01", dueDate: "2026-05-28", createdAt: 99, lines, ...o });

describe("period parsing", () => {
  it("reads ISO, day-first and written ranges, and refuses impossible or reversed ones", () => {
    expect(parsePeriod("Hosting 2026-10-01 to 2026-10-31")?.days).toBe(31);
    expect(parsePeriod("Hosting 01-10-2026 t/m 31-10-2026")?.days).toBe(31);
    expect(parsePeriod("Hosting 1 Oct - 31 Oct 2026")?.days).toBe(31);
    expect(parsePeriod("Hosting 15 dec - 14 jan 2027")?.days).toBe(31);
    expect(parsePeriod("Hosting 2026-10-31 to 2026-10-01")).toBeNull();
    expect(parsePeriod("Hosting 2026-02-30 to 2026-03-10")).toBeNull();
    expect(parsePeriod("Plan")).toBeNull();
  });
});

describe("surcharges and add-ons", () => {
  it("flags a processing charge that is new after several bills, and keeps exact cents", () => {
    const f = find(next([line("Plan", "1", "100.00"), line("Payment processing charge", "1", "7.50", { kind: "fee" })]), hist())
      .find((x) => x.id.includes("surcharge-new"))!;
    expect(f.ruleId).toBe("unexpected_fee");
    expect(f.amountAtRisk).toBe("9.08"); // 7.50 + 21% tax, half-up
  });
  it("stays quiet when the line was always there or there is too little history", () => {
    const seen = hist(() => [line("Payment processing charge", "1", "7.50", { kind: "fee" })]);
    expect(keys(next([line("Plan", "1", "100.00"), line("Payment processing charge", "1", "7.50", { kind: "fee" })]), seen)).toEqual([]);
    expect(keys(next([line("Plan", "1", "100.00"), line("Payment processing charge", "1", "7.50", { kind: "fee" })]), hist().slice(0, 1))).toEqual([]);
  });
  it("flags a recurring surcharge whose share of the bill has jumped", () => {
    const base = hist(() => [line("Regulatory cost recovery charge", "1", "2.00", { kind: "fee" })]);
    const f = find(next([line("Plan", "1", "100.00"), line("Regulatory cost recovery charge", "1", "6.00", { kind: "fee" })]), base).find((x) => x.id.includes("surcharge-growth"))!;
    expect(f.amountAtRisk).toBe("4.84"); // 6.00 - 2.00 usual, plus 21% tax
    expect(keys(next([line("Plan", "1", "100.00"), line("Regulatory cost recovery charge", "1", "2.10", { kind: "fee" })]), base)).toEqual([]);
  });
  it("flags an optional rider that appears on a long-running account, not an old one", () => {
    expect(keys(next([line("Plan", "1", "100.00"), line("Optional cyber rider", "1", "9.00")]), hist())).toEqual([expect.stringMatching(/^addon-/)]);
  });
});

describe("tier boundaries and minimum spend", () => {
  const seats = (q: string, p: string) => invoice({ lines: [line("Seats", q, p)] });
  const past = [seats("90", "2.00"), seats("92", "2.00"), seats("95", "2.00")].map((b, i) => ({ ...b, date: `2026-0${i + 1}-01`, createdAt: i + 1 }));
  it("flags a unit price that rises exactly where the quantity passes a tier boundary", () => {
    const f = find(next([line("Seats", "110", "2.50")]), past).find((x) => x.id.includes("tactic-tier"))!;
    expect(f.amountAtRisk).toBe("66.55"); // (2.50 - 2.00) × 110 = 55.00, plus tax
    expect(find(next([line("Seats", "110", "1.90")]), past).some((x) => x.id.includes("tactic-tier"))).toBe(false);
    expect(find(next([line("Seats", "99", "2.50")]), past).some((x) => x.id.includes("tactic-tier"))).toBe(false); // no boundary crossed
  });
  const floor = withContract({ minimumSpend: "500" });
  it("checks a shortfall line against the minimum you entered", () => {
    const high = find(next([line("Usage", "1", "400.00"), line("Minimum spend shortfall", "1", "150.00", { kind: "fee" })]), [], floor).find((x) => x.id.includes("minspend"))!;
    expect(high.classification).toBe("LIKELY_ERROR");
    expect(high.amountAtRisk).toBe("60.50"); // 50.00 over the 100.00 owed, plus tax
    expect(find(next([line("Usage", "1", "400.00"), line("Minimum spend shortfall", "1", "100.00", { kind: "fee" })]), [], floor).some((x) => x.id.includes("minspend"))).toBe(false);
  });
  it("without a recorded minimum, a new shortfall line is only a low-confidence note", () => {
    const f = find(next([line("Usage", "1", "400.00"), line("Minimum commitment charge", "1", "100.00", { kind: "fee" })]), []).find((x) => x.id.includes("minspend"))!;
    expect(f.confidence).toBe("low");
    expect(f.severity).toBe("low");
  });
});

describe("cadence and double billing", () => {
  const win = (d: string, p: string) => invoice({ date: d, dueDate: d, lines: [line(`Hosting ${p}`, "1", "100.00")] });
  it("flags overlapping service windows and prices the overlapping days", () => {
    const old = { ...win("2026-10-01", "2026-10-01 to 2026-10-31"), createdAt: 1 };
    const f = find({ ...win("2026-11-01", "2026-10-25 to 2026-11-24"), createdAt: 2, id: "n" }, [old]).find((x) => x.id.includes("overlap"))!;
    expect(f.classification).toBe("LIKELY_ERROR");
    expect(f.amountAtRisk).toBe("27.32"); // 7/31 of 100.00 = 22.58, plus tax
    expect(find({ ...win("2026-11-01", "2026-11-01 to 2026-11-30"), createdAt: 2, id: "n" }, [old]).some((x) => x.id.includes("overlap"))).toBe(false);
  });
  it("flags a bill that arrives well before the usual rhythm, at the same price", () => {
    const early = find(next([line("Plan", "1", "100.00")], { date: "2026-04-20" }), hist()).find((x) => x.id.includes("short-cycle"))!;
    expect(early.explanation).toContain("19 days");
    expect(early.explanation).toContain("19.2 bills a year instead of 11.8");
    expect(keys(next([line("Plan", "1", "100.00")], { date: "2026-05-01" }), hist())).toEqual([]);
    expect(keys(next([line("Plan", "1", "100.00")], { date: "2026-04-20" }), hist().slice(0, 2))).toEqual([]); // rhythm not established
  });
  it("flags a late fee on a bill the person paid on time, and one billed inside the grace window", () => {
    const paid = hist().map((b, i, a) => (i === a.length - 1 ? { ...b, paidOn: "2026-04-20", paymentStatus: "paid" as const } : b));
    const fee = (o: Partial<Invoice> = {}) => next([line("Plan", "1", "100.00"), line("Late payment fee", "1", "15.00", { kind: "fee" })], { date: "2026-05-05", ...o });
    expect(find(fee(), paid).find((x) => x.id.includes("late-fee"))!.confidence).toBe("high");
    const late = paid.map((b, i, a) => (i === a.length - 1 ? { ...b, paidOn: "2026-05-02" } : b));
    expect(find(fee(), late).some((x) => x.id.includes("late-fee"))).toBe(false);
    const grace = find(fee(), late, withContract({ graceDays: 10 })).find((x) => x.id.includes("late-fee"));
    expect(grace?.title).toContain("before the grace window ended");
  });
  it("flags a paid-but-undated bill with a late fee only as low confidence, and ignores unpaid ones", () => {
    const fee = next([line("Plan", "1", "100.00"), line("Late payment fee", "1", "15.00", { kind: "fee" })], { date: "2026-05-05" });
    const markedPaid = hist().map((b, i, a) => (i === a.length - 1 ? { ...b, paymentStatus: "paid" as const } : b));
    expect(find(fee, markedPaid).find((x) => x.id.includes("late-fee"))!.confidence).toBe("low");
    const unpaid = hist().map((b, i, a) => (i === a.length - 1 ? { ...b, paymentStatus: "overdue" as const } : b));
    expect(find(fee, unpaid).some((x) => x.id.includes("late-fee"))).toBe(false);
  });
  it("finds the same charge as a bill and a card record, or under two names of one supplier", () => {
    const bill = invoice({ id: "bill", number: "A-1", date: "2026-10-01", createdAt: 1, lines: [line("Plan", "1", "100.00")] });
    const card = { ...invoice({ id: "card", number: "", date: "2026-10-03", createdAt: 2, lines: [line("Plan", "1", "100.00")] }), recordKind: "card" as const };
    expect(find(card, [bill]).find((x) => x.id.includes("cross-record"))!.confidence).toBe("high");
    const other = { ...invoice({ id: "x", number: "", date: "2026-10-04", createdAt: 3, vendorName: "ACME PAYMENTS BV", lines: [line("Plan", "1", "100.00")] }), recordKind: "statement" as const };
    expect(find(other, [bill]).some((x) => x.id.includes("cross-record"))).toBe(true);
    const unrelated = { ...other, vendorName: "Globex" };
    expect(find(unrelated, [bill]).some((x) => x.id.includes("cross-record"))).toBe(false);
    const twoBills = invoice({ id: "b2", number: "A-2", date: "2026-10-03", createdAt: 2, lines: [line("Plan", "1", "100.00")] });
    expect(find(twoBills, [bill]).some((x) => x.id.includes("cross-record"))).toBe(false); // two numbered bills of one vendor are not this check
  });
});

describe("unit rate, proration, tax, credits, cancellation and promo", () => {
  it("flags an effective unit rate that creeps up in small steps", () => {
    const rate = (p: string, i: number) => ({ ...invoice({ lines: [line("API calls", String(1000 + i * 50), p)] }), date: `2026-0${i + 1}-01`, createdAt: i + 1 });
    const past = ["0.100", "0.102", "0.104", "0.106"].map(rate);
    const f = find(next([line("API calls", "1000", "0.109")]), past).find((x) => x.id.includes("rate-creep"))!;
    expect(f.title).toContain("9.0%");
    expect(find(next([line("API calls", "1000", "0.100")]), past).some((x) => x.id.includes("rate-creep"))).toBe(false);
    expect(find(next([line("API calls", "1000", "0.109")]), ["0.100", "0.100", "0.100", "0.100"].map(rate)).some((x) => x.id.includes("rate-creep"))).toBe(false);
    const sameQty = ["0.100", "0.102", "0.104", "0.106"].map((p, i) => ({ ...invoice({ lines: [line("API calls", "1000", p)] }), date: `2026-0${i + 1}-01`, createdAt: i + 1 }));
    expect(find(next([line("API calls", "1000", "0.109")]), sameQty).some((x) => x.id.includes("rate-creep"))).toBe(false); // fixed quantity: left to the drift checks
  });
  it("checks mid-cycle proration against the days in the period", () => {
    const past = [invoice({ lines: [line("Pro plan", "1", "60.00")], date: "2026-09-01", createdAt: 1 })];
    const wrong = next([line("Pro plan upgrade prorated 2026-10-16 to 2026-10-31", "1", "60.00")], { date: "2026-10-16" });
    expect(find(wrong, past).find((x) => x.id.includes("proration"))!.amountAtRisk).toBe("33.88"); // 60.00 - 32.00, plus tax
    const right = next([line("Pro plan upgrade prorated 2026-10-16 to 2026-10-31", "1", "32.00")], { date: "2026-10-16" });
    expect(find(right, past).some((x) => x.id.includes("proration"))).toBe(false);
  });
  it("flags a changed tax rate and tax worked out before a discount", () => {
    const old = hist().map((b) => ({ ...b, taxRate: "9" }));
    expect(find(next([line("Plan", "1", "100.00")]), old).find((x) => x.id.includes("rate-drift"))!.amountAtRisk).toBe("12.00");
    const gross = next([line("Plan", "1", "100.00")], { discounts: "10.00", total: "111.00" });
    expect(find(gross, []).find((x) => x.id.includes("pre-discount-base"))!.amountAtRisk).toBe("2.10");
    const fine = next([line("Plan", "1", "100.00")], { discounts: "10.00", taxAmount: "18.90", total: "108.90" });
    expect(find(fine, []).some((x) => x.id.includes("pre-discount-base"))).toBe(false);
  });
  it("flags a credit note the next bill does not use", () => {
    const credit = { ...invoice({ id: "cn", number: "CN-1", date: "2026-04-10", createdAt: 5, lines: [line("Credit", "1", "50.00")] }), isCredit: true };
    const f = find(next([line("Plan", "1", "100.00")]), [...hist(), credit]).find((x) => x.id.includes("credit-unapplied"))!;
    expect(f.amountAtRisk).toBe("60.50"); // 50.00 plus tax
    expect(find(next([line("Plan", "1", "100.00")], { discounts: "50.00" }), [...hist(), credit]).some((x) => x.id.includes("credit-unapplied"))).toBe(false);
    const later = next([line("Plan", "1", "100.00")], { id: "later", date: "2026-06-01", createdAt: 120 });
    expect(find(later, [...hist(), credit, next([line("Plan", "1", "100.00")])]).some((x) => x.id.includes("credit-unapplied"))).toBe(false); // only the first bill after it is asked
  });
  it("flags charges after the recorded cancellation but not a closing bill or an earlier period", () => {
    const gone = withContract({ cancelledOn: "2026-03-31" });
    expect(find(next([line("Plan", "1", "100.00")]), hist(), gone).find((x) => x.id.includes("after-cancellation"))!.classification).toBe("REVIEW_NEEDED"); // no printed period: may be earlier usage
    expect(find(next([line("Plan 2026-04-15 to 2026-05-14", "1", "100.00")]), hist(), gone).find((x) => x.id.includes("after-cancellation"))!.classification).toBe("LIKELY_ERROR");
    expect(find(next([line("Final settlement", "1", "100.00")]), hist(), gone).some((x) => x.id.includes("after-cancellation"))).toBe(false);
    expect(find(next([line("Plan 2026-03-01 to 2026-03-31", "1", "100.00")]), hist(), gone).some((x) => x.id.includes("after-cancellation"))).toBe(false);
    expect(find(next([line("Plan", "1", "100.00")]), hist(), withContract({ cancelledOn: "2026-05-01" })).some((x) => x.id.includes("after-cancellation"))).toBe(false); // on the day is not after it
  });
  it("flags a promotional price that rose inside the promotion window printed on the line", () => {
    const promo = (p: string) => line("Plan promotional rate until 2026-12-31", "1", p);
    const past = hist().map((b) => ({ ...b, lineItems: [promo("80.00")] }));
    expect(find(next([promo("100.00")]), past).find((x) => x.id.includes("promo"))!.amountAtRisk).toBe("24.20");
    expect(find(next([promo("80.00")]), past).some((x) => x.id.includes("promo"))).toBe(false);
    expect(find(next([promo("100.00")], { date: "2027-01-05" }), past).some((x) => x.id.includes("promo"))).toBe(false); // window over
  });
});

describe("guards", () => {
  it("never reports on a credit note, a zero line or an unreadable date, and is deterministic", () => {
    const credit = { ...next([line("Late payment fee", "1", "15.00")]), isCredit: true };
    expect(find(credit, hist())).toEqual([]);
    expect(find(next([line("Payment processing charge", "1", "0.00", { kind: "fee" })]), hist())).toEqual([]);
    const bad = next([line("Plan", "1", "100.00"), line("Late payment fee", "1", "15.00", { kind: "fee" })], { date: "not-a-date" });
    expect(() => find(bad, hist())).not.toThrow();
    const a = next([line("Plan", "1", "100.00"), line("Payment processing charge", "1", "7.50", { kind: "fee" })]);
    expect(JSON.stringify(find(a, hist()))).toBe(JSON.stringify(find(a, hist())));
  });
  it("is part of the audit: a tactic finding makes the bill review-needed, and a disabled rule hides it", () => {
    const a = next([line("Plan", "1", "100.00"), line("Payment processing charge", "1", "7.50", { kind: "fee" })]);
    const c = ctx([...hist(), a]);
    expect(auditInvoice(a, c).findings.some((f) => f.id.includes("tactic-surcharge-new"))).toBe(true);
    const off = { ...c, config: { ...c.config, disabledRules: ["unexpected_fee" as const] } };
    expect(auditInvoice(a, off).findings.some((f) => f.id.includes("tactic-"))).toBe(false);
  });
});
