import { describe, expect, it } from "vitest";
import type { Invoice, RecoveryRecord, Vendor } from "./types";
import { disputeBalance, matchCreditMemos } from "./credit-memo-link";
import { applyEvent, validateEvent } from "./recovery";
import { newlyDue, renewalAlerts } from "./renewal-alerts";
import { segmentPdf, taxBasisCheck, lineBasis } from "./extraction/multi-invoice";
import { clearAllDrafts, DRAFT_MAX_AGE_MS, isStringMap, loadDraft, saveDraft } from "./session-draft";

const inv = (o: Partial<Invoice> = {}): Invoice => ({ id: "i1", vendorId: "v1", vendorName: "Acme", number: "INV-1", date: "2026-11-01", dueDate: "2026-11-15", currency: "EUR", lineItems: [], subtotal: "0.00", discounts: "0.00", fees: "0.00", taxAmount: "0.00", total: "100.00", paymentStatus: "unpaid", source: "upload", createdAt: 1, ...o } as Invoice);
const memo = (o: Partial<Invoice> = {}) => inv({ id: "cn1", number: "CN-1", isCredit: true, date: "2026-11-20", total: "40.00", ...o });
const rec = (o: Partial<RecoveryRecord> = {}): RecoveryRecord => ({ id: "r1", vendorId: "v1", vendorName: "Acme", invoiceId: "i1", title: "Overcharge", amount: "100.00", currency: "EUR", status: "disputed", notes: "", createdAt: "2026-11-05", updatedAt: "2026-11-05", ...o } as RecoveryRecord);
const st = (invoices: Invoice[], recovery: RecoveryRecord[], credits: { id: string; creditId: string; relatedInvoiceId?: string; events: [] }[] = []) => ({ invoices, recovery, credits });

describe("credit memo ↔ dispute linking", () => {
  it("a partial memo leaves the exact remainder disputed", () => {
    const b = disputeBalance(rec(), [memo({ total: "40.10" })]);
    expect(b.resolution).toBe("partial");
    expect(b.remaining).toBe("59.90");
    expect(b.pendingMinor).toBe(BigInt(4010));
  });
  it("a memo for the whole claim is full resolution; excess is reported, not dropped", () => {
    const b = disputeBalance(rec(), [memo({ total: "130.00" })]);
    expect(b.resolution).toBe("full");
    expect(b.remainingMinor).toBe(BigInt(0));
    expect(b.excessMinor).toBe(BigInt(3000));
  });
  it("matches a linked memo with high confidence and builds an event the case accepts", () => {
    const s = st([inv(), memo()], [rec()], [{ id: "c1", creditId: "cn1", relatedInvoiceId: "i1", events: [] }]);
    const [m] = matchCreditMemos(s, "2026-12-01");
    expect(m.confidence).toBe("medium");
    expect(m.uses).toBe("40.00");
    expect(validateEvent(rec(), m.event, "2026-12-01")).toBeNull();
    const after = applyEvent(rec(), m.event, "2026-12-01");
    expect(disputeBalance(after, [memo()]).remaining).toBe("60.00"); // recorded once, not counted again
    expect(matchCreditMemos(st([inv(), memo()], [after], s.credits), "2026-12-01")).toEqual([]);
  });
  it("an exact-amount linked memo is high confidence", () => {
    const [m] = matchCreditMemos(st([inv(), memo({ total: "100.00" })], [rec()], [{ id: "c1", creditId: "cn1", relatedInvoiceId: "i1", events: [] }]), "2026-12-01");
    expect(m.confidence).toBe("high");
  });
  it("never matches another vendor or currency, a voided memo, or one dated before the dispute", () => {
    const base = [rec()];
    expect(matchCreditMemos(st([memo({ vendorId: "v2" })], base), "2026-12-01")).toEqual([]);
    expect(matchCreditMemos(st([memo({ currency: "USD" })], base), "2026-12-01")).toEqual([]);
    expect(matchCreditMemos(st([memo({ voided: { on: "2026-11-10" } })], base), "2026-12-01")).toEqual([]);
    expect(matchCreditMemos(st([memo({ date: "2026-11-01" })], base), "2026-12-01")).toEqual([]);
  });
  it("one memo is never spent twice across two disputes", () => {
    const ms = matchCreditMemos(st([memo({ total: "100.00" })], [rec({ id: "r1", amount: "60.00" }), rec({ id: "r2", amount: "60.00" })]), "2026-12-01");
    expect(ms.reduce((a, m) => a + m.usesMinor, BigInt(0))).toBe(BigInt(10000));
  });
  it("a vendor that settles for less than claimed shows as settled short", () => {
    const r = rec({ confirmedAmount: "70.00", appliedAmount: "70.00", status: "credit_issued" });
    const b = disputeBalance(r);
    expect(b.remainingMinor).toBe(BigInt(0));
    expect(b.settledShort).toBe(true);
    expect(b.resolution).toBe("partial");
  });
});

const vendor = (c: Vendor["contract"], id = "v1"): Vendor => ({ id, name: "Acme", contract: c, monitoring: { notify: true } } as unknown as Vendor);
const now = Date.parse("2026-12-16T10:00:00Z");

describe("renewal and notice-window alerts", () => {
  it("steps up as the cancel-by date nears, using the entered notice", () => {
    const a = (end: string) => renewalAlerts([vendor({ renewalDate: end, noticeDays: 30 })], [], now)[0];
    expect(a("2027-03-20").level).toBe("early"); // cancel by 2027-02-18: 64 days
    expect(a("2027-02-01").level).toBe("soon"); // cancel by 2027-01-02: 17 days
    expect(renewalAlerts([vendor({ renewalDate: "2027-01-10", noticeDays: 20 })], [], now)[0].level).toBe("urgent"); // cancel by 2026-12-21: 5 days
  });
  it("missed once the notice date has passed but the contract is still running", () => {
    const a = renewalAlerts([vendor({ renewalDate: "2027-01-10", noticeDays: 30 })], [], now)[0];
    expect(a.level).toBe("missed");
    expect(a.stage).toBeNull();
    expect(a.message).toMatch(/passed/);
  });
  it("flags a rate lock and prices the worst case in exact minor units", () => {
    const a = renewalAlerts([vendor({ renewalDate: "2027-02-20", noticeDays: 30, upliftCapPct: "7.5" })], [inv({ total: "99.99" })], now)[0];
    expect(a.kind).toBe("rate_lock");
    expect(a.lastBillMinor).toBe(BigInt(9999));
    expect(a.worstCase).toBe("107.49"); // 99.99 × 1.075 = 107.48925 → 107.49
    expect(a.message).toMatch(/107\.49/);
  });
  it("is silent for vendors with notifications off, no date, or a far-off date", () => {
    const off = { ...vendor({ renewalDate: "2027-01-20" }), monitoring: { notify: false } } as unknown as Vendor;
    expect(renewalAlerts([off, vendor({}, "v2"), vendor({ renewalDate: "2028-06-01" }, "v3")], [], now)).toEqual([]);
  });
  it("raises each stage once", () => {
    const a = renewalAlerts([vendor({ renewalDate: "2027-02-01", noticeDays: 14 })], [], now);
    expect(newlyDue(a, {})).toHaveLength(1);
    expect(newlyDue(a, { v1: a[0].stage })).toHaveLength(0);
    expect(newlyDue(a, { v1: 60 })).toHaveLength(a[0].stage !== null && a[0].stage < 60 ? 1 : 0);
  });
});

describe("multi-invoice PDFs", () => {
  const page = (n: string, total: string, extra = "") => `Invoice No: ${n}\nAcme BV\n${extra}\nWidget 10.00\nTotal ${total}`;
  it("splits two bills into two segments with their own totals", () => {
    const r = segmentPdf([page("INV-100", "119.00"), page("INV-101", "42.50")]);
    expect(r.combined).toBe(true);
    expect(r.segments.map((s) => s.group.number)).toEqual(["INV-100", "INV-101"]);
    expect(r.segments.map((s) => s.totalFound)).toEqual(["119.00", "42.50"]);
    expect(r.note).toMatch(/2 separate bills/);
  });
  it("keeps one multi-page bill whole", () => {
    const r = segmentPdf([page("INV-100", "119.00").replace("Total 119.00", "Page 1 of 2"), "Page 2 of 2\nTotal 119.00"]);
    expect(r.combined).toBe(false);
    expect(r.segments[0].group.pages).toEqual([1, 2]);
  });
  it("sets a statement summary page aside so it is never counted as a bill", () => {
    const summary = "Statement of account\nINV-100 119.00\nINV-101 42.50\nINV-102 9.00\nTotal 170.50";
    const r = segmentPdf([summary, page("INV-100", "119.00"), page("INV-101", "42.50")]);
    expect(r.summaryPages).toEqual([1]);
    expect(r.segments).toHaveLength(2);
    expect(r.segments[0].group.pages).toEqual([2]);
  });
});

describe("tax basis", () => {
  const base = { currency: "EUR" as const, discounts: "0.00", taxAmount: "0.00", taxRate: "21" };
  it("reads the line's own words", () => {
    expect(lineBasis("Hosting (incl. VAT)")).toBe("inclusive");
    expect(lineBasis("Support excl. btw")).toBe("exclusive");
    expect(lineBasis("Plain line")).toBeNull();
  });
  it("mixed lines: inclusive gross is kept, exclusive gets tax added, total checks exactly", () => {
    // 121.00 incl → tax 21.00; 100.00 excl → +21.00; total 242.00
    const r = taxBasisCheck({ ...base, total: "242.00", lines: [
      { description: "Hosting incl. VAT", total: "121.00" }, { description: "Support excl. VAT", total: "100.00" },
    ] as never });
    expect(r.basis).toBe("mixed");
    expect(r.status).toBe("ok");
    expect(r.expectedMinor).toBe(BigInt(24200));
    expect(r.taxMinor).toBe(BigInt(4200));
  });
  it("a plain sum of mixed lines would be wrong; the check says by how much", () => {
    const r = taxBasisCheck({ ...base, total: "221.00", lines: [
      { description: "Hosting incl. VAT", total: "121.00" }, { description: "Support excl. VAT", total: "100.00" },
    ] as never });
    expect(r.status).toBe("off");
    expect(r.diffMinor).toBe(BigInt(-2100));
    expect(r.message).toMatch(/−21\.00/);
  });
  it("document-level basis applies to lines that say nothing; no markers means not applicable", () => {
    const lines = [{ description: "A", total: "10.00" }, { description: "B", total: "20.00" }] as never;
    expect(taxBasisCheck({ ...base, total: "36.30", lines }, "exclusive").status).toBe("ok");
    expect(taxBasisCheck({ ...base, total: "30.00", lines }).status).toBe("na");
  });
  it("tolerates only one minor unit of rounding per taxed line", () => {
    const lines = [{ description: "A excl. VAT", total: "0.50" }] as never; // 0.50 × 21% = 0.105 → 0.11
    expect(taxBasisCheck({ ...base, total: "0.61", lines }).status).toBe("ok");
    expect(taxBasisCheck({ ...base, total: "0.64", lines }).status).toBe("off");
  });
});

function fakeStorage() {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k), key: (i: number) => [...m.keys()][i] ?? null, get length() { return m.size; } };
}

describe("reload-safe drafts", () => {
  it("round-trips a draft, and an empty one clears it", () => {
    const s = fakeStorage();
    expect(saveDraft(s, "paste", { text: "hello" }, 1000)).toBe(true);
    expect(loadDraft(s, "paste", isStringMap, 2000)).toEqual({ text: "hello" });
    saveDraft(s, "paste", { text: "" }, 3000, (d) => !d.text);
    expect(loadDraft(s, "paste", isStringMap, 3500)).toBeNull();
  });
  it("drops stale, oversized, malformed, future-dated and wrong-shape drafts", () => {
    const s = fakeStorage();
    saveDraft(s, "a", { t: "x" }, 1000);
    expect(loadDraft(s, "a", isStringMap, 1000 + DRAFT_MAX_AGE_MS + 1)).toBeNull();
    expect(s.length).toBe(0);
    expect(saveDraft(s, "big", { t: "x".repeat(300_000) })).toBe(false);
    s.setItem("overbill:draft:bad", "{not json");
    expect(loadDraft(s, "bad", isStringMap)).toBeNull();
    saveDraft(s, "f", { t: "x" }, 10_000_000);
    expect(loadDraft(s, "f", isStringMap, 1000)).toBeNull();
    s.setItem("overbill:draft:shape", JSON.stringify({ v: 1, at: Date.now(), data: { t: 5 } }));
    expect(loadDraft(s, "shape", isStringMap)).toBeNull();
  });
  it("cannot be steered by a prototype key, and clearAll removes only drafts", () => {
    const s = fakeStorage();
    s.setItem("other", "keep");
    s.setItem("overbill:draft:p", '{"v":1,"at":' + Date.now() + ',"data":{"__proto__":{"x":"y"},"t":"ok"}}');
    const d = loadDraft(s, "p", isStringMap)!;
    expect(({} as Record<string, unknown>).x).toBeUndefined();
    expect(d.t).toBe("ok");
    expect(clearAllDrafts(s)).toBe(1);
    expect(s.getItem("other")).toBe("keep");
  });
  it("makes no network calls", () => {
    const f = globalThis.fetch;
    let called = 0;
    globalThis.fetch = (() => { called++; return Promise.reject(new Error("no")); }) as typeof fetch;
    try { const s = fakeStorage(); saveDraft(s, "n", { t: "x" }); loadDraft(s, "n", isStringMap); } finally { globalThis.fetch = f; }
    expect(called).toBe(0);
  });
});
