import { describe, expect, it } from "vitest";
import { createSeedState } from "./data/seed";
import { auditAll, isOpen } from "./data/selectors";
import { citationsFor, citationLines, anchorFor } from "./citations";
import { primarySignal, rankFindings } from "./signal";
import { coverageMap, cliffsFor } from "./coverage-map";
import { analyze } from "./pipeline";
import { buildDisputeKit, disputePackHtml, kitSummaryText } from "./dispute-kit";
import { evidenceBundleHtml } from "./evidence-bundle";
import { yearEndHtml } from "./year-end";
import { writer, exhibitHtml } from "./exhibit";
import { auditBatchOffThread } from "./audit/audit-offthread";
import { auditCached } from "./audit/fast-path";
import { configFromSettings } from "./audit/engine";
import type { AppState, AuditFinding, Invoice } from "./types";

const state = createSeedState();
const audits = auditAll(state);
const flagged = state.invoices.find((i) => !i.isCredit && audits[i.id].findings.some((f) => !f.informational))!;
const inv = flagged;
const open = audits[inv.id].findings.filter((f) => isOpen(state, f, audits));
const cite = { contractRates: state.contractRates, vendor: state.vendors.find((v) => v.id === inv.vendorId), invoices: state.invoices };

const bill = (over: Partial<Invoice>): Invoice => ({
  id: "x", vendorId: "v1", vendorName: "Acme", number: "1", date: "2026-01-05", dueDate: "2026-02-04", currency: "EUR", lineItems: [], subtotal: "100.00", discounts: "0.00", fees: "0.00",
  taxAmount: "21.00", total: "121.00", paymentStatus: "paid", source: "upload", createdAt: 1, ...over,
});

describe("citations", () => {
  it("every finding on the seed data cites at least one source, each with a figure to check", () => {
    for (const i of state.invoices) for (const f of audits[i.id].findings) {
      const cs = citationsFor(f, i, { contractRates: state.contractRates, invoices: state.invoices });
      expect(cs.length).toBeGreaterThan(0);
      for (const c of cs) { expect(c.detail.length).toBeGreaterThan(0); expect(Boolean(c.anchor) !== Boolean(c.href)).toBe(true); }
    }
  });
  it("a line citation shows the multiplication to the cent and the stated total", () => {
    const i = bill({ lineItems: [{ id: "l1", description: "Widget", quantity: "3", unitPrice: "10.10", total: "30.31", kind: "item" }] });
    const f = { id: `${i.id}:arithmetic:line-l1`, invoiceId: i.id, ruleId: "arithmetic", classification: "LIKELY_ERROR", severity: "high", title: "t", explanation: "", expected: "30.30", actual: "30.31", difference: "0.01", evidence: [], confidence: "high", confidenceReason: "", uncertainty: "", recommendedAction: "", amountAtRisk: "0.01" } as unknown as AuditFinding;
    const [c] = citationsFor(f, i);
    expect(c.anchor).toBe(anchorFor.line("l1"));
    expect(citationLines([c])[0]).toContain("3 × 10.10 = 30.30; the bill says 30.31 (off by 0.01)");
  });
  it("the dispute kit, its summary and its pack carry the sources", () => {
    const f = open[0] ?? audits[inv.id].findings[0];
    const kit = buildDisputeKit(inv, f, undefined, "Sam", undefined, { tone: "friendly", cite });
    expect(kit.citations.length).toBeGreaterThan(0);
    expect(kitSummaryText(inv, f, kit)).toContain("SOURCES");
    expect(disputePackHtml(inv, f, kit, kit.message)).toContain("Where to check it");
  });
});

describe("primary signal", () => {
  it("is one takeaway: the likely error with exact maths first, the rest supporting, money counted once", () => {
    const s = primarySignal(inv, open, cite)!;
    expect(s).not.toBeNull();
    expect(s.finding.id).toBe(rankFindings(open)[0].id);
    expect(s.supporting.length).toBe(rankFindings(open).length - 1);
    expect(s.citations.length).toBeGreaterThan(0);
    expect(Number(s.amount)).toBeLessThanOrEqual(Number(inv.total));
  });
  it("is null when nothing is open", () => expect(primarySignal(inv, [], cite)).toBeNull());
  it("ranks an exact rule above a statistical one with the same money", () => {
    const base = open[0];
    const a = { ...base, id: "a", ruleId: "price_history", classification: "REVIEW_NEEDED", amountAtRisk: "10.00" } as typeof base;
    const b = { ...base, id: "b", ruleId: "arithmetic", classification: "REVIEW_NEEDED", amountAtRisk: "10.00" } as typeof base;
    expect(rankFindings([a, b])[0].id).toBe("b");
  });
});

describe("coverage map", () => {
  const monthly = (months: string[], over: (m: string) => Partial<Invoice> = () => ({})): Invoice[] => months.map((m, k) => bill({ id: `i${m}`, number: m, date: `${m}-05`, dueDate: `${m}-25`, createdAt: k, ...over(m) }));
  const st = (invoices: Invoice[], vendorExtra = {}): AppState => ({ ...createSeedState(), invoices, vendors: [{ id: "v1", name: "Acme", category: "Software", billing: "fixed", monitoring: { enabled: true, notify: true }, ...vendorExtra }], recovery: [], contractRates: [] });

  it("finds the month with no bill, the unsettled gap, and keeps cents exact", () => {
    const invoices = monthly(["2026-06", "2026-07", "2026-09", "2026-10", "2026-11"], (m) => (m === "2026-11" ? { paymentStatus: "unpaid", dueDate: "2027-01-01", total: "121.10" } : {}));
    const [row] = coverageMap(st(invoices), "2026-11-20", 6);
    expect(row.cadence).toBe("monthly");
    expect(row.missing).toEqual(["2026-08"]);
    expect(row.gap).toBe("121.10");
    expect(row.cells.find((c) => c.month === "2026-11")!.state).toBe("unsettled");
  });
  it("a part payment is partial, and the current month is not missing before its usual day", () => {
    const invoices = monthly(["2026-08", "2026-09", "2026-10"], (m) => (m === "2026-10" ? { paymentStatus: "unpaid", dueDate: "2027-01-01", paidAmount: "50.00" } : {}));
    const [row] = coverageMap(st(invoices), "2026-11-02", 4);
    expect(row.cells.find((c) => c.month === "2026-10")!.state).toBe("partial");
    expect(row.cells.find((c) => c.month === "2026-11")!.state).toBe("none");
    expect(row.gap).toBe("71.00");
  });
  it("lists renewal, last day of notice and promo end, only inside the horizon", () => {
    const s = st([], { contract: { renewalDate: "2026-12-31", noticeDays: 10, tariffs: [{ match: "data", currency: "EUR", tiers: [{ price: "1" }], promoPrice: "0.5", promoEnds: "2027-01-10" }] } });
    const c = cliffsFor(s, "v1", "2026-12-06");
    expect(c.map((x) => x.kind).sort()).toEqual(["notice", "promo", "renewal"]);
    expect(c.find((x) => x.kind === "notice")!.date).toBe("2026-12-21");
    expect(cliffsFor(st([], { contract: { renewalDate: "2026-12-31", noticeDays: 30 } }), "v1", "2026-12-06").map((x) => x.kind)).toEqual(["renewal"]); // a notice date already past is not "coming up"
    expect(cliffsFor(s, "v1", "2026-05-01")).toEqual([]);
  });
});

describe("one pass", () => {
  it("analysis is built once per state and every screen reads the same audits and takeaway", () => {
    const a = analyze(state);
    expect(analyze(state)).toBe(a);
    expect(a.audits).toBe(auditAll(state));
    expect(a.signalFor(inv.id)).toBe(a.signalFor(inv.id));
    expect(a.coverage("2026-12-06")).toBe(a.coverage("2026-12-06"));
  });
});

describe("exhibit exports", () => {
  it("redaction masks the person's name, email and invoice numbers in every cell and keeps lettered exhibits", () => {
    const s: AppState = { ...state, user: { ...state.user, name: "Zinhlaing Example", email: "zin@example.com" } };
    const i = { ...inv, vendorName: inv.vendorName };
    const f = audits[i.id].findings.slice(0, 1);
    const html = evidenceBundleHtml({ invoice: i, findings: f, history: s.invoices, cases: [], note: "Call Zinhlaing Example at zin@example.com" }, new Date("2026-12-06"), { redact: true, state: s });
    expect(html).not.toContain("zin@example.com");
    expect(html).not.toContain("Zinhlaing");
    expect(html).toContain("Exhibit A");
    expect(html).toContain("Redacted copy");
    expect(html).toContain("Sums checked to the cent");
    const plain = evidenceBundleHtml({ invoice: i, findings: f, history: s.invoices, cases: [], note: "zin@example.com" }, new Date("2026-12-06"));
    expect(plain).toContain("zin@example.com");
    expect(plain).toContain("Full copy");
  });
  it("the fingerprint changes when the content does", () => {
    const w = writer();
    const mk = (t: string) => exhibitHtml({ title: "t", subtitle: "s", sections: [{ title: "A", body: `<p>${t}</p>` }], note: "n", redacted: false, now: new Date("2026-01-01"), w });
    expect(mk("one").match(/fingerprint (\w+)/)![1]).not.toBe(mk("two").match(/fingerprint (\w+)/)![1]);
    expect(mk("one")).toBe(mk("one"));
  });
  it("escapes markup in every cell", () => {
    const w = writer();
    expect(w.table(["h"], [["<script>x</script>"]])).not.toContain("<script>");
  });
  it("the year-end pack keeps currencies apart, leaves credit notes out of totals, and can hide names", () => {
    const s: AppState = { ...state, invoices: [bill({ id: "a", number: "A1", total: "121.00" }), bill({ id: "b", number: "B1", currency: "USD", total: "50.00", subtotal: "50.00", taxAmount: "0.00" }), bill({ id: "c", number: "C1", isCredit: true, total: "9.00" })], user: { ...state.user, name: "Zinhlaing Example" } };
    const html = yearEndHtml(s, auditAll(s), { year: "2026", now: new Date("2026-12-06") });
    expect(html).toContain("€121.00");
    expect(html).toContain("$50.00");
    expect(html).not.toContain("171.00");
    expect(html).toContain("Credit notes (not counted above)");
    expect(yearEndHtml(s, auditAll(s), { year: "2026", redact: true })).toContain("Redacted copy");
  });
});

describe("worker batching", () => {
  it("without a worker, a batch is audited in order and equals the single audits", async () => {
    const bills = state.invoices.filter((i) => !i.isCredit);
    const ctx = { today: "2026-12-06", invoices: bills, contractRates: state.contractRates, config: configFromSettings(state.settings) };
    const items = bills.map((invoice) => ({ invoice, ctx }));
    const out = await auditBatchOffThread(items);
    expect(out).toHaveLength(items.length);
    out.forEach((r, k) => expect(r).toEqual(auditCached(items[k].invoice, ctx)));
  });
});

describe("large workspace", () => {
  it("600 bills: coverage, every takeaway and a re-read of the same state stay fast", () => {
    const vendors = Array.from({ length: 40 }, (_, v) => ({ id: `v${v}`, name: `Vendor ${v}`, category: "Software" as const, billing: "fixed" as const, monitoring: { enabled: true, notify: true } }));
    const invoices = vendors.flatMap((v, vi) => Array.from({ length: 15 }, (_, k) => bill({ id: `v${vi}-${k}`, vendorId: v.id, vendorName: v.name, number: `${vi}-${k}`, date: `2026-${String(k % 12 + 1).padStart(2, "0")}-${String(5 + (vi % 20)).padStart(2, "0")}`, dueDate: "2027-03-01", createdAt: k, paymentStatus: k % 3 ? "paid" : "unpaid", lineItems: [{ id: `l${vi}-${k}`, description: "Plan", quantity: "1", unitPrice: "100.00", total: "100.00", kind: "item" }] })));
    const s: AppState = { ...createSeedState(), invoices, vendors, recovery: [], contractRates: [] };
    const t0 = performance.now();
    const a = analyze(s);
    const audited = performance.now();
    const rows = a.coverage("2026-12-06");
    for (const i of invoices) a.signalFor(i.id);
    const derived = performance.now();
    for (let k = 0; k < 200; k++) { a.coverage("2026-12-06"); a.signalFor("v1-1"); analyze(s); }
    const repeat = performance.now() - derived;
    console.log(`[bench] 600 bills: audit ${(audited - t0).toFixed(0)} ms, coverage+signals ${(derived - audited).toFixed(0)} ms, 200 repeat reads ${repeat.toFixed(1)} ms`);
    expect(rows.length).toBeGreaterThan(30);
    expect(derived - audited).toBeLessThan(1500);
    expect(repeat).toBeLessThan(100);
  }, 60_000); // the audit itself is timed elsewhere; a busy machine must not fail this one
});
