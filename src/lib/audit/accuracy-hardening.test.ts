import { describe, expect, it } from "vitest";
import { createSeedState } from "../data/seed";
import { auditAll } from "../data/selectors";
import { baselinePolicy, contaminatedInvoiceIds, creditedByInvoice } from "../credits";
import type { AppState, Invoice, InvoiceLineItem } from "../types";
import { auditInvoice } from "./engine";
import { compareToHistory } from "./history";
import { D } from "./money";
import { pdfLinesToText } from "../extraction/pdf-layout";
import { parseText } from "../extraction/parsers";
import { extractInvoice } from "../extraction";
import { isCreditDocument } from "../extraction/credit";
import { DEFAULT_CONFIG, type AuditContext } from "./types";

let n = 0;
const ln = (description: string, total: string, extra: Partial<InvoiceLineItem> = {}): InvoiceLineItem => ({ id: `l${n++}`, description, quantity: "1", unitPrice: total, total, kind: "item", ...extra });
const inv = (o: Partial<Invoice> & { lines: InvoiceLineItem[] }): Invoice => {
  const { lines, ...rest } = o;
  const sub = lines.reduce((a, l) => a.plus(D(l.total)), D(0)).toFixed(2);
  return { id: `i${n++}`, vendorId: "v1", vendorName: "Vattenfall", number: `N-${n}`, date: "2026-05-04", dueDate: "2026-05-18", currency: "EUR", lineItems: lines, subtotal: sub, discounts: "0.00", fees: "0.00", taxAmount: "0.00", total: sub, paymentStatus: "unpaid", source: "upload", createdAt: n, ...rest };
};
const ctx = (invoices: Invoice[], extra: Partial<AuditContext> = {}): AuditContext => ({ today: "2026-11-26", invoices, contractRates: [], config: DEFAULT_CONFIG, ...extra });
const rules = (i: Invoice, c = ctx([i])) => auditInvoice(i, c).findings.filter((f) => !f.informational).map((f) => f.ruleId);

describe("tax-inclusive (BTW) documents", () => {
  it("does not flag a café receipt whose lines already include 9% BTW", () => {
    const r = inv({ lines: [ln("Cappuccino x2", "7.00", { taxRate: "9" }), ln("Appeltaart", "4.50", { taxRate: "9" })], taxAmount: "0.95", taxRate: "9", total: "11.50" });
    expect(rules(r)).toEqual([]);
  });
  it("does not flag mixed 9% + 21% receipts where the BTW block is a breakdown", () => {
    const r = inv({ lines: [ln("Brood", "2.50"), ln("Melk", "1.20"), ln("Afwasmiddel", "3.10")], taxAmount: "0.84", total: "6.80" });
    expect(rules(r)).toEqual([]);
  });
  it("still flags a tax-exclusive bill whose total is wrong", () => {
    const r = inv({ lines: [ln("Hosting", "100.00", { taxRate: "21" })], taxAmount: "21.00", taxRate: "21", total: "130.00" });
    expect(rules(r)).toContain("arithmetic");
  });
  it("still flags an inclusive-looking bill whose tax is not the embedded share", () => {
    const r = inv({ lines: [ln("Cappuccino", "10.90", { taxRate: "9" })], taxAmount: "3.00", taxRate: "9", total: "10.90" });
    expect(rules(r)).toContain("tax");
  });
  it("keeps a tax-exclusive bill (lines + tax = total) working as before", () => {
    const r = inv({ lines: [ln("Hosting", "100.00", { taxRate: "21" })], taxAmount: "21.00", taxRate: "21", total: "121.00" });
    expect(rules(r)).toEqual([]);
  });
});

describe("multi-page bills: summary rollups are not billable lines", () => {
  const lines = ["Vattenfall B.V.", "Factuurnummer: VF-2026-77", "Factuurdatum: 04-05-2026", "Vervaldatum: 18-05-2026",
    "Samenvatting stroom 1 84,20 84,20", "Samenvatting gas 1 60,00 60,00",
    "Leveringskosten stroom 1 40,00 40,00", "Verbruik stroom 1 44,20 44,20", "Leveringskosten gas 1 25,00 25,00", "Verbruik gas 1 35,00 35,00",
    "Totaal stroom 84,20", "BTW 21% 30,34", "Totaal te betalen 174,54"];
  it("keeps the leaf lines and the real total when the layout is turned into text", () => {
    const text = pdfLinesToText(lines);
    expect(text).not.toMatch(/Samenvatting/);
    expect(text).toContain("Total: 174.54".replace(".", ",").replace("174,54", "174,54"));
    const e = parseText(text, "EUR", "pdf");
    expect(e.lines.map((l) => l.total)).toEqual(["40.00", "44.20", "25.00", "35.00"]);
    expect(e.total).toBe("174.54");
  });
  it("does not raise a double-counted alert for a rollup the arithmetic already excludes", () => {
    const leaves = [ln("Leveringskosten stroom", "40.00"), ln("Verbruik stroom", "44.20"), ln("Vaste kosten", "12.50")];
    const rollup = ln("Totaal stroom", "84.20");
    const i = inv({ lines: [...leaves, rollup], subtotal: "96.70", total: "96.70" });
    expect(auditInvoice(i, ctx([i])).findings.map((f) => f.id)).not.toEqual(expect.arrayContaining([expect.stringContaining("dp-subbundle")]));
  });
  it("still flags a genuinely double-billed bundle", () => {
    const i = inv({ lines: [ln("Plan A", "40.00"), ln("Plan B", "44.20"), ln("Bundle A+B", "84.20")] });
    expect(auditInvoice(i, ctx([i])).findings.some((f) => f.id.includes("dp-subbundle"))).toBe(true);
  });
});

const bills = (amounts: string[], vendorId = "v1"): Invoice[] => amounts.map((a, k) => inv({ vendorId, id: `b${vendorId}${k}`, number: `B-${k}`, date: `2026-0${k + 1}-01`, dueDate: `2026-0${k + 1}-28`, createdAt: k + 1, lines: [ln("Plan", a)] }));

describe("credit notes net the original bill out of baselines", () => {
  const state = (invoices: Invoice[], extra: Partial<AppState> = {}): AppState => ({ ...createSeedState(), invoices, vendors: [], credits: [], decisions: {}, ...extra });
  it("a €200 bill reversed by a -€200 credit note leaves no trace in the vendor average", () => {
    const base = bills(["100.00", "100.00", "200.00", "100.00"]);
    const credit = inv({ id: "c1", number: "CN-1", date: "2026-03-15", isCredit: true, createdAt: 10, lines: [ln("Creditnota", "200.00")] });
    const s = state([...base, credit]);
    expect(creditedByInvoice(s).get("b" + "v1" + "2")?.toFixed(2)).toBe("200.00");
    const policy = baselinePolicy(s);
    expect(policy.exclude.has("bv12")).toBe(true);
    const last = base[3];
    const c = ctx(base, { baseline: policy });
    expect(compareToHistory(last, c).average).toBe("100.00");
    expect(compareToHistory(last, ctx(base)).average).not.toBe("100.00");
  });
  it("a partial credit lowers the bill's weight in the baseline in proportion", () => {
    const base = bills(["100.00", "200.00", "100.00"]);
    const credit = inv({ id: "c2", number: "CN-2", date: "2026-02-20", isCredit: true, createdAt: 11, lines: [ln("Verrekening", "50.00")] });
    const s = state([...base, credit], { credits: [{ id: "cr", creditId: "c2", relatedInvoiceId: "bv11", events: [] }] });
    const adj = baselinePolicy(s).adjusted.get("bv11")!;
    expect(adj.discounts).toBe("50.00");
    expect(compareToHistory(base[2], ctx(base, { baseline: baselinePolicy(s) })).average).toBe("125.00");
  });
  it("a credit of another vendor or currency is never netted", () => {
    const base = bills(["100.00", "200.00"]);
    const credit = inv({ id: "c3", vendorId: "other", number: "CN-3", date: "2026-02-20", isCredit: true, createdAt: 12, lines: [ln("Credit", "200.00")] });
    expect(creditedByInvoice(state([...base, credit])).size).toBe(0);
  });
});

describe("baseline contamination guard", () => {
  const base = bills(["100.00", "100.00", "100.00", "300.00"]);
  const s: AppState = { ...createSeedState(), invoices: base, vendors: [], credits: [], decisions: {} };
  it("a confirmed overcharge is excluded from the history used for later bills", () => {
    const decisions = { "bv13:arithmetic:total": "confirmed" } as const;
    expect([...contaminatedInvoiceIds({ ...s, decisions })]).toEqual(["bv13"]);
  });
  it("a spike dismissed as a one-off is excluded; a dismissed duplicate-line finding is not", () => {
    expect(contaminatedInvoiceIds({ ...s, decisions: { "bv13:price_history": "dismissed" } }).has("bv13")).toBe(true);
    expect(contaminatedInvoiceIds({ ...s, decisions: { "bv13:duplicate_line:x": "dismissed" } }).size).toBe(0);
    expect(contaminatedInvoiceIds({ ...s, decisions: { "bv13:price_history": "open" } }).size).toBe(0);
  });
  it("the next bill is still measured against the clean level, not the overcharge", () => {
    const next = inv({ id: "next", number: "B-9", date: "2026-06-01", dueDate: "2026-06-28", createdAt: 99, lines: [ln("Plan", "300.00")] });
    const all = [...base, next];
    const dirty = compareToHistory(next, ctx(all));
    const clean = compareToHistory(next, ctx(all, { baseline: baselinePolicy({ ...s, invoices: all, decisions: { "bv13:arithmetic:total": "confirmed" } }) }));
    expect(D(dirty.average!).gt(130)).toBe(true);
    expect(clean.average).toBe("100.00");
    expect(clean.previous).toBe("100.00");
  });
  it("auditAll re-audits when a decision changes what the baseline is", () => {
    const st: AppState = { ...createSeedState() };
    const first = auditAll(st);
    const flagged = Object.values(first).flatMap((a) => a.findings).find((f) => f.ruleId === "price_history");
    if (!flagged) return;
    const second = auditAll({ ...st, decisions: { ...st.decisions, [flagged.id]: "dismissed" } });
    expect(second).not.toBe(first);
  });
});

describe("credit documents are recognised", () => {
  it("reads a Dutch Creditnota with a negative total as a credit with positive amounts", async () => {
    const text = "Studio Noord B.V.\nCreditnota 2026-044\nFactuurdatum: 20-05-2026\nWebsite ontwerp -200,00\nBTW 21% -42,00\nTotaal -242,00";
    expect(isCreditDocument(text)).toBe(true);
    const e = await extractInvoice({ kind: "text", text }, { defaultCurrency: "EUR" });
    expect(e.isCredit).toBe(true);
    expect(e.total).toBe("242.00");
  });
  it("treats a negative grand total as a reversal even without the word credit", () => {
    expect(isCreditDocument("Factuur 5\nTotaal te betalen -€ 200,00")).toBe(true);
    expect(isCreditDocument("Factuur 5\nTotaal te betalen € 200,00")).toBe(false);
  });
  it("reads a verrekening line as an adjustment, not as a charge", () => {
    const e = parseText("Energie Noord B.V.\nFactuur 77\nFactuurdatum: 04-05-2026\nStroom 100,00\nVerrekening 20,00\nTotaal 80,00", "EUR");
    expect(e.discounts).toBe("20.00");
    expect(e.lines.map((l) => l.total)).toEqual(["100.00"]);
  });
});
