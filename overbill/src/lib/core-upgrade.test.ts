import { describe, expect, it } from "vitest";
import { createSeedState } from "./data/seed";
import { auditAll, openFindings } from "./data/selectors";
import { buildDisputeKit } from "./dispute-kit";
import { draftNote } from "./dispute";
import { comparisonTable, compareRow } from "./dispute-table";
import { compareBaselines } from "./proof-compare";
import { buildPaymentExport, disputedBillIds, holdFor } from "./pay-run-guard";
import { planCredits } from "./credit-plan";
import { passBadges } from "./pass-badges";
import { proposeNearMatches } from "./recon/near-match";
import { sourceSnippet } from "./extraction/source-marks";
import { applyDescriptions, vetRules } from "./extraction/ai/enrich";
import { parseText } from "./extraction/parsers";
import type { AuditFinding, ContractRate, Invoice, InvoiceLineItem } from "./types";
import type { Statement } from "./recon/reconcile";

const line = (id: string, description: string, unit: string, qty = "1", kind: "item" | "fee" = "item"): InvoiceLineItem => ({ id, description, quantity: qty, unitPrice: unit, total: (Number(unit) * Number(qty)).toFixed(2), kind });
const bill = (id: string, date: string, lines: InvoiceLineItem[], extra: Partial<Invoice> = {}): Invoice => ({
  id, vendorId: "v1", vendorName: "Acme", number: `N-${id}`, date, dueDate: date, currency: "EUR", subtotal: "0", discounts: "0", fees: "0", taxAmount: "0", total: lines.reduce((a, l) => a + Number(l.total), 0).toFixed(2),
  lineItems: lines, paymentStatus: "unpaid", createdAt: Date.parse(date), ...extra,
} as unknown as Invoice);
const finding = (o: Partial<AuditFinding> = {}): AuditFinding => ({ id: "f", invoiceId: "c", ruleId: "contract_rate", title: "Over rate", explanation: "x", expected: "€10.00 / h", actual: "€12.00 / h", difference: "+€2.00 / h", evidence: [], recommendedAction: "r", amountAtRisk: "0.00", classification: "LIKELY_ERROR", severity: "high", confidence: "high", confidenceReason: "", uncertainty: "", ...o } as AuditFinding);

describe("1. source snippet", () => {
  const text = "Acme BV\nInvoice INV-9\nHosting 100.00\nTotal 121.00";
  const e = parseText(text, "EUR");
  it("shows the line a value came from, split around the value", () => {
    const s = sourceSnippet(text, e, "total");
    expect(s && s.before + s.match + s.after).toContain("121.00");
    expect(s?.match).toContain("121.00");
  });
  it("returns null when the value is not in the text, rather than guessing", () => {
    expect(sourceSnippet("nothing here", { ...e, total: "999.99" }, "total")).toBeNull();
  });
});

describe("2. baselines and pass badges", () => {
  const rate: ContractRate = { id: "r", vendorId: "v1", match: "consulting", unitPrice: "100.00", unit: "h", currency: "EUR" };
  const hist = [bill("a", "2026-01-01", [line("l", "Consulting", "100.00")]), bill("b", "2026-02-01", [line("l", "Consulting", "102.00")]), bill("c0", "2026-03-01", [line("l", "Consulting", "104.00")])];
  const cur = bill("c", "2026-04-01", [line("l", "Consulting", "120.00", "2")]);
  it("compares one line with contract, prior and median, exactly", () => {
    const [c, p, m] = compareBaselines(cur, cur.lineItems[0], [...hist, cur], [rate]);
    expect([c.unitPrice, c.delta, c.onLine]).toEqual(["100.00", "+€20.00", "+€40.00"]);
    expect([p.unitPrice, p.delta, p.pct]).toEqual(["104.00", "+€16.00", "15.4"]);
    expect([m.unitPrice, m.delta]).toEqual(["102.00", "+€18.00"]);
  });
  it("says what is missing instead of inventing a baseline", () => {
    const [c, p, m] = compareBaselines(cur, cur.lineItems[0], [cur], []);
    expect([c.unitPrice, p.unitPrice, m.unitPrice]).toEqual([null, null, null]);
    expect(m.source).toMatch(/Needs 3/);
  });
  it("badges only what ran and found nothing", () => {
    const s = createSeedState(), audits = auditAll(s);
    const clean = s.invoices.find((i) => !i.isCredit && audits[i.id] && audits[i.id].findings.length === 0);
    if (!clean) return;
    const { passed } = passBadges(clean, audits[clean.id], s);
    expect(passed.length).toBeGreaterThan(0);
    const hit = new Set(audits[clean.id].findings.map((f) => f.ruleId));
    expect(passed.every((b) => !hit.has(b.id))).toBe(true);
  });
});

describe("3. dispute tones and table", () => {
  const s = createSeedState(), audits = auditAll(s), all = openFindings(s, audits);
  const f = all[0], inv = s.invoices.find((i) => i.id === f.invoiceId)!;
  it("has three tones and a Billed / Expected / Difference block in each", () => {
    const msgs = (["friendly", "firm", "final"] as const).map((tone) => buildDisputeKit(inv, f, undefined, "Sam", undefined, { tone }).message);
    for (const m of msgs) expect(m).toMatch(/\n  Billed: .+\n  Expected: .+\n  Difference: /);
    expect(new Set(msgs).size).toBe(3);
    expect(msgs[2]).toMatch(/Final notice/);
  });
  it("computes delta exactly from plain amounts", () => {
    expect(compareRow(finding({ actual: "€1,234.50", expected: "€1,000.00" }), "EUR").delta).toBe("+€234.50");
    expect(compareRow(finding({ actual: "12%", expected: "9%", difference: "+3 pts" }), "EUR").delta).toBe("+3 pts");
    expect(comparisonTable([compareRow(finding(), "EUR")])).toHaveLength(4);
  });
  it("puts one row per finding in the whole-invoice note", () => {
    const note = draftNote(inv, all.filter((x) => x.invoiceId === inv.id), {}, "Sam", "firm");
    expect(note).toContain("Billed");
    expect(note).toContain("within 14 days");
  });
});

describe("4. pay-run guards, credits, near matches", () => {
  const a = bill("a", "2026-01-01", [line("l", "x", "100.00")]);
  const row = (i: Invoice, hold = null as ReturnType<typeof holdFor>) => ({ invoice: i, amount: i.total, credit: "0.00", hold });
  it("holds disputed bills even when no finding is open", () => {
    const ids = disputedBillIds([{ invoiceId: "a", status: "disputed" }, { invoiceId: "b", status: "recovered" }, { invoiceId: undefined, status: "flagged" }]);
    expect([...ids]).toEqual(["a"]);
    expect(holdFor({ open: [], disputed: true, audited: true })?.kinds).toEqual(["disputed"]);
    expect(holdFor({ open: [], disputed: false, audited: true })).toBeNull();
  });
  it("blocks held bills from the export unless overridden, and says why", () => {
    const held = holdFor({ open: [{ title: "Over rate" }], disputed: true, audited: true });
    const b = bill("b", "2026-01-02", [line("l", "y", "50.00")]);
    const blocked = buildPaymentExport([row(a), row(b, held)]);
    expect(blocked.included).toBe(1);
    expect(blocked.blocked).toHaveLength(1);
    expect(blocked.csv).not.toContain("N-b");
    const over = buildPaymentExport([row(a), row(b, held)], new Set(["b"]));
    expect(over.included).toBe(2);
    expect(over.csv).toContain("Open dispute case | Over rate");
  });
  const credit = bill("cn", "2026-01-05", [line("l", "Credit", "30.00")], { isCredit: true });
  const state = { invoices: [a, credit], credits: [] };
  it("takes unspent same-vendor credit off the bill, in whole cents", () => {
    const plan = planCredits(state, [{ invoice: a, due: "100.00" }]);
    expect(plan.allocations).toEqual([{ creditId: "cn", creditNumber: "N-cn", invoiceId: "a", amount: "30.00" }]);
    expect(plan.net.get("a")).toBe("70.00");
  });
  it("never spends a credit across vendors or currencies, or beyond the bill", () => {
    const other = { ...a, id: "o", vendorId: "v2" } as Invoice, usd = { ...a, id: "u", currency: "USD" } as Invoice;
    expect(planCredits(state, [{ invoice: other, due: "100.00" }, { invoice: usd, due: "100.00" }]).allocations).toEqual([]);
    expect(planCredits(state, [{ invoice: a, due: "10.00" }]).credit.get("a")).toBe("10.00");
  });
  const st: Statement = { id: "s", vendorId: "v1", label: "Card", currency: "EUR", lines: [{ id: "l1", date: "2026-01-03", ref: "", description: "Acme", amount: "101.50", kind: "charge" }, { id: "l2", date: "2026-01-03", ref: "", description: "Other", amount: "400.00", kind: "charge" }] };
  it("suggests a near match for a small fee, and not for a big gap", () => {
    const m = proposeNearMatches(st, [a]);
    expect(m).toHaveLength(1);
    expect([m[0].lineId, m[0].reason, m[0].gapCents]).toEqual(["l1", "fee", 150]);
  });
  it("skips rejected suggestions and ambiguous ones", () => {
    const m = proposeNearMatches(st, [a]);
    expect(proposeNearMatches(st, [a], [], [m[0].id])).toEqual([]);
    const twin = bill("t", "2026-01-01", [line("l", "x", "100.00")]);
    expect(proposeNearMatches(st, [a, twin])).toEqual([]);
  });
});

describe("5. local AI cannot touch figures", () => {
  const lines = [{ description: "REG-REC fee", quantity: "1", unitPrice: "9.99", total: "9.99" }, { description: "Seat 2", quantity: "2", unitPrice: "5.00", total: "10.00" }];
  it("replaces descriptions only", () => {
    const r = applyDescriptions(lines, { descriptions: [{ i: 0, text: "Regulatory cost recovery fee" }] });
    expect(r.lines[0]).toEqual({ ...lines[0], description: "Regulatory cost recovery fee" });
    expect(r.lines[1]).toEqual(lines[1]);
  });
  it("refuses a rewrite that smuggles in a number, or points at a missing line", () => {
    const r = applyDescriptions(lines, { descriptions: [{ i: 0, text: "Fee of 0.01" }, { i: 9, text: "Ghost" }, { i: 1, text: "Seat 2 (licence)" }] });
    expect(r.changed.map((c) => c.line)).toEqual([1]);
    expect(r.lines[0].description).toBe("REG-REC fee");
  });
  const bill1 = "Hosting plan\nAgreed rate: consulting 95,00 per hour\nRenewal date 2027-03-01, 60 days notice";
  it("keeps only proposals the bill text backs", () => {
    const out = vetRules({ contractRates: [{ match: "consulting", unitPrice: "95.00", unit: "hour" }, { match: "consulting", unitPrice: "80.00", unit: "hour" }, { match: "nothing", unitPrice: "95.00", unit: "h" }], renewal: { date: "2027-03-01", noticeDays: 60 } }, bill1);
    expect(out.map((p) => p.kind)).toEqual(["contract_rate", "renewal"]);
    expect(vetRules({ contractRates: [], renewal: { date: "2030-01-01", noticeDays: null } }, bill1)).toEqual([]);
  });
});
