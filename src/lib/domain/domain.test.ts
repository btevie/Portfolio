import { describe, expect, it } from "vitest";
import { auditInvoice, configFromSettings, dedupedAmountAtRisk } from "../audit/engine";
import type { AuditContext } from "../audit/types";
import { createSeedState } from "../data/seed";
import { auditAll, invoiceExposure } from "../data/selectors";
import { findingBasis } from "../evidence";
import { forensicBadge } from "../forensic-badge";
import { carryEdits } from "../bill-ops";
import { parseStoredState } from "../data/validate-state";
import { buildRailLetter, reasonCode } from "../escalation-rails";
import { evaluateSettlement } from "../sim/settlement";
import { recordEdits, simulate } from "../sim/what-if";
import type { Invoice, InvoiceLineItem, Vendor } from "../types";
import { balanceBilling } from "./medical-rules";
import { looksLikeDisguisedSurcharge, tierReadings } from "./tariff-rules";
import { parseUsageLog, threeWayMatch } from "./three-way";

const line = (id: string, description: string, quantity: string, unitPrice: string, total?: string): InvoiceLineItem => ({ id, description, quantity, unitPrice, total: total ?? (Number(quantity) * Number(unitPrice)).toFixed(2), kind: "item" });
const bill = (lines: InvoiceLineItem[], o: Partial<Invoice> = {}): Invoice => {
  const net = lines.reduce((a, l) => a + Number(l.total), 0);
  return { id: "b1", vendorId: "v1", vendorName: "Acme", number: "AC-1001", date: "2026-11-10", dueDate: "2026-12-10", currency: "EUR", lineItems: lines, subtotal: net.toFixed(2), discounts: "0.00", fees: "0.00", taxAmount: "0.00", total: net.toFixed(2), paymentStatus: "unpaid", source: "upload", createdAt: 10, ...o };
};
const vendor: Vendor = { id: "v1", name: "Acme", category: "Software", billing: "fixed", monitoring: { enabled: true, notify: false } };
const ctx = (o: Partial<AuditContext> = {}): AuditContext => ({ today: "2026-11-20", invoices: [], contractRates: [], vendor, config: configFromSettings(createSeedState().settings), ...o });
const dom = (inv: Invoice, c = ctx()) => auditInvoice(inv, c).findings.filter((f) => f.id.includes(":dom-"));

describe("medical rules", () => {
  it("flags unbundled panel tests and balance billing above the allowed amount", () => {
    const inv = bill([line("l1", "80053 Comprehensive metabolic panel", "1", "60.00"), line("l2", "82947 Glucose", "1", "12.00"), line("l3", "99213 Office visit", "1", "150.00")], { medical: true });
    const medical = { deadlines: [], eobLines: [{ id: "e1", label: "Office visit", code: "99213", patientOwes: "20.00", allowed: "95.50" }] };
    expect(balanceBilling(inv, medical)).toEqual([expect.objectContaining({ lineId: "l3", excessCents: 5450 })]);
    const found = dom(inv, ctx({ medical }));
    expect(found.map((f) => [f.id.split(":dom-")[1], f.amountAtRisk])).toEqual(expect.arrayContaining([["balance-line-l3", "54.50"], ["unbundle-line-l2", "12.00"]]));
    expect(dom({ ...inv, medical: false }, ctx({ medical }))).toEqual([]);
  });
  it("flags a second visit charge worded differently, not an identical line", () => {
    const inv = bill([line("l1", "Facility fee 2026-11-02", "1", "200.00"), line("l2", "Emergency department facility fee 2026-11-02", "1", "200.00")], { medical: true });
    expect(dom(inv).some((f) => f.id.endsWith("dom-visit-line-l2"))).toBe(true);
    expect(dom(bill([line("l1", "Consult", "1", "50.00"), line("l2", "Consult", "1", "50.00")], { medical: true }))).toEqual([]);
  });
});

describe("tariff rules", () => {
  it("catches a part-period overcharge against last month's full price", () => {
    const prior = bill([line("p1", "Fibre plan", "1", "60.00")], { id: "p", number: "AC-1000", date: "2026-10-10", createdAt: 1 });
    const now = bill([line("l1", "Fibre plan pro rata 15/30 days", "1", "45.00")]);
    expect(dom(now, ctx({ invoices: [prior] }))[0]).toMatchObject({ amountAtRisk: "15.00" });
  });
  it("spots flat-bracket pricing and counts the money once", () => {
    const t = { match: "energy", currency: "EUR", tiers: [{ upTo: "100", price: "0.20" }, { price: "0.30" }] };
    expect(tierReadings(t, "150", "2026-11-10").marginal.toFixed(2)).toBe("35.00");
    const inv = bill([line("l1", "Energy kWh", "150", "0.30")]);
    const found = auditInvoice(inv, ctx({ vendor: { ...vendor, contract: { tariffs: [t] } } }));
    expect(found.findings.find((f) => f.id.endsWith("dom-flat-tier-line-l1"))).toMatchObject({ amountAtRisk: "10.00" });
    expect(invoiceExposure(found.findings.filter((f) => !f.informational), inv.total).toFixed(2)).toBe("10.00");
    expect(dedupedAmountAtRisk(found.findings, [inv])).toBe("10.00");
  });
  it("tells a surcharge dressed as a tax from a real tax", () => {
    expect(looksLikeDisguisedSurcharge("Regulatory recovery fee")).toBe(true);
    expect(looksLikeDisguisedSurcharge("Energiebelasting heffing")).toBe(false);
    expect(looksLikeDisguisedSurcharge("Hosting")).toBe(false);
  });
});

describe("false positives found on review", () => {
  it("keeps the money for undelivered units even when the whole bill also rose, and labels its source", () => {
    const state = createSeedState();
    const inv = state.invoices.find((i) => i.id === "inv-northwind-7")!;
    state.vendors.find((v) => v.id === inv.vendorId)!.contract = { usage: [{ month: inv.date.slice(0, 7), match: "Managed hosting", quantity: "0" }] };
    const findings = auditAll(state)[inv.id].findings;
    const phantom = findings.find((f) => f.id.includes("dom-phantom"))!;
    expect(phantom.amountAtRisk).toBe("166.98");
    expect(invoiceExposure(findings, inv.total).toFixed(2)).toBe(inv.total);
    expect(findingBasis(phantom).label).toBe("Your usage log");
    expect(forensicBadge(phantom)?.label).toBe("Your usage log");
  });
  it("does not read tiers line by line when an item is split", () => {
    const t = { match: "energy", currency: "EUR", included: "100", tiers: [{ price: "0.30" }] };
    expect(dom(bill([line("l1", "Energy day", "100", "0.30", "15.00"), line("l2", "Energy night", "100", "0.30", "15.00")]), ctx({ vendor: { ...vendor, contract: { tariffs: [t] } } }))).toEqual([]);
  });
  it("checks split lines against the tariff as one amount", () => {
    const t = { match: "energy", currency: "EUR", included: "100", tiers: [{ price: "0.30" }] };
    const found = dom(bill([line("l1", "Energy day", "100", "0.30", "30.00"), line("l2", "Energy night", "100", "0.30", "30.00")]), ctx({ vendor: { ...vendor, contract: { tariffs: [t] } } }));
    expect(found).toHaveLength(1);
    expect(found[0].title).toContain("across 2 lines");
  });
  it("keeps a split-tariff overcharge when only the first of its lines is explained by an agreed rate", () => {
    const t = { match: "energy", currency: "EUR", included: "100", tiers: [{ price: "0.30" }] };
    const inv = bill([line("l1", "Energy day", "100", "0.31", "31.00"), line("l2", "Energy night", "100", "0.30", "30.00")]);
    const found = auditInvoice(inv, ctx({ vendor: { ...vendor, contract: { tariffs: [t] } }, contractRates: [{ id: "r", vendorId: "v1", match: "energy day", unitPrice: "0.30", unit: "kWh", currency: "EUR" }] })).findings;
    expect(found.find((f) => f.id.includes("dom-tariff-group"))!.amountAtRisk).toBe("31.00");
    expect(dedupedAmountAtRisk(found, [inv])).toBe("31.00"); // the rate finding on the day line is inside it, not added to it
  });
  it("leaves ordinary services and undated consultations alone", () => {
    for (const d of ["Data recovery service fee", "Compliance training course fee", "Disaster recovery kosten", "Infrastructure management fee"]) expect(looksLikeDisguisedSurcharge(d)).toBe(false);
    for (const d of ["Regulatory cost recovery fee", "Compliance surcharge", "Universal service charge"]) expect(looksLikeDisguisedSurcharge(d)).toBe(true);
    expect(dom(bill([line("l1", "Consultation cardiology", "1", "90.00"), line("l2", "Consultation dermatology", "1", "80.00")], { medical: true }))).toEqual([]);
  });
  it("adds no tax on top of tax-inclusive prices", () => {
    expect(dom(bill([line("l1", "Regulatory recovery fee", "1", "12.10")], { taxRate: "21", taxAmount: "2.10" }))[0].amountAtRisk).toBe("12.10");
  });
  it("reports a mistyped first usage row instead of skipping it", () => {
    expect(parseUsageLog("2026/11,Seats,12\n2026-11,Seats,8").error).toMatch(/Row 1/);
  });
});

describe("three-way match", () => {
  const rates = [{ id: "r", vendorId: "v1", match: "Seat", unitPrice: "10.00", unit: "seat", currency: "EUR" }];
  it("reads a log and finds phantom seats and rate escalation", () => {
    const { records } = parseUsageLog("month,item,quantity\n2026-11,Seat,8");
    const inv = bill([line("l1", "Seat licence", "10", "12.00")]);
    expect(threeWayMatch(inv, rates, records)[0]).toMatchObject({ phantomCents: 2400, escalationCents: 2000 });
    expect(threeWayMatch(inv, rates, [{ ...records[0], month: "2026-10" }])[0].phantomCents).toBe(0);
    expect(parseUsageLog("2026-13,Seat,8").error).toBeTruthy();
    expect(parseUsageLog("2026-11,Seat,-1").error).toBeTruthy();
  });
  it("raises phantom seats automatically and survives a reload", () => {
    const state = createSeedState();
    state.vendors.push({ ...vendor, contract: { usage: [{ month: "2026-11", match: "Seat", quantity: "8" }] } });
    state.invoices.push(bill([line("l1", "Seat licence", "10", "12.00")]));
    const back = parseStoredState(JSON.stringify(state))!;
    expect(back.dropped).toBe(0);
    expect(auditAll(back.state).b1.findings.some((f) => f.id.includes("dom-phantom"))).toBe(true);
  });
  it("leaves the demo data's findings alone", () => {
    expect(Object.values(auditAll(createSeedState())).flatMap((a) => a.findings).filter((f) => f.id.includes(":dom-"))).toEqual([]);
  });
});

describe("what-if sandbox", () => {
  const inv = bill([line("l1", "Widget", "3", "10.00"), line("l2", "Gadget", "1", "50.00")], { taxRate: "21", taxAmount: "16.80", total: "96.80" });
  it("reproduces the bill untouched and cascades one edit to the cent", () => {
    expect(simulate(inv, {})).toMatchObject({ deltaCents: 0, changes: [] });
    const r = simulate(inv, { lines: { l1: { quantity: "2" } } });
    expect(r.invoice).toMatchObject({ subtotal: "70.00", taxAmount: "14.70", total: "84.70" });
    expect(r.deltaCents).toBe(-1210);
    expect(r.lines[0].deltaCents).toBe(-1210);
    expect(r.lines[0]).toMatchObject({ perPriceCent: 2.42, perUnitCents: 1210 });
  });
  it("handles caps, discounts, tax rate and bad input", () => {
    expect(simulate(inv, { lines: { l2: { cap: "40" } } }).invoice.total).toBe("84.70");
    expect(simulate(inv, { discounts: "8" }).invoice.total).toBe("87.12");
    expect(simulate(inv, { taxRate: "9" }).invoice).toMatchObject({ taxAmount: "7.20", total: "87.20" });
    expect(simulate(inv, { discounts: "-1" }).error).toBeTruthy();
    expect(simulate(inv, { discounts: "9999" }).error).toBeTruthy();
    expect(simulate(inv, { taxRate: "5000" }).error).toBeTruthy();
    expect(simulate(inv, { lines: { l1: { quantity: "999999999999", unitPrice: "999999" } } }).error).toMatch(/too large/);
  });
  it("carries an applied quantity onto a re-read of the same bill", () => {
    const applied = recordEdits(inv, simulate(inv, { lines: { l1: { quantity: "2" } } }), "2026-11-20");
    expect(carryEdits(applied, { ...inv, id: "b2" })).toMatchObject({ total: "84.70", subtotal: "70.00", lineItems: [{ quantity: "2", total: "20.00" }, {}] });
  });
  it("keeps the first reading when applied, and passes the loader", () => {
    const next = recordEdits(inv, simulate(inv, { lines: { l1: { unitPrice: "9" } } }), "2026-11-20");
    expect(next.edits?.["line:l1:unitPrice"]).toMatchObject({ from: "10.00", to: "9" });
    const state = createSeedState();
    state.invoices.push(next);
    expect(parseStoredState(JSON.stringify(state))!.state.invoices.at(-1)!.edits).toEqual(next.edits);
  });
});

describe("settlement and escalation", () => {
  it("prefers a good offer over a costly fight, and a fight over a token offer", () => {
    expect(evaluateSettlement({ claimCents: 10_000, offerCents: 9_000, hourlyCents: 2_500, taxBps: 0 }).best).toBe("accept");
    const low = evaluateSettlement({ claimCents: 200_000, offerCents: 5_000, hourlyCents: 2_500, taxBps: 2_000 });
    expect(low.best).not.toBe("accept");
    expect(low.routes[0].netCents).toBe(4_000);
    expect(evaluateSettlement({ claimCents: 0, offerCents: 5, hourlyCents: 0, taxBps: 0 }).routes.every((r) => Number.isFinite(r.netCents))).toBe(true);
  });
  const state = createSeedState();
  const inv = state.invoices.find((i) => i.id === "inv-northwind-7")!;
  const findings = auditAll(state)[inv.id].findings;
  const base = { jurisdiction: "NL" as const, invoice: inv, findings, disputedCents: 2178, sender: "Sam", today: "2026-11-20" };
  it("writes a SEPA refund request inside eight weeks only", () => {
    const ok = buildRailLetter({ ...base, rail: "sepa_dd", debitDate: "2026-11-01" });
    expect(ok).toMatchObject({ deadline: "2026-12-27" });
    expect("body" in ok && ok.body).toContain("Dear Sir or Madam,");
    expect("body" in ok && ok.body).toContain("21.78 EUR");
    expect("body" in ok && ok.body).toContain("[E1]");
    expect(buildRailLetter({ ...base, rail: "sepa_dd", debitDate: "2026-08-01" })).toHaveProperty("error");
    expect(buildRailLetter({ ...base, rail: "sepa_dd", jurisdiction: "US", debitDate: "2026-11-01" })).toHaveProperty("error");
  });
  it("picks reason codes and refuses a full card number", () => {
    expect(reasonCode(findings, "visa").code).toBe("12.5");
    expect(reasonCode([{ ...findings[0], ruleId: "duplicate_invoice" }], "visa").code).toBe("12.6.1");
    expect(buildRailLetter({ ...base, rail: "card", cardLast4: "4111111111111111" })).toHaveProperty("error");
    expect(buildRailLetter({ ...base, rail: "adr", findings: [], disputedCents: 0 })).toHaveProperty("error");
    expect(buildRailLetter({ ...base, rail: "medical_itemised", invoice: { ...inv, medical: true }, findings: [], disputedCents: 0 })).toHaveProperty("body");
  });
});
