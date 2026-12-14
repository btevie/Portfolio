import { describe, expect, it } from "vitest";
import { auditAll } from "../data/selectors";
import { createSampleState } from "../data/seed";
import { parseStoredState } from "../data/validate-state";
import type { AppState, Invoice, PayeeBaseline, RecoveryRecord, Vendor } from "../types";
import { autoCode, suggestBucket } from "./coding";
import { planAll, planTiming, parseTerms, lateFeeAt, totalsByCurrency } from "./discount-timing";
import { pendingEvaluations } from "./evaluations";
import { baselineFromInvoice, checkPayeeDrift, driftScan, readPayDetails, suggestBaseline } from "./payee-drift";
import { closeChecklist, periodEnd, shiftPeriod } from "./period-close";
import { cleanAp } from "./validate";
import { appendWorkpaper, verifyWorkpaper, workpaperCsv } from "./workpaper";

const NL = "NL91ABNA0417164300", NL_SWAP = "NL86ABNA0417164390", DE = "DE89370400440532013000";
const vendor: Vendor = { id: "v", name: "Acme BV", category: "Software", billing: "fixed", monitoring: { enabled: true, notify: false } };
let n = 0;
const inv = (o: Partial<Invoice> & { desc?: string[] } = {}): Invoice => {
  n++;
  const { desc = ["Hosting"], ...rest } = o;
  return {
    id: `i${n}`, vendorId: "v", vendorName: "Acme BV", number: `A-${n}`, date: "2026-11-01", dueDate: "2026-11-30", currency: "EUR",
    lineItems: desc.map((d, k) => ({ id: `l${n}-${k}`, description: d, quantity: "1", unitPrice: "100.00", total: "100.00", kind: "item" as const })),
    subtotal: "100.00", discounts: "0.00", fees: "0.00", taxAmount: "0.00", total: "100.00", paymentStatus: "unpaid", source: "upload", createdAt: n, ...rest,
  };
};
const base = (o: Partial<PayeeBaseline> = {}): PayeeBaseline => ({ iban: NL, accountSuffix: "4300", method: "bank_transfer", payee: "Acme BV", confirmedOn: "2026-01-01", ...o });

describe("payee drift guard", () => {
  it("reads iban, method and payee from the bill text", () => {
    const d = readPayDetails(inv({ desc: [`Pay to Acme BV by bank transfer ${NL}`] }));
    expect(d).toMatchObject({ iban: NL, accountSuffix: "4300", method: "bank_transfer" });
    expect(d.payee).toBe("Acme BV");
    expect(d.iban).toBe(NL);
    expect(d.method).toBe("bank_transfer");
  });
  it("matches when nothing changed", () => {
    const r = checkPayeeDrift(inv({ payDetails: { iban: NL, payee: "Acme BV", method: "bank_transfer" } }), base());
    expect(r.status).toBe("match");
    expect(r.hold).toBe(false);
  });
  it("holds on a swapped account and flags the look-alike", () => {
    const r = checkPayeeDrift(inv({ payDetails: { iban: NL_SWAP } }), base());
    expect(r.status).toBe("drift");
    expect(r.hold).toBe(true);
    expect(r.diffs[0]).toMatchObject({ field: "iban", severity: "high" });
    expect(r.diffs[0].note).toMatch(/\d+ characters?: a likely look-alike/);
    expect(r.headline).toMatch(/Do not pay yet/);
  });
  it("holds on a different payee entity and on a method change", () => {
    expect(checkPayeeDrift(inv({ payDetails: { payee: "Acme Holdings Ltd" } }), base()).diffs.map((d) => d.field)).toEqual(["payee"]);
    const m = checkPayeeDrift(inv({ payDetails: { method: "cheque" } }), base());
    expect(m.hold).toBe(true);
    expect(m.diffs[0].severity).toBe("medium");
  });
  it("compares the account ending when only an ending is known", () => {
    const r = checkPayeeDrift(inv({ payDetails: { accountSuffix: "9999" } }), base({ iban: undefined }));
    expect(r.diffs[0]).toMatchObject({ field: "accountSuffix" });
  });
  it("flags an invalid IBAN and a mixed-script payee even without a baseline", () => {
    expect(checkPayeeDrift(inv({ payDetails: { iban: "NL91ABNA0417164301" } }), undefined).hold).toBe(true);
    expect(checkPayeeDrift(inv({ payDetails: { payee: "Acme Bа" } }), undefined, "Acme BV").hold).toBe(true);
  });
  it("without a baseline a clean bill does not hold", () => {
    const r = checkPayeeDrift(inv({ payDetails: { iban: NL } }), undefined);
    expect(r).toMatchObject({ status: "no_baseline", hold: false });
  });
  it("a check is remembered only for the exact details checked", () => {
    const i = inv({ payDetails: { iban: NL_SWAP } });
    const sig = checkPayeeDrift(i, base()).sig;
    const ap = { payeeBaselines: { v: base() }, verified: { [i.id]: { sig, on: "2026-11-02" } } };
    expect(driftScan([i], [vendor], ap)[i.id].cleared).toBe(true);
    const changed = { ...i, payDetails: { iban: DE } };
    expect(driftScan([changed], [vendor], ap)[i.id].cleared).toBe(false);
  });
  it("ignores paid bills and credits", () => {
    const paid = inv({ paymentStatus: "paid" }), credit = inv({ isCredit: true });
    expect(Object.keys(driftScan([paid, credit], [vendor], undefined))).toEqual([]);
  });
  it("suggests the most common account among paid bills", () => {
    const paid = [inv({ paymentStatus: "paid", payDetails: { iban: NL } }), inv({ paymentStatus: "paid", payDetails: { iban: NL } }), inv({ paymentStatus: "paid", payDetails: { iban: DE }, date: "2026-12-01" })];
    expect(suggestBaseline(paid, "v", "2026-12-06")?.iban).toBe(NL);
    expect(baselineFromInvoice(inv({ desc: ["Hosting"] }), "2026-12-06")).toBeNull();
  });
});

describe("early-payment discount and late-fee timing", () => {
  const withTerms = (...terms: string[]) => inv({ desc: ["Hosting", ...terms], total: "1000.00", subtotal: "1000.00", date: "2026-11-01", dueDate: "2026-12-01" });
  it("parses discount and late-fee terms, and nothing that is not stated", () => {
    const t = parseTerms(withTerms("2/10 net 30", "Late fee 1.5% per month on overdue balance"));
    expect(t.discount).toMatchObject({ pct: "2", days: 10, netDays: 30 });
    expect(t.lateFee).toMatchObject({ kind: "pct_per_month", pct: "1.5" });
    expect(parseTerms(inv())).toEqual({});
    expect(parseTerms(withTerms("Late payment fee EUR 25.00")).lateFee).toMatchObject({ kind: "flat", amount: "25.00" });
  });
  it("captures an open discount with exact cents", () => {
    const p = planTiming(withTerms("2% early payment discount within 10 days"), "2026-11-05")!;
    expect(p.action).toBe("Capture discount");
    expect(p.savings).toBe("20.00");
    expect(p.payAmount).toBe("980.00");
    expect(p.payOn).toBe("2026-11-11");
    expect(p.impliedApr).toBe("37.2");
  });
  it("does exact cent maths on awkward amounts", () => {
    const i = { ...withTerms("1.5% skonto 10 Tage"), total: "333.33", balance: undefined } as Invoice;
    expect(planTiming(i, "2026-11-02")!.savings).toBe("5.00");
    expect(planTiming({ ...i, total: "336.67" }, "2026-11-02")!.savings).toBe("5.05");
  });
  it("pays on the due date once the window is missed, and says so", () => {
    const p = planTiming(withTerms("2% early payment discount within 10 days"), "2026-11-20")!;
    expect(p).toMatchObject({ action: "Pay on due date", payOn: "2026-12-01", savings: "0.00" });
    expect(p.reasons.join(" ")).toMatch(/ended 2026-11-11/);
  });
  it("will not capture a discount that would break the cash buffer", () => {
    const p = planTiming(withTerms("2% early payment discount within 10 days"), "2026-11-05", { cash: { available: "1100.00", buffer: "500.00" } })!;
    expect(p.action).toBe("Pay on due date");
    expect(p.reasons.join(" ")).toMatch(/below your 500.00 buffer/);
    expect(planTiming(withTerms("2% early payment discount within 10 days"), "2026-11-05", { cash: { available: "1600.00", buffer: "500.00" } })!.action).toBe("Capture discount");
  });
  it("skips a discount worth less than the hurdle rate", () => {
    const i = withTerms("0.5/10 net 30");
    expect(planTiming(i, "2026-11-02", { hurdleApr: "50" })!.action).toBe("Pay on due date");
    expect(planTiming(i, "2026-11-02")!.action).toBe("Capture discount");
  });
  it("holds the disputed amount and pays only the rest", () => {
    const i = withTerms("2% early payment discount within 10 days");
    i.lineItems[0] = { ...i.lineItems[0], total: "250.00", action: "dispute" };
    const p = planTiming(i, "2026-11-05")!;
    expect(p.action).toBe("Hold disputed amount");
    expect(p.disputed).toBe("250.00");
    expect(p.payAmount).toBe("750.00");
    expect(planTiming(withTerms(), "2026-11-05", { disputedByInvoice: { [i.id]: "1000.00" } })).not.toBeNull();
    const all = planTiming({ ...withTerms(), id: "x" }, "2026-11-05", { disputedByInvoice: { x: "1000.00" } })!;
    expect(all.payAmount).toBe("0.00");
    expect(all.payOn).toBeNull();
  });
  it("computes the late charge exactly by rule", () => {
    expect(lateFeeAt({ kind: "pct_per_month", pct: "1.5", source: "" }, "1000.00", 31)).toBe("30.00");
    expect(lateFeeAt({ kind: "pct_per_day", pct: "0.1", source: "" }, "1000.00", 5)).toBe("5.00");
    expect(lateFeeAt({ kind: "flat", amount: "25", source: "" }, "10.00", 1)).toBe("25.00");
    expect(lateFeeAt({ kind: "flat", amount: "25", source: "" }, "10.00", 0)).toBe("0.00");
    const p = planTiming(withTerms("Late fee 1.5% per month"), "2026-12-10")!;
    expect(p).toMatchObject({ action: "Pay on due date", payOn: "2026-12-10", penaltyNow: "15.00" });
  });
  it("skips paid bills, ranks by money, and totals per currency", () => {
    const a = withTerms("2% early payment discount within 10 days"), b = withTerms("5% skonto 10 Tage"), c = inv({ paymentStatus: "paid" });
    const rows = planAll([a, c, { ...b, currency: "USD" }], "2026-11-05");
    expect(rows.map((r) => r.invoice.id)).toEqual([b.id, a.id]);
    expect(totalsByCurrency(rows, "savings")).toEqual({ USD: "50.00", EUR: "20.00" });
  });
});

describe("auto-coding", () => {
  const coded = (i: Invoice, bucket: string) => ({ [i.id]: { bucket, by: "manual" as const, at: "2026-10-01" } });
  it("falls back to the vendor category, then learns from the person's own coding", () => {
    const a = inv({ desc: ["Cloud hosting server"], date: "2026-10-01" }), b = inv({ desc: ["Cloud hosting server"] });
    expect(suggestBucket(b, [a, b], undefined, [vendor])).toMatchObject({ bucket: "Software", confidence: "low" });
    expect(suggestBucket(b, [a, b], coded(a, "6100 Hosting"), [vendor])).toMatchObject({ bucket: "6100 Hosting", confidence: "high" });
  });
  it("uses the vendor's usual bucket when lines differ, and ignores automatic codes", () => {
    const a = inv({ desc: ["Alpha work"], date: "2026-08-01" }), b = inv({ desc: ["Beta work"], date: "2026-09-01" }), c = inv({ desc: ["Gamma stuff"], date: "2026-10-01" }), t = inv({ desc: ["Delta item"] });
    const coding = { ...coded(a, "Consulting"), ...coded(b, "Consulting"), [c.id]: { bucket: "Wrong", by: "auto" as const, at: "2026-10-02" } };
    expect(suggestBucket(t, [a, b, c, t], coding, [vendor])).toMatchObject({ bucket: "Consulting", confidence: "medium" });
  });
  it("is deterministic and never overwrites an existing code", () => {
    const a = inv({ date: "2026-11-02" }), b = inv({ date: "2026-11-03" }), cr = inv({ isCredit: true });
    const existing = { [a.id]: { bucket: "Mine", by: "manual" as const, at: "2026-11-05" } };
    const r1 = autoCode([a, b, cr], [vendor], existing, "2026-12-01", "2026-11"), r2 = autoCode([a, b, cr], [vendor], existing, "2026-12-01", "2026-11");
    expect(r1).toEqual(r2);
    expect(Object.keys(r1)).toEqual([b.id]);
    expect(autoCode([a, b], [vendor], undefined, "2026-12-01", "2026-10")).toEqual({});
  });
});

describe("period close checklist", () => {
  const demo = (): AppState => createSampleState("clean");
  it("period helpers", () => {
    expect(periodEnd("2026-02")).toBe("2026-02-28");
    expect(periodEnd("2028-02")).toBe("2028-02-29");
    expect(shiftPeriod("2026-01", -1)).toBe("2025-12");
    expect(shiftPeriod("2026-12", 1)).toBe("2027-01");
  });
  it("lists unreviewed bills, open disputes, unmatched credits, uncoded bills and drift", () => {
    const s = demo();
    const bill = inv({ date: "2026-11-10", payDetails: { iban: NL_SWAP } });
    const credit = inv({ date: "2026-11-12", isCredit: true });
    const dispute: RecoveryRecord = { id: "r1", vendorId: "v", vendorName: "Acme BV", title: "Overcharge", amount: "40.00", currency: "EUR", status: "disputed", notes: "", createdAt: "2026-11-15", updatedAt: "2026-11-15" };
    const st: AppState = { ...s, vendors: [...s.vendors, vendor], invoices: [bill, credit], recovery: [dispute], credits: [], decisions: {}, ap: { payeeBaselines: { v: base() } } };
    const c = closeChecklist(st, auditAll(st), "2026-11", "2026-12-06");
    const by = Object.fromEntries(c.items.map((i) => [i.id, i.count]));
    expect(by).toMatchObject({ disputes: 1, credits: 1, uncoded: 1, payee: 1, overdue: 1 });
    expect(c.ready).toBe(false);
    expect(c.openItems).toBe(c.items.reduce((a, i) => a + i.count, 0));
    const done = closeChecklist({ ...st, invoices: [{ ...bill, paymentStatus: "paid", payDetails: { iban: NL } }], recovery: [], ap: { payeeBaselines: { v: base() }, coding: { [bill.id]: { bucket: "Software", by: "manual", at: "2026-11-20" } } } }, auditAll({ ...st, invoices: [{ ...bill, paymentStatus: "paid" }] }), "2026-11", "2026-12-06");
    expect(done.items.find((i) => i.id === "payee")!.done).toBe(true);
    expect(done.items.find((i) => i.id === "credits")!.done).toBe(true);
    expect(done.items.find((i) => i.id === "disputes")!.done).toBe(true);
    expect(done.items.find((i) => i.id === "uncoded")!.done).toBe(true);
  });
  it("ignores another month's bills", () => {
    const s = demo();
    const st: AppState = { ...s, invoices: [inv({ date: "2026-09-10" })], recovery: [], credits: [] };
    expect(closeChecklist(st, auditAll(st), "2026-11", "2026-12-06").billsInPeriod).toBe(0);
  });
});

describe("audit workpaper", () => {
  const log = () => {
    let l = appendWorkpaper([], { kind: "rule_eval", ref: "inv:1", summary: "Acme A-1: CLEAR", detail: { digest: "a" } }, "2026-12-06T10:00:00.000Z");
    l = appendWorkpaper(l, { kind: "override", ref: "finding:x", summary: "open → dismissed", detail: { from: "open", to: "dismissed" } }, "2026-12-06T10:01:00.000Z");
    return appendWorkpaper(l, { kind: "export", ref: "file:a.csv", summary: "Exported a.csv", detail: { file: "a.csv" } }, "2026-12-06T10:02:00.000Z");
  };
  it("chains entries and verifies", () => {
    const l = log();
    expect(l.map((e) => e.seq)).toEqual([0, 1, 2]);
    expect(l[1].prev).toBe(l[0].hash);
    expect(verifyWorkpaper(l)).toBe(-1);
  });
  it("detects an edited, removed or reordered entry", () => {
    const l = log();
    expect(verifyWorkpaper(l.map((e, i) => (i === 1 ? { ...e, summary: "open → resolved" } : e)))).toBe(1);
    expect(verifyWorkpaper([l[0], l[2]])).toBe(1);
    expect(verifyWorkpaper([l[0], l[2], l[1]])).toBe(1);
  });
  it("a log cut from the front still verifies from its first entry", () => expect(verifyWorkpaper(log().slice(1))).toBe(-1));
  it("neutralises spreadsheet formulas in the CSV", () => {
    const l = appendWorkpaper([], { kind: "override", ref: "x", summary: "=HYPERLINK(\"http://x\")", detail: {} }, "2026-12-06T10:00:00.000Z");
    expect(workpaperCsv(l)).toContain(`"'=HYPERLINK(""http://x"")"`);
  });
  it("records an evaluation once, and again only when it changes", () => {
    const s = createSampleState("clean");
    const audits = auditAll(s);
    const first = pendingEvaluations(s, audits, null, "2026-12-06");
    expect(first.length).toBeGreaterThan(0);
    expect(first.every((e) => e.kind === "rule_eval" || e.kind === "quant_eval")).toBe(true);
    const logged = first.reduce((l, e) => appendWorkpaper(l, e, "2026-12-06T10:00:00.000Z"), [] as ReturnType<typeof log>);
    expect(pendingEvaluations({ ...s, ap: { workpaper: logged } }, audits, null, "2026-12-06")).toEqual([]);
  });
});

describe("saved payment controls", () => {
  it("round-trips through the state validator", () => {
    const s = createSampleState("clean");
    const l = appendWorkpaper([], { kind: "baseline", ref: "vendor:v", summary: "Confirmed", detail: { account: "…4300" } }, "2026-12-06T10:00:00.000Z");
    const ap = { payeeBaselines: { v: base() }, coding: { i1: { bucket: "Software", by: "manual" as const, at: "2026-11-01" } }, signoffs: { "2026-11": { period: "2026-11", at: "2026-12-06T10:00:00.000Z", openItems: 2 } }, cash: { available: "5000.00", buffer: "1000.00", currency: "EUR" }, workpaper: l };
    const out = parseStoredState(JSON.stringify({ ...s, ap }));
    expect(out?.state.ap).toEqual(ap);
    expect(out?.dropped).toBe(0);
  });
  it("drops malformed entries and keeps the rest", () => {
    const r = cleanAp({ payeeBaselines: { v: base(), bad: { iban: 5, confirmedOn: "2026-01-01" }, __proto__: { iban: "X", confirmedOn: "2026-01-01" } }, coding: { a: { bucket: "", by: "manual", at: "2026-01-01" } }, cash: { available: "x", buffer: "1", currency: "EUR" } });
    expect(Object.keys(r.ap!.payeeBaselines!)).toEqual(["v"]);
    expect(r.ap!.coding).toBeUndefined();
    expect(r.dropped).toBeGreaterThanOrEqual(3);
  });
  it("keeps a tampered workpaper visible instead of hiding the break", () => {
    const l = appendWorkpaper(appendWorkpaper([], { kind: "export", ref: "a", summary: "a", detail: {} }, "t"), { kind: "export", ref: "b", summary: "b", detail: {} }, "t");
    const r = cleanAp({ workpaper: [l[0], { ...l[1], summary: "changed" }] });
    expect(r.ap!.workpaper).toHaveLength(2);
    expect(r.chainBroken).toBe(1);
  });
  it("drops a malformed typed payment detail on a bill but keeps the bill", () => {
    const s = createSampleState("clean");
    const bad = { ...s, invoices: s.invoices.map((i, k) => (k === 0 ? { ...i, payDetails: { iban: 12 } } : i)) };
    const out = parseStoredState(JSON.stringify(bad));
    expect(out?.state.invoices).toHaveLength(s.invoices.length);
    expect(out?.state.invoices[0].payDetails).toBeUndefined();
  });
});
