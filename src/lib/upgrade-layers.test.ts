import { describe, expect, it } from "vitest";
import { compareRates, restatePrice } from "./engine/uom";
import { explainGap } from "./engine/residuals";
import { netOpen } from "./ledger/net-open";
import { buildShortPay } from "./short-pay";
import { fieldProvenance, needsLook } from "./extraction/provenance";
import { bindColumns, boundLinesToText, figure } from "./extraction/column-bind";
import { splitBills, splitByInvoiceNumber } from "./extraction/split";
import { segmentPdf } from "./extraction/multi-invoice";
import { governing, orderByAuthority, resolveFigure } from "./forensic/precedence";
import { findingWeight, recencyPermille } from "./forensic/weight";
import { corroborate } from "./forensic/corroborate";
import { emptyHistory, planUndo, recordBatch } from "./queue-history";
import { contradictions, gateDispute, type LedgerFacts } from "./grounding/ledger-gate";
import { proofCardModel } from "./proof-image";
import { projectColumns, resolveProfile } from "./export-profiles";
import { matchFields } from "./insights/xray";
import { createSeedState } from "./data/seed";
import type { ExtractedInvoice } from "./extraction/types";
import type { AuditFinding, Invoice, InvoiceLineItem } from "./types";

const line = (id: string, quantity: string, unitPrice: string, total: string, description = id): InvoiceLineItem => ({ id, description, quantity, unitPrice, total, kind: "item" });
const bill = (lines: InvoiceLineItem[], over: Partial<Invoice> = {}): Invoice => {
  const base = createSeedState().invoices[0];
  const sub = lines.reduce((a, l) => a + Math.round(Number(l.total) * 100), 0);
  return { ...base, id: "t1", number: "T-1", currency: "EUR", date: "2026-11-01", dueDate: "2026-11-15", lineItems: lines, subtotal: (sub / 100).toFixed(2), discounts: "0.00", fees: "0.00", taxAmount: "0.00", taxRate: undefined, total: (sub / 100).toFixed(2), isCredit: false, voided: undefined, paymentStatus: "unpaid", paidAmount: undefined, fxCharged: undefined, retention: undefined, ...over } as Invoice;
};
const F = (id: string, o: Partial<AuditFinding> = {}): AuditFinding => ({ id: `t1:${id}`, invoiceId: "t1", ruleId: "price_history", classification: "REVIEW_NEEDED", severity: "medium", title: id, explanation: "", expected: "", actual: "", difference: "", evidence: [], confidence: "medium", confidenceReason: "", uncertainty: "", recommendedAction: "", amountAtRisk: "10.00", ...o });

describe("unit and term normalisation", () => {
  it("restates a price exactly on another pack size or term", () => {
    expect(restatePrice("4.00", "per kg", "Cheese 500 g", 2)).toMatchObject({ kind: "scaled", price: "2.00" });
    expect(restatePrice("100.00", "per month", "Support, annual", 2)).toMatchObject({ kind: "scaled", price: "1200.00" });
    expect(restatePrice("1.00", "per each", "per dozen", 2).price).toBe("12.00");
  });
  it("never converts across dimensions and says nothing when a side is silent", () => {
    expect(restatePrice("10.00", "per day", "per month").kind).toBe("incomparable");
    expect(restatePrice("10.00", "Hosting", "per month").kind).toBe("unstated");
    expect(restatePrice("10.00", "per kg", "per kg").kind).toBe("same");
  });
  it("compares rates after restating the earlier one", () => {
    const c = compareRates({ price: "4.00", text: "per kg" }, { price: "2.20", text: "500 g" });
    expect(c.comparable).toBe(true);
    expect(c.bps).toBe(BigInt(1000)); // 2.00 -> 2.20 is +10%
    expect(compareRates({ price: "1", text: "per day" }, { price: "1", text: "per month" }).comparable).toBe(false);
  });
});

describe("named causes of a residual", () => {
  it("adds up to the gap and separates a line slip from a footing error", () => {
    const inv = bill([line("a", "3", "10.00", "31.00")], { total: "40.00", subtotal: "31.00" });
    const e = explainGap(inv)!;
    expect(e.balanced).toBe(true);
    expect(e.parts.map((p) => p.cause)).toContain("line");
    const sum = e.parts.reduce((s, p) => s + Math.round(Number(p.amount) * 100), 0);
    expect(sum / 100).toBe(Number(e.gap));
  });
  it("puts a vendor's conversion against the reference rate on top as fx_spread", () => {
    const inv = bill([line("a", "1", "100.00", "100.00")], { fxCharged: { from: "USD", amount: "100.00", rate: "0.95", refRate: "0.92" } });
    const e = explainGap(inv)!;
    expect(e.parts.find((p) => p.cause === "fx_spread")).toMatchObject({ amount: "3.00", kind: "real" });
    expect(e.balanced).toBe(true);
  });
  it("keeps a tax difference past both valid discount splits as a real tax cause", () => {
    const lines = [line("a", "1", "10.00", "10.00"), line("b", "1", "20.00", "20.00")];
    lines[0].taxRate = "9"; lines[1].taxRate = "21";
    const inv = bill(lines, { discounts: "3.00", subtotal: "30.00", taxAmount: "4.47", total: "31.47" });
    const e = explainGap(inv)!;
    expect(e.balanced).toBe(true);
    expect(e.parts).toEqual([expect.objectContaining({ cause: "tax", amount: "-0.12", kind: "real" })]);
  });
});

describe("allocation as a named cause", () => {
  const mk = (taxAmount: string, total: string) => bill(["1.15", "2.35", "4.45"].map((a, i) => ({ ...line(`l${i}`, "1", a, a), taxRate: "21" })), { discounts: "0.01", subtotal: "7.95", taxAmount, total });
  it("names the one-cent gap between the two valid discount splits as method, not error", () => {
    const e = explainGap(mk("1.66", "9.60"))!;
    expect(e.balanced).toBe(true);
    expect(e.parts).toEqual([expect.objectContaining({ cause: "allocation", amount: "-0.01", kind: "method" })]);
    expect(e.real).toBe("0.00");
  });
  it("leaves the rest on tax when the stated tax is past both methods", () => {
    const e = explainGap(mk("0.00", "7.94"))!;
    expect(e.parts.map((p) => p.cause)).toEqual(["allocation", "tax"]);
    expect(e.parts[1].kind).toBe("real");
  });
});

describe("net open balance", () => {
  const state = (inv: Invoice) => ({ invoices: [inv], credits: [], recovery: [] }) as never;
  it("short-pay offsets reduce what is open once, and balance exactly", () => {
    const inv = bill([line("a", "1", "100.00", "100.00")]);
    const sp = buildShortPay(inv, [{ ref: "DISP-1", amount: "25.00" }]);
    if ("error" in sp) throw new Error(sp.error);
    const n = netOpen(state(inv), inv, [sp]);
    expect(n).toMatchObject({ billed: "100.00", shortPaid: "25.00", open: "75.00", balanced: true });
  });
  it("never deducts more than was open and says so", () => {
    const inv = bill([line("a", "1", "100.00", "100.00")], { paymentStatus: "paid" });
    const sp = buildShortPay(bill([line("a", "1", "100.00", "100.00")]), [{ ref: "D", amount: "25.00" }]);
    if ("error" in sp) throw new Error(sp.error);
    const n = netOpen(state(inv), inv, [sp]);
    expect(n.open).toBe("0.00");
    expect(n.notes.join(" ")).toMatch(/only 0\.00 was open/);
  });
  it("a voided bill owes nothing and turns a payment into money owed back", () => {
    const inv = bill([line("a", "1", "100.00", "100.00")], { voided: { on: "2026-11-05" }, paymentStatus: "paid" });
    expect(netOpen(state(inv), inv)).toMatchObject({ open: "0.00", owedBack: "100.00", voided: true });
  });
});

describe("field provenance", () => {
  const e = (o: Partial<ExtractedInvoice> = {}): ExtractedInvoice => ({
    vendorName: "Acme BV", number: "INV-77", date: "2026-11-01", dueDate: "2026-11-15", currency: "EUR", subtotal: "100.00", discounts: "0.00", fees: "0.00", taxAmount: "21.00", total: "121.00",
    lines: [{ description: "Hosting", quantity: "1", unitPrice: "100.00", total: "100.00", kind: "item" }], lowConfidence: [], method: "text",
    rawText: "Vendor: Acme BV\nInvoice number: INV-77\nInvoice date: 2026-11-01\nDue date: 2026-11-15\nHosting | 1 | 100.00 | 100.00\nTotal 121.00", ...o,
  });
  it("verifies a total only when it is in the text and the lines foot to it", () => {
    const p = fieldProvenance(e());
    expect(p.total.tier).toBe("verified");
    expect(p.number.tier).toBe("read");
    expect(p.dueDate.tier).toBe("verified");
  });
  it("marks a value not in the text, a flagged one and an empty one", () => {
    const p = fieldProvenance(e({ number: "INV-99", lowConfidence: ["total"], vendorName: "" }));
    expect(p.number.tier).toBe("inferred");
    expect(p.total.tier).toBe("inferred");
    expect(p.vendorName.tier).toBe("missing");
    expect(needsLook(p)).toEqual(expect.arrayContaining(["vendorName", "number", "total"]));
  });
  it("does not call a total verified when the lines do not foot", () => {
    expect(fieldProvenance(e({ total: "130.00", rawText: "Total 130.00" })).total.tier).toBe("read");
  });
});

describe("column-anchored binding", () => {
  const W = (text: string, x0: number, x1: number, y: number) => ({ text, x0, x1, y0: y, y1: y + 10 });
  const words = [
    W("Description", 10, 90, 10), W("Qty", 200, 220, 10), W("Unit", 260, 285, 10), W("price", 290, 320, 10), W("Amount", 360, 410, 10),
    W("Hosting", 10, 60, 40), W("plan", 65, 90, 40), W("2", 205, 215, 40), W("10.00", 280, 320, 40), W("20.00", 375, 410, 40),
    W("Setup", 10, 50, 70), W("50.00", 285, 320, 70), W("50.00", 375, 410, 70), // no quantity cell
    W("Support", 10, 60, 100), W("3", 205, 215, 100), W("5.00", 285, 320, 100), W("16.00", 375, 410, 100), // does not multiply
    W("Total", 10, 50, 140), W("86.00", 375, 410, 140),
  ];
  it("binds a figure to the heading it sits under, not to its order", () => {
    const b = bindColumns(words)!;
    expect(b.lines).toHaveLength(3);
    expect(b.lines[0]).toMatchObject({ description: "Hosting plan", quantity: "2", unitPrice: "10.00", total: "20.00", ok: true });
    expect(b.lines[1]).toMatchObject({ description: "Setup", quantity: "1", unitPrice: "50.00", total: "50.00", derived: ["quantity"] });
    expect(b.lines[2].ok).toBe(false);
    expect(boundLinesToText(b)[0]).toBe("Hosting plan | 2 | 10.00 | 20.00");
  });
  it("returns null without a heading row and reads figures in both locales", () => {
    expect(bindColumns(words.slice(5).concat(words.slice(5), words.slice(5)))).toBeNull();
    expect(figure("€ 1.234,56")).toBe("1234.56");
    expect(figure("1,234.56")).toBe("1234.56");
    expect(figure("abc")).toBeNull();
  });
});

describe("multi-invoice boundaries", () => {
  const two = "Vendor: Acme\nInvoice No: A-17\nHosting 100.00\nTotal 100.00\n\nVendor: Beta\nInvoice No: B-22\nSupport 50.00\nTotal 50.00";
  it("splits where a different invoice number heads a new block, keeping the vendor line", () => {
    const parts = splitByInvoiceNumber(two.replace(/Vendor:/g, "From:"));
    expect(parts).toHaveLength(2);
    expect(parts[1].startsWith("From: Beta")).toBe(true);
    expect(splitBills(two)).toHaveLength(2);
  });
  it("does not split on a reference, a repeated number or a block without an amount", () => {
    expect(splitByInvoiceNumber("Invoice No: A-17\nHosting 100.00\nCredit for invoice B-22 as agreed\nTotal 100.00")).toHaveLength(1);
    expect(splitByInvoiceNumber("Invoice No: A-17\nHosting 100.00\nInvoice No: A-17\nTotal 100.00")).toHaveLength(1);
    expect(splitByInvoiceNumber("Invoice No: A-17\nHosting 100.00\nInvoice No: B-22\nthank you")).toHaveLength(1);
  });
  it("splits two bills printed on one PDF page", () => {
    const seg = segmentPdf([two]);
    expect(seg.combined).toBe(true);
    expect(seg.segments.map((s) => s.group.number)).toEqual(["A-17", "B-22"]);
  });
});

describe("source precedence, weight and corroboration", () => {
  it("a contract outranks an estimate on price; the EOB governs the patient share", () => {
    expect(governing("price", ["prior", "estimate", "contract"])).toBe("contract");
    expect(governing("patient_share", ["estimate", "eob", "contract"])).toBe("eob");
    expect(governing("price", [])).toBeNull();
    const r = resolveFigure("price", [{ source: "prior", value: "9.00" }, { source: "contract", value: "8.00" }, { source: "estimate", value: "8.00" }])!;
    expect(r.governing.source).toBe("contract");
    expect(r.overruled.map((o) => o.claim.source)).toEqual(["prior"]);
    expect(orderByAuthority({ id: "x:rate-1", ruleId: "contract_rate" }, ["prior", "contract", "estimate"])).toEqual(["contract", "estimate", "prior"]);
  });
  it("weights recent, material findings higher and never down-weights a payee change", () => {
    expect(recencyPermille("2026-12-01", "2026-12-18")).toBe(1000);
    expect(recencyPermille("2024-01-01", "2026-12-18")).toBe(200);
    const inv = { date: "2024-01-01", total: "1000.00" };
    expect(findingWeight(F("rate-x", { amountAtRisk: "0.50" }), inv, "2026-12-18").permille).toBe(60); // 200‰ recency × 300‰ materiality
    expect(findingWeight(F("iban-swap", { ruleId: "unexpected_fee", amountAtRisk: "1.00" }), inv, "2026-12-18").permille).toBe(1000);
  });
  it("folds checks on one line into a card and counts only independent evidence", () => {
    const inv = bill([line("l1", "1", "100.00", "100.00")]);
    const a = F("forensic-zscore-l1", { amountAtRisk: "40.00", confidence: "medium" }), b = F("holt-l1", { amountAtRisk: "35.00" }), c = F("rate-r1-l1", { ruleId: "contract_rate", amountAtRisk: "30.00" });
    const cards = corroborate(inv, [a, b, c]);
    expect(cards).toHaveLength(1);
    expect(cards[0]).toMatchObject({ id: a.id, amountAtRisk: "40.00", independent: 2, confidence: "high" });
    expect(cards[0].alsoIds.sort()).toEqual([b.id, c.id].sort());
    const same = corroborate(inv, [a, b]);
    expect(same[0]).toMatchObject({ independent: 1, confidence: "medium" });
  });
});

describe("keyboard undo history", () => {
  it("puts back only what the batch changed, and leaves findings decided since", () => {
    let h = recordBatch(emptyHistory, "2 approved", ["a", "b"], { a: "held" }, "confirmed");
    const now = { a: "confirmed", b: "dismissed" } as const; // b was decided again afterwards
    const u = planUndo(h, now)!;
    expect(u.plan.entries).toEqual([["a", "held"]]);
    expect(u.plan.skipped).toEqual(["b"]);
    h = u.rest;
    expect(planUndo(h, now)).toBeNull();
  });
});

describe("dispute text held to the ledger", () => {
  const facts: LedgerFacts = { currency: "EUR", billed: "100.00", credited: "0.00", paid: "100.00", open: "0.00", overpaid: "0.00", disputed: "20.00", promised: "0.00", creditRefs: [] };
  it("catches claims the records contradict", () => {
    expect(contradictions("This bill is still unpaid.", facts).map((c) => c.claim)).toEqual(["The bill is unpaid."]);
    expect(contradictions("We paid €60.00 on 2026-11-02.", facts)[0].claim).toMatch(/^Paid €60\.00/);
    expect(contradictions("No credit has been issued. A credit note was applied.", { ...facts, credited: "5.00" }).map((c) => c.claim)).toEqual(["No credit has been given."]);
    expect(contradictions("A credit note was issued.", facts)[0].claim).toBe("A credit was applied.");
  });
  it("lets through statements the ledger supports", () => {
    expect(contradictions("We paid €100.00 in full. We dispute €20.00.", facts)).toEqual([]);
  });
  it("blocks on a contradiction or a figure that is nowhere in the record", () => {
    const rec = { corpus: ["100.00", "20.00", "INV-1"] };
    expect(gateDispute("We paid €100.00 and dispute €20.00 on INV-1.", rec, facts).allowed).toBe(true);
    const g = gateDispute("The bill is unpaid. Please refund €777.00.", rec, facts);
    expect(g.allowed).toBe(false);
    expect(g.reasons.length).toBe(2);
  });
});

describe("proof cards and export profiles", () => {
  const base = createSeedState();
  const inv = base.invoices[0];
  const f = F("line-1", { expected: "€10.00", actual: "€12.00", difference: "€2.00", title: "Line differs" });
  it("carries the rule and a digest that changes with any drawn figure", () => {
    const a = proofCardModel(base, inv, f, { showNumber: false }), b = proofCardModel(base, inv, { ...f, actual: "€13.00" }, { showNumber: false });
    expect(a.ruleId).toBe("price_history");
    expect(a.digest).toMatch(/^[0-9a-f]{64}$/);
    expect(a.digest).not.toBe(b.digest);
    expect(proofCardModel(base, inv, f, { showNumber: false }).digest).toBe(a.digest);
  });
  it("a destination only tightens: vendor copies are masked and never medical; choices cannot loosen", () => {
    expect(resolveProfile("vendor", { redact: false, includeMedical: true })).toMatchObject({ redact: true, includeMedical: false });
    expect(resolveProfile("accountant", { includeMedical: true }).includeMedical).toBe(false);
    expect(resolveProfile("advisor", { includeMedical: true }).includeMedical).toBe(true);
    expect(resolveProfile(undefined, {})).toMatchObject({ redact: false, includeMedical: false });
    const head = ["vendor", "your_reason", "invoice_total"];
    expect(projectColumns(head, ["a", "private", "9"], resolveProfile("vendor").columns)).toEqual(["a", "9"]);
    expect(projectColumns(head, ["a", "private", "9"], "all")).toEqual(["a", "private", "9"]);
  });
});

describe("row to preview boxes", () => {
  const box = (y: number) => ({ page: 1, x: 0.1, y, w: 0.5, h: 0.02 });
  it("finds header figures word for word and takes the last total row", () => {
    const rows = [{ text: "Acme BV", box: box(0.1) }, { text: "Invoice INV-77", box: box(0.15) }, { text: "Invoice date 2026-11-01", box: box(0.2) }, { text: "Due date 15/11/2026", box: box(0.25) }, { text: "Total before tax 100.00", box: box(0.6) }, { text: "Total due 121.00", box: box(0.7) }];
    const m = matchFields(rows, { number: "INV-77", date: "2026-11-01", dueDate: "2026-11-15", total: "121.00", vendorName: "Acme BV" });
    expect(m.number).toEqual(box(0.15)); expect(m.date).toEqual(box(0.2)); expect(m.dueDate).toEqual(box(0.25)); expect(m.total).toEqual(box(0.7)); expect(m.vendor).toEqual(box(0.1));
    expect(matchFields(rows, { number: "ZZZ-1", date: "2026-01-01", dueDate: "2026-01-02", total: "999.00", vendorName: "Nobody" })).toEqual({});
  });
});
