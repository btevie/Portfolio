import { describe, expect, it } from "vitest";
import { auditInvoice, configFromSettings } from "../audit/engine";
import type { AuditContext } from "../audit/types";
import { createSeedState } from "../data/seed";
import { UBL } from "../audit/domains/fixtures";
import type { Invoice, InvoiceLineItem, Vendor } from "../types";
import { activePacks } from "./detect";
import { allowedRates } from "./hospitality";
import { countedDays, movementOf, tierCost } from "./logistics";
import { ibanValid, parseSwissQr, qrrValid, readIso20022, scorValid } from "./payload";
import { plainNumber, usageFindings } from "./usage";
import { extractInvoice } from "../extraction";
import { buildInvoice } from "../extraction/build";
import { parseStoredState } from "../data/validate-state";
import { cleanNicheTerms, cleanPayloads } from "./validate";
import type { NicheTerms, StructuredPayload } from "./types";

const line = (id: string, description: string, quantity: string, unitPrice: string, total?: string, extra: Partial<InvoiceLineItem> = {}): InvoiceLineItem =>
  ({ id, description, quantity, unitPrice, total: total ?? (Number(quantity) * Number(unitPrice)).toFixed(2), kind: "item", ...extra });
const bill = (lines: InvoiceLineItem[], o: Partial<Invoice> = {}): Invoice => {
  const net = lines.reduce((a, l) => a + Number(l.total), 0);
  return { id: "b2", vendorId: "v1", vendorName: "Acme", number: "AC-1002", date: "2026-11-10", dueDate: "2026-12-10", currency: "EUR", lineItems: lines, subtotal: net.toFixed(2), discounts: "0.00", fees: "0.00", taxAmount: "0.00", total: net.toFixed(2), paymentStatus: "unpaid", source: "upload", createdAt: 10, ...o };
};
const vendor = (niche?: NicheTerms, extra: Partial<Vendor["contract"]> = {}): Vendor => ({ id: "v1", name: "Acme", category: "Software", billing: "fixed", monitoring: { enabled: true, notify: false }, contract: { ...extra, ...(niche ? { niche } : {}) } });
const ctx = (o: Partial<AuditContext> = {}): AuditContext => ({ today: "2026-11-20", invoices: [], contractRates: [], vendor: vendor(), config: configFromSettings(createSeedState().settings), ...o });
const niche = (inv: Invoice, c = ctx()) => auditInvoice(inv, c).findings.filter((f) => f.id.includes(":dom-niche-"));
const codes = (inv: Invoice, c = ctx()) => niche(inv, c).map((f) => f.id.split(":dom-niche-")[1]);
const one = (inv: Invoice, code: string, c = ctx()) => niche(inv, c).find((f) => f.id.includes(`dom-niche-${code}`));

// Known-valid sample data: a regular IBAN, a QR-IBAN (IID 31999), a QR reference and an ISO 11649 reference.
const IBAN = "CH9300762011623852957", QR_IBAN = "CH4431999123000889012", QRR = "210000000003139471430009017";
const qr = (o: { iban?: string; amount?: string; ccy?: string; refType?: string; ref?: string; msg?: string } = {}) =>
  ["SPC", "0200", "1", o.iban ?? IBAN, "S", "Muster AG", "Bahnhofstr.", "1", "8000", "Zürich", "CH", "", "", "", "", "", "", "", o.amount ?? "", o.ccy ?? "CHF", "S", "Hans", "", "", "8000", "Zürich", "CH", o.refType ?? "NON", o.ref ?? "", o.msg ?? "", "EPD"].join("\n");
const withPayload = (p: StructuredPayload, o: Partial<Invoice> = {}) => bill([line("l1", "Beratung", "1", "100.00")], { currency: "CHF", total: "100.00", subtotal: "100.00", number: "AC-1002", payDetails: { iban: IBAN }, payloads: [p], ...o });

describe("niche pack detection", () => {
  it("stays out of the way of an ordinary bill", () => {
    const inv = bill([line("l1", "Consulting hours", "10", "95.00")]);
    expect([...activePacks(inv)]).toEqual([]);
    expect(niche(inv)).toEqual([]);
  });
  it("detects packs from the bill and honours opt-in and opt-out", () => {
    expect([...activePacks(bill([line("l1", "Demurrage MSCU1234567", "1", "10")]))]).toEqual(["logistics"]);
    expect([...activePacks(bill([line("l1", "Dinner menu", "2", "30")]))]).toEqual(["hospitality"]);
    expect([...activePacks(bill([line("l1", "Pro seats", "5", "10")]))]).toEqual(["usage"]);
    expect([...activePacks(bill([line("l1", "Fee", "1", "10")]), vendor({ packs: ["usage", "payload"] }))].sort()).toEqual(["payload", "usage"]);
    expect([...activePacks(bill([line("l1", "Dinner menu", "2", "30")]), vendor({ off: ["hospitality"] }))]).toEqual([]);
  });
});

describe("payload pack: Swiss QR-bill", () => {
  it("checks the reference algorithms and reads the layout", () => {
    expect(ibanValid(IBAN)).toBe(true); expect(ibanValid("CH9300762011623852958")).toBe(false);
    expect(qrrValid(QRR)).toBe(true); expect(qrrValid("210000000003139471430009018")).toBe(false);
    expect(scorValid("RF18 5390 0754 7034")).toBe(true); expect(scorValid("RF19539007547034")).toBe(false);
    expect(parseSwissQr(qr({ amount: "100.00", refType: "QRR", ref: QRR }))).toMatchObject({ iban: IBAN, amount: "100.00", currency: "CHF", refType: "QRR" });
    expect(parseSwissQr("not a qr")).toBeNull();
    expect(parseSwissQr(qr({ amount: "1e3" }))).toBeNull();
  });
  it("is silent when the payload agrees with the bill", () => {
    expect(niche(withPayload({ kind: "swiss-qr", text: qr({ amount: "100.00" }) }))).toEqual([]);
  });
  it("flags a payload amount that differs, in minor units", () => {
    const f = one(withPayload({ kind: "swiss-qr", text: qr({ amount: "106.50" }) }), "payload-swiss-qr-bill-amount")!;
    expect(f).toMatchObject({ classification: "LIKELY_ERROR", amountAtRisk: "6.50", ruleId: "arithmetic" });
  });
  it("flags a different account, a bad checksum, a wrong currency and a QR-IBAN without QRR", () => {
    expect(one(withPayload({ kind: "swiss-qr", text: qr({ iban: "CH5604835012345678009" }) }), "payload-swiss-qr-bill-iban")).toMatchObject({ severity: "high", amountAtRisk: "100.00" });
    expect(codes(withPayload({ kind: "swiss-qr", text: qr({ iban: "CH9300762011623852958" }) }))).toContain("payload-swiss-qr-bill-iban-checksum");
    expect(codes(withPayload({ kind: "swiss-qr", text: qr({ ccy: "EUR", amount: "100.00" }) }))).toContain("payload-swiss-qr-bill-currency");
    expect(codes(withPayload({ kind: "swiss-qr", text: qr({ iban: QR_IBAN, refType: "NON" }) }, { payDetails: { iban: QR_IBAN } }))).toContain("payload-swiss-qr-reftype");
    expect(codes(withPayload({ kind: "swiss-qr", text: qr({ iban: QR_IBAN, refType: "QRR", ref: QRR }) }, { payDetails: { iban: QR_IBAN } }))).toEqual([]);
    expect(codes(withPayload({ kind: "swiss-qr", text: qr({ iban: QR_IBAN, refType: "QRR", ref: "210000000003139471430009018" }) }, { payDetails: { iban: QR_IBAN } }))).toContain("payload-swiss-qr-checksum");
    expect(codes(withPayload({ kind: "swiss-qr", text: qr({ refType: "SCOR", ref: "RF19539007547034" }) }))).toContain("payload-swiss-qr-scor");
  });
  it("flags a reference that names another invoice and survives unreadable payloads", () => {
    expect(codes(withPayload({ kind: "swiss-qr", text: qr({ msg: "Rechnung Nr. AC-9999" }) }))).toContain("payload-swiss-qr-bill-reference");
    expect(codes(withPayload({ kind: "swiss-qr", text: qr({ msg: "Rechnung Nr. AC-1002" }) }))).toEqual([]);
    expect(one(withPayload({ kind: "swiss-qr", text: "garbage" }), "payload-swiss-qr-unreadable")).toMatchObject({ amountAtRisk: "0.00" });
    expect(one(withPayload({ kind: "iso20022", text: "<broken" }), "payload-iso20022-unreadable")).toBeDefined();
  });
});

describe("payload pack: ISO 20022", () => {
  const pain = (o: { amt?: string; ccy?: string; iban?: string; ref?: string } = {}) => `<?xml version="1.0"?><Document xmlns="urn:iso:std:iso:20022:tech:xsd:pain.001.001.09"><CstmrCdtTrfInitn><PmtInf><CdtTrfTxInf><PmtId><EndToEndId>E2E-1</EndToEndId></PmtId><Amt><InstdAmt Ccy="${o.ccy ?? "CHF"}">${o.amt ?? "100.00"}</InstdAmt></Amt><CdtrAcct><Id><IBAN>${o.iban ?? IBAN}</IBAN></Id></CdtrAcct><RmtInf><Ustrd>${o.ref ?? "Rechnung AC-1002"}</Ustrd></RmtInf></CdtTrfTxInf></PmtInf></CstmrCdtTrfInitn></Document>`;
  const camt = (amt: string) => `<Document xmlns="urn:iso:std:iso:20022:tech:xsd:camt.054.001.08"><BkToCstmrDbtCdtNtfctn><Ntfctn><Ntry><Amt Ccy="CHF">${amt}</Amt><CdtDbtInd>DBIT</CdtDbtInd><NtryDtls><TxDtls><RltdPties><CdtrAcct><Id><IBAN>${IBAN}</IBAN></Id></CdtrAcct></RltdPties><RmtInf><Strd><CdtrRefInf><Ref>AC-1002</Ref></CdtrRefInf></Strd></RmtInf></TxDtls></NtryDtls></Ntry></Ntfctn></BkToCstmrDbtCdtNtfctn></Document>`;
  it("reads pain.001 and camt.054 into plain rows", () => {
    expect(readIso20022(pain())).toEqual([expect.objectContaining({ amount: "100.00", currency: "CHF", iban: IBAN })]);
    expect(readIso20022(camt("100.00"))[0]).toMatchObject({ amount: "100.00", reference: "AC-1002", iban: IBAN });
    expect(() => readIso20022("<Document><Other/></Document>")).toThrow();
    expect(() => readIso20022('<!DOCTYPE x [<!ENTITY a "b">]><Document/>')).toThrow();
  });
  it("compares the instruction with the bill", () => {
    expect(niche(withPayload({ kind: "iso20022", text: pain() }))).toEqual([]);
    expect(one(withPayload({ kind: "iso20022", text: pain({ amt: "110.25" }) }), "payload-iso-20022-payment-amount")).toMatchObject({ amountAtRisk: "10.25" });
    expect(codes(withPayload({ kind: "iso20022", text: pain({ iban: "CH5604835012345678009" }) }))).toContain("payload-iso-20022-payment-iban");
    expect(codes(withPayload({ kind: "iso20022", text: camt("90.00") }))).toContain("payload-iso-20022-payment-amount");
  });
});

describe("payload pack: e-invoice", () => {
  const eb = (o: Partial<Invoice> = {}) => bill([line("l1", "Strom Arbeitspreis", "400", "0.25", "100.00")], { number: "RE-2026-001", dueDate: "2026-12-03", taxAmount: "19.00", total: "119.00", subtotal: "100.00", payloads: [{ kind: "einvoice", text: UBL() }], ...o });
  it("is silent when the structured invoice and the bill agree", () => expect(niche(eb())).toEqual([]));
  it("flags a different total, VAT, number, due date and line", () => {
    const f = niche(eb({ total: "125.00", taxAmount: "25.00", number: "RE-77", dueDate: "2026-12-30", lineItems: [line("l1", "Strom Arbeitspreis", "400", "0.25", "106.00")] }));
    const c = f.map((x) => x.id.split(":dom-niche-")[1]);
    expect(c).toEqual(expect.arrayContaining(["payload-e-invoice-amount", "payload-einv-tax", "payload-einv-number", "payload-einv-due", "payload-einv-line-line-l1"]));
    expect(f.find((x) => x.id.includes("e-invoice-amount"))!.amountAtRisk).toBe("6.00");
    expect(f.find((x) => x.id.includes("einv-tax"))!.ruleId).toBe("tax");
  });
});

describe("usage pack", () => {
  const past = bill([line("p1", "Team plan – seats", "10", "12.00")], { id: "p", number: "AC-1001", date: "2026-10-10" });
  const cur = (qty: string) => bill([line("l1", "Team plan – seats", qty, "12.00")], { date: "2026-11-10" });
  it("flags a seat jump with no record behind it, priced in minor units", () => {
    const f = one(cur("25"), "usage-seat-jump", ctx({ invoices: [past] }))!;
    expect(f).toMatchObject({ ruleId: "price_history", amountAtRisk: "180.00" });
    expect(codes(cur("11"), ctx({ invoices: [past] }))).toEqual([]);
    expect(codes(cur("13"), ctx({ invoices: [past] }))).toEqual([]); // +3 seats but under 50%
    expect(codes(cur("25"))).toEqual([]); // no earlier bill, nothing to compare
  });
  it("trusts a usage record and charges only the excess over it", () => {
    const v = vendor(undefined, { usage: [{ month: "2026-11", match: "team plan", quantity: "20" }] });
    // Called directly: in a full audit the three-way usage check already holds this line's money, so the engine counts it once.
    expect(usageFindings(cur("25"), ctx({ invoices: [past], vendor: v }))).toEqual([expect.objectContaining({ amountAtRisk: "60.00", classification: "LIKELY_ERROR" })]);
    expect(niche(cur("25"), ctx({ invoices: [past], vendor: v })).length).toBe(1);
    expect(codes(cur("20"), ctx({ invoices: [past], vendor: v }))).toEqual([]);
  });
  it("flags a retroactive tier charge unless the agreement allows it", () => {
    const inv = bill([line("l1", "Retroactive tier adjustment Q3", "1", "300.00")]);
    expect(one(inv, "usage-retro-tier")).toMatchObject({ amountAtRisk: "300.00", ruleId: "unexpected_fee" });
    expect(niche(inv, ctx({ vendor: vendor({ usage: { retroactiveAllowed: true } }) }))).toEqual([]);
  });
  it("flags overage billed while a prepaid balance or units remain", () => {
    const inv = bill([line("l1", "Overage hours", "20", "10.00")]);
    const f = (n: NicheTerms) => one(inv, "usage-overage-prepaid", ctx({ vendor: vendor(n) }));
    expect(f({ usage: { prepaidBalance: "150.00" } })).toMatchObject({ amountAtRisk: "150.00", classification: "LIKELY_ERROR" });
    expect(f({ usage: { prepaidBalance: "900.00" } })?.amountAtRisk).toBe("200.00");
    expect(f({ usage: { prepaidUnits: "12" } })?.amountAtRisk).toBe("120.00");
    expect(f({ usage: { prepaidBalance: "0" } })).toBeUndefined();
    const read = bill([line("l1", "Overage hours (12 credits remaining in prepaid bucket)", "20", "10.00")]);
    expect(one(read, "usage-overage-prepaid")).toMatchObject({ amountAtRisk: "120.00", confidence: "medium" });
    expect(plainNumber("1.234,50")).toBe("1234.50"); expect(plainNumber("1,234.50")).toBe("1234.50"); expect(plainNumber("12,5")).toBe("12.5"); expect(plainNumber("1e5")).toBeNull();
  });
});

describe("logistics pack: demurrage and detention", () => {
  const dem = (qty: string, total: string, unit = "100.00") => bill([line("l1", "Demurrage MSCU1234567 discharge 2026-10-01 empty return 2026-10-14", qty, unit, total)]);
  const terms = (t: NonNullable<NicheTerms["logistics"]>) => ctx({ vendor: vendor({ logistics: t }) });
  it("counts days and tiers exactly", () => {
    const m = movementOf(dem("1", "1").lineItems[0], [])!;
    expect(countedDays(m, { countStart: false, skip: new Set(), weekends: false })).toBe(13);
    expect(countedDays(m, { countStart: true, skip: new Set(), weekends: false })).toBe(14);
    expect(countedDays(m, { countStart: true, skip: new Set(["2026-10-05"]), weekends: true })).toBe(9); // 14 days, minus 4 weekend days and Monday the 5th
    expect(tierCost(8, [{ fromDay: 1, toDay: 4, rate: "100.00" }, { fromDay: 5, rate: "200.00" }], "EUR")).toBe(BigInt(120000));
    expect(tierCost(0, [{ fromDay: 1, rate: "100.00" }], "EUR")).toBe(BigInt(0));
  });
  it("recalculates from free time and flags the excess", () => {
    expect(one(dem("9", "900.00"), "logistics-demurrage", terms({ freeDays: 5 }))).toMatchObject({ amountAtRisk: "100.00", classification: "LIKELY_ERROR", ruleId: "contract_rate" });
    expect(codes(dem("8", "800.00"), terms({ freeDays: 5 }))).toEqual([]);
    expect(codes(dem("9", "900.00"), terms({ freeDays: 5, countStartDay: true }))).toEqual([]);
  });
  it("applies tiers, and reads free time from the bill when the terms are silent", () => {
    const tiers = [{ fromDay: 1, toDay: 4, rate: "100.00" }, { fromDay: 5, rate: "200.00" }];
    expect(one(dem("8", "1500.00", "187.50"), "logistics-demurrage", terms({ freeDays: 5, tiers }))).toMatchObject({ amountAtRisk: "300.00" });
    expect(codes(dem("8", "1200.00", "150.00"), terms({ freeDays: 5, tiers }))).toEqual([]);
    const text = bill([line("l1", "Demurrage MSCU1234567 discharge 2026-10-01 empty return 2026-10-14 (5 free days)", "9", "100.00", "900.00")]);
    expect(one(text, "logistics-demurrage")).toMatchObject({ amountAtRisk: "100.00", confidence: "medium" });
  });
  it("flags more days than the equipment was out when no free time is known, and uses another line's dates", () => {
    expect(one(dem("20", "2000.00"), "logistics-demurrage-days")).toMatchObject({ amountAtRisk: "600.00" });
    const split = bill([line("l1", "Container MSCU1234567 gate-out 2026-10-01 gate-in 2026-10-04", "1", "0.00", "0.00"), line("l2", "Detention MSCU1234567", "10", "50.00")]);
    expect(one(split, "logistics-demurrage-days")).toMatchObject({ amountAtRisk: "300.00" });
  });
});

describe("logistics pack: charter and ACMI", () => {
  const terms = (c: NonNullable<NonNullable<NicheTerms["logistics"]>["charter"]>) => ctx({ vendor: vendor({ logistics: { charter: c } }) });
  it("flags a block-hour rate above the contract", () => {
    const inv = bill([line("l1", "ACMI block hours", "100", "4500.00")]);
    expect(one(inv, "logistics-block-rate", terms({ blockHourRate: "4200.00" }))).toMatchObject({ amountAtRisk: "30000.00", classification: "LIKELY_ERROR" });
    expect(codes(inv, terms({ blockHourRate: "4500.00" }))).toEqual([]);
  });
  it("flags costs the rate already covers and costs that are not pass-through", () => {
    const inv = bill([line("l1", "ACMI block hours", "10", "4200.00"), line("l2", "Fuel uplift", "1", "900.00"), line("l3", "Crew hotel", "1", "300.00")]);
    const c = ctx({ vendor: vendor({ logistics: { charter: { blockHourRate: "4200.00", included: ["fuel"], passThrough: ["landing"] } } }) });
    expect(one(inv, "logistics-included-cost", c)).toMatchObject({ amountAtRisk: "900.00" });
    expect(one(inv, "logistics-unlisted-passthrough", c)).toMatchObject({ amountAtRisk: "300.00" });
  });
  it("caps the mark-up on pass-through costs", () => {
    const inv = bill([line("l1", "Charter block hours", "10", "1000.00"), line("l2", "Landing fees", "1", "1000.00"), line("l3", "Navigation charges", "1", "500.00"), line("l4", "Administration fee", "1", "200.00")]);
    expect(one(inv, "logistics-markup", terms({ passThrough: ["landing", "navigation"], markupCapPct: "5" }))).toMatchObject({ amountAtRisk: "125.00" });
    expect(codes(inv, terms({ passThrough: ["landing", "navigation"], markupCapPct: "15" }))).toEqual([]);
  });
});

describe("hospitality pack", () => {
  const de = ctx({ vendor: { ...vendor(), contract: { niche: { hospitality: { country: "DE" } } } } });
  it("flags a service charge billed twice, but not two outlets with different charges", () => {
    const inv = bill([line("l1", "Dinner menu", "2", "100.00"), line("l2", "Service charge 12.5%", "1", "25.00"), line("l3", "Service charge 12.5% (restaurant)", "1", "25.00")]);
    expect(codes(inv)).toEqual(["hospitality-service-twice-line-l3"]);
    expect(one(inv, "hospitality-service-twice")).toMatchObject({ amountAtRisk: "25.00", ruleId: "duplicate_line" });
    expect(codes(bill([line("l1", "Dinner menu", "2", "100.00"), line("l2", "Service charge 10%", "1", "20.00"), line("l3", "Spa service charge 15%", "1", "9.00")]))).toEqual([]);
  });
  it("flags a tip on top of a service charge, a tip twice, and a charge where service is included", () => {
    expect(one(bill([line("l1", "Dinner menu", "2", "100.00"), line("l2", "Service charge 10%", "1", "20.00"), line("l3", "Gratuity", "1", "15.00")]), "hospitality-tip-on-service")).toMatchObject({ amountAtRisk: "15.00" });
    expect(codes(bill([line("l1", "Dinner menu", "1", "100.00"), line("l2", "Gratuity", "1", "10.00"), line("l3", "Tip", "1", "10.00")]))).toEqual(["hospitality-tip-twice-line-l3"]);
    const inc = bill([line("l1", "Dinner menu (service included)", "2", "100.00"), line("l2", "Service charge 10%", "1", "20.00")]);
    expect(one(inc, "hospitality-service-included")).toMatchObject({ amountAtRisk: "20.00", classification: "LIKELY_ERROR" });
  });
  it("recalculates a service percentage on the bill's own base", () => {
    expect(one(bill([line("l1", "Dinner menu", "1", "100.00"), line("l2", "Service charge 15%", "1", "20.00")]), "hospitality-service-pct")).toMatchObject({ amountAtRisk: "5.00" });
    expect(codes(bill([line("l1", "Dinner menu", "1", "100.00"), line("l2", "Service charge 15%", "1", "15.00")]))).toEqual([]);
    expect(codes(bill([line("l1", "Dinner menu", "1", "100.00"), line("l2", "Service charge 15%", "1", "17.25")], { taxAmount: "15.00" }))).toEqual([]); // 15% of the tax-inclusive base
  });
  it("flags VAT on a voluntary tip and on a tourist tax", () => {
    const tip = bill([line("l1", "Dinner menu", "1", "100.00"), line("l2", "Gratuity", "1", "10.00", undefined, { taxRate: "19" })], { taxAmount: "1.90", total: "111.90" });
    expect(one(tip, "hospitality-vat-on-tip")).toMatchObject({ amountAtRisk: "1.90", ruleId: "tax" });
    const city = bill([line("l1", "Room night", "2", "100.00", undefined, { taxRate: "7" }), line("l2", "City tax", "2", "5.00", undefined, { taxRate: "7" })]);
    expect(one(city, "hospitality-vat-on-tax")).toMatchObject({ amountAtRisk: "0.70" });
  });
  it("checks the VAT rate against the country and the date", () => {
    expect(allowedRates("DE", "food", "2026-11-10")).toEqual(["7"]);
    expect(allowedRates("DE", "food", "2025-06-10")).toEqual(["19"]);
    expect(allowedRates("DE", "food", "2023-06-10")).toEqual(["7"]);
    expect(allowedRates("GB", "food", "2021-03-01")).toEqual(["5"]);
    expect(allowedRates("XX", "food", "2026-01-01")).toBeNull();
    const dinner = (date: string, rate: string) => bill([line("l1", "Dinner menu", "2", "50.00", undefined, { taxRate: rate })], { date, taxAmount: "0.00" });
    expect(one(dinner("2026-11-10", "19"), "hospitality-vat-rate", de)).toMatchObject({ amountAtRisk: "12.00", ruleId: "tax", confidence: "low" });
    expect(codes(dinner("2026-11-10", "7"), de)).toEqual([]);
    expect(codes(dinner("2025-06-10", "19"), de)).toEqual([]);
    expect(one(dinner("2025-06-10", "7"), "hospitality-vat-rate", de)).toMatchObject({ amountAtRisk: "0.00" }); // too low: a question, no overcharge
    expect(codes(bill([line("l1", "Dinner menu", "2", "50.00", undefined, { taxRate: "19" }), line("l2", "Wine", "2", "20.00", undefined, { taxRate: "19" })]), de)).toEqual(["hospitality-vat-rate-line-l1"]);
    expect(codes(dinner("2026-11-10", "19"))).toEqual([]); // no country known: nothing to compare with
    expect(codes(dinner("2026-11-10", "19"), ctx({ vendor: vendor({ hospitality: { country: "DE", vatRates: [{ kind: "food", rates: ["19"] }] } }) }))).toEqual([]);
    const taxId = bill([line("l1", "Dinner menu", "2", "50.00", undefined, { taxRate: "19" })], { payDetails: { taxId: "DE123456789" } });
    expect(codes(taxId)).toContain("hospitality-vat-rate-line-l1");
  });
});

describe("engine behaviour", () => {
  it("respects disabled rules and counts a line's money once", () => {
    const inv = bill([line("l1", "Dinner menu", "1", "100.00"), line("l2", "Service charge 12.5%", "1", "12.50"), line("l3", "Service charge 12.5%", "1", "12.50")]);
    expect(niche(inv).length).toBeGreaterThan(0);
    const off = ctx({ config: { ...ctx().config, disabledRules: ["duplicate_line"] } });
    expect(niche(inv, off)).toEqual([]);
    const all = auditInvoice(inv, ctx()).findings.filter((f) => f.ruleId === "duplicate_line" && f.id.includes("l3"));
    expect(all.filter((f) => f.amountAtRisk !== "0.00").length).toBe(1);
  });
});

describe("stored terms and payloads", () => {
  it("keeps valid terms and drops malformed parts", () => {
    expect(cleanNicheTerms({ packs: ["usage", "bogus"], usage: { prepaidBalance: "10.00", jumpPct: -1 }, logistics: { freeDays: 5, tiers: [{ fromDay: 0, rate: "1" }], charter: { blockHourRate: "x", passThrough: ["fuel"] } }, hospitality: { country: "de", vatRates: [{ kind: "food", rates: ["7"] }, { kind: "pizza", rates: ["7"] }] } }))
      .toEqual({ packs: ["usage"], usage: { prepaidBalance: "10.00" }, logistics: { freeDays: 5, charter: { passThrough: ["fuel"] } }, hospitality: { country: "DE", vatRates: [{ kind: "food", rates: ["7"] }] } });
    expect(cleanNicheTerms("nope")).toBeUndefined();
    expect(cleanNicheTerms({ usage: {} })).toBeUndefined();
  });
  it("keeps a few bounded payloads of a known kind", () => {
    expect(cleanPayloads([{ kind: "swiss-qr", text: "SPC" }, { kind: "x", text: "a" }, { kind: "einvoice", text: "" }])).toEqual([{ kind: "swiss-qr", text: "SPC" }]);
    expect(cleanPayloads(Array.from({ length: 9 }, () => ({ kind: "einvoice", text: "<a/>" })))?.length).toBe(3);
    expect(cleanPayloads([{ kind: "einvoice", text: "x".repeat(400_001) }])).toBeUndefined();
  });
});

describe("e-invoice payload through ingest and storage", () => {
  it("keeps the XML with the bill, audits it later, and survives a backup round trip", async () => {
    const x = await extractInvoice({ kind: "file", name: "re.xml", type: "text/xml", size: 1, text: UBL() }, { defaultCurrency: "EUR" });
    expect(x.payloads).toEqual([expect.objectContaining({ kind: "einvoice", name: "re.xml" })]);
    const state = createSeedState();
    const { invoice } = buildInvoice(x, state);
    expect(invoice.payloads?.length).toBe(1);
    expect(niche(invoice)).toEqual([]);
    expect(niche({ ...invoice, total: "130.00" }).map((f) => f.ruleId)).toContain("arithmetic");
    const withTerms = { ...state, invoices: [invoice], vendors: [...state.vendors.slice(0, 1), { ...vendor({ usage: { prepaidBalance: "5.00", jumpPct: -3 } as never }), id: invoice.vendorId, name: invoice.vendorName }] };
    const back = parseStoredState(JSON.stringify(withTerms))!.state;
    expect(back.invoices[0].payloads?.length).toBe(1);
    expect(back.vendors.find((v) => v.id === invoice.vendorId)?.contract?.niche).toEqual({ usage: { prepaidBalance: "5.00" } });
    const bad = JSON.parse(JSON.stringify(withTerms)); bad.invoices[0].payloads = [{ kind: "einvoice", text: 5 }];
    expect(parseStoredState(JSON.stringify(bad))!.state.invoices[0].payloads).toBeUndefined();
  });
});
