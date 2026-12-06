import { describe, expect, it } from "vitest";
import { badgeText, disputeClock, regimeById, REGIMES } from "./clocks";
import { auditTelecom, checkOverage } from "./telecom";
import { auditUtility, checkMeter, checkSeasonality, checkStanding, checkTariff, explainChange, tierCost } from "./utilities";
import { auditMedicalEob } from "./medical";
import { eInvoiceToExtracted, parseEInvoice, validateEInvoice } from "./einvoice";
import { parseXml } from "./xml";
import { retroactiveLookback, type LookbackRule } from "./lookback";
import type { Invoice, InvoiceLineItem } from "../../types";
import { CII, UBL } from "./fixtures";

const codes = (f: { code: string }[]) => f.map((x) => x.code).sort();

describe("utilities: meter and tariff math", () => {
  const tiers = [{ upTo: "100", rate: "0.20" }, { upTo: "300", rate: "0.30" }, { rate: "0.45" }];
  it("prices marginal slabs exactly", () => {
    expect(tierCost("0", tiers).toFixed(2)).toBe("0.00");
    expect(tierCost("100", tiers).toFixed(2)).toBe("20.00");
    expect(tierCost("250", tiers).toFixed(2)).toBe("65.00"); // 20 + 150 × 0.30
    expect(tierCost("350", tiers).toFixed(2)).toBe("102.50"); // 20 + 60 + 50 × 0.45
  });
  it("end - start must equal the billed units, and prices the surplus on the slabs", () => {
    expect(checkMeter({ meterStart: "1000", meterEnd: "1250", billedUnits: "250" })).toEqual([]);
    const f = checkMeter({ meterStart: "1000", meterEnd: "1250", billedUnits: "300", tiers });
    expect(f).toHaveLength(1);
    expect(f[0].code).toBe("meter-units");
    expect(f[0].atRiskCents).toBe(1500); // slabs: 300 units cost 80.00, 250 units cost 65.00
  });
  it("flags a backwards meter and under-billing without claiming a refund", () => {
    expect(checkMeter({ meterStart: "900", meterEnd: "850", billedUnits: "10" })[0].code).toBe("meter-backwards");
    const under = checkMeter({ meterStart: "100", meterEnd: "200", billedUnits: "80", flatRate: "0.5" })[0];
    expect(under.atRiskCents).toBe(0);
    expect(under.severity).toBe("low");
  });
  it("recomputes tiered, time-of-use and flat charges", () => {
    expect(checkTariff({ billedUnits: "250", tiers, billedEnergy: "65.00" })).toEqual([]);
    const hi = checkTariff({ billedUnits: "250", tiers, billedEnergy: "75.00" });
    expect(hi[0]).toMatchObject({ code: "tariff-recompute", atRiskCents: 1000 });
    const tou = checkTariff({ billedUnits: "200", touBands: [{ name: "peak", units: "50", rate: "0.40" }, { name: "off-peak", units: "150", rate: "0.15" }], billedEnergy: "50.00" });
    expect(tou[0]).toMatchObject({ code: "tariff-recompute", atRiskCents: 750 }); // expected 42.50
    const bandsOff = checkTariff({ billedUnits: "210", touBands: [{ name: "peak", units: "50", rate: "0.40" }, { name: "off-peak", units: "150", rate: "0.15" }] });
    expect(bandsOff[0].code).toBe("tou-units");
    expect(checkTariff({ billedUnits: "10", flatRate: "0.333", billedEnergy: "3.33" })).toEqual([]);
  });
  it("recomputes the daily standing charge", () => {
    expect(checkStanding({ billedUnits: "0", periodDays: 30, standingRate: "0.45", billedStanding: "13.50" })).toEqual([]);
    expect(checkStanding({ billedUnits: "0", periodDays: 30, standingRate: "0.45", billedStanding: "14.40" })[0]).toMatchObject({ code: "standing-charge", atRiskCents: 90 });
  });
  it("flags an estimated spike only with three earlier readings, valued at the unit price", () => {
    const b = { billedUnits: "480", estimated: true, flatRate: "0.25" };
    expect(auditUtility(b, { priorUnits: [300, 320] })).toEqual([]);
    const f = auditUtility(b, { priorUnits: [300, 320, 310] });
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({ code: "estimate-spike", atRiskCents: 4250 }); // (480-310) × 0.25
    expect(auditUtility({ ...b, estimated: false }, { priorUnits: [300, 320, 310] })).toEqual([]);
  });
  it("separates seasonal usage from a rate change", () => {
    const winter = explainChange({ units: "500", energy: "125.00" }, { units: "300", energy: "75.00" }, { cur: { units: "480", energy: "120.00" }, prev: { units: "290", energy: "72.50" } });
    expect(winter).toMatchObject({ usageDriver: "seasonal", rateChanged: false, verdict: "seasonal", rateCents: 0 });
    expect(checkSeasonality({ units: "500", energy: "125.00" }, { units: "300", energy: "75.00" })).toEqual([]);
    const hike = explainChange({ units: "500", energy: "150.00" }, { units: "300", energy: "75.00" }, { cur: { units: "480", energy: "120.00" }, prev: { units: "290", energy: "72.50" } });
    expect(hike.verdict).toBe("rate");
    expect(hike.volumeCents + hike.rateCents).toBe(7500); // the whole 75.00 change, no cents lost
    expect(hike.volumeCents).toBe(5000);
    expect(checkSeasonality({ units: "500", energy: "150.00" }, { units: "300", energy: "75.00" })[0].atRiskCents).toBe(2500);
  });
});

describe("telecom: ghost lines, equipment, add-ons, overage", () => {
  const L = (id: string, description: string, amount: string) => ({ id, description, amount });
  it("flags a billed number that was disconnected, whatever the formatting", () => {
    const f = auditTelecom([L("a", "Mobile line +1 (555) 010-2233 monthly", "35.00"), L("b", "Mobile line 555-010-9999 monthly", "35.00")], { disconnectedLines: ["5550102233"], activeLines: ["555-010-9999"] });
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({ code: "ghost-line", atRiskCents: 3500 });
    expect(f[0].recurrenceKey).toBeTruthy();
  });
  it("does not mistake billing-period dates for phone numbers", () => {
    expect(auditTelecom([L("a", "Service period 2026-11-01 - 2026-11-30", "20.00")], { activeLines: ["555-010-9999"], disconnectedLines: ["20261101"] })).toEqual([]);
  });
  it("flags a number that is not on the account", () => {
    expect(auditTelecom([L("a", "Line 555-777-0000 monthly", "20.00")], { activeLines: ["555-010-9999"] })[0].code).toBe("unknown-line");
  });
  it("treats modem rental as a cost only when the customer owns the equipment", () => {
    const own = auditTelecom([L("m", "Modem rental fee", "12.00")], { ownsEquipment: true });
    expect(own[0]).toMatchObject({ code: "equipment-rental", severity: "high", atRiskCents: 1200 });
    const unknown = auditTelecom([L("m", "Router lease", "10.00")]);
    expect(unknown[0]).toMatchObject({ code: "equipment-rental", severity: "low", atRiskCents: 0 });
  });
  it("flags legacy add-on codes against the add-ons the customer has", () => {
    const lines = [L("a", "Add-on code VM01 Visual voicemail", "4.99"), L("b", "Add-on code SF22 Spam filter", "2.00"), L("c", "Caller tunes subscription", "3.00")];
    const f = auditTelecom(lines, { activeAddons: ["SF22"] });
    expect(f.map((x) => [x.id, x.atRiskCents])).toEqual([["tel-legacy-a", 499], ["tel-legacy-c", 300]]);
  });
  it("recomputes data and roaming overage with allowance, rate and cap", () => {
    const plan = { includedGb: "10", overageRatePerGb: "8.00", roamingIncludedGb: "1", roamingRatePerGb: "6.00" };
    expect(checkOverage({ plan, usage: { dataGb: "12.5" }, billedOverage: "20.00" })).toEqual([]);
    const hi = checkOverage({ plan, usage: { dataGb: "12.5", roamingGb: "3" }, billedOverage: "28.00", billedRoaming: "18.00" });
    expect(hi.map((x) => [x.code, x.atRiskCents])).toEqual([["data-overage", 800], ["roaming-overage", 600]]);
    expect(checkOverage({ plan: { ...plan, overageCap: "15.00" }, usage: { dataGb: "20" }, billedOverage: "80.00" })[0].atRiskCents).toBe(6500);
    expect(checkOverage({ plan, usage: { dataGb: "12.5" }, billedOverage: "20.48" })[0].detail).toContain("1,024");
    expect(checkOverage({ plan, usage: { dataGb: "5" }, billedOverage: "8.00" })[0].atRiskCents).toBe(800); // nothing is over the allowance
  });
});

describe("medical: EOB, duplicate and unbundled codes", () => {
  const ml = (id: string, code: string, label: string, patientAmount: string, date = "2026-10-02") => ({ id, code, label, patientAmount, date });
  it("compares the billed patient balance with the EOB responsibility", () => {
    const eob = { lines: [], patientResponsibility: "120.00" };
    const f = auditMedicalEob({ lines: [], billedPatientBalance: "185.50", eob });
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({ code: "eob-balance", atRiskCents: 6550 });
    expect(auditMedicalEob({ lines: [], billedPatientBalance: "120.00", eob })).toEqual([]);
    expect(auditMedicalEob({ lines: [], billedPatientBalance: "100.00", eob })).toEqual([]);
  });
  it("flags balance billing line by line against allowed and patient-owes", () => {
    const eob = { lines: [{ code: "99213", date: "2026-10-02", allowed: "95.50", patientOwes: "20.00" }, { code: "36415", allowed: "3.00", patientOwes: "0.00" }], patientResponsibility: "20.00" };
    const f = auditMedicalEob({ lines: [ml("1", "99213", "Office visit", "150.00"), ml("2", "36415", "Blood draw", "0.00")], billedPatientBalance: "150.00", eob, inNetwork: true });
    const bb = f.find((x) => x.code === "balance-billed")!;
    expect(bb.atRiskCents).toBe(13000);
    expect(bb.detail).toContain("more than the insurer allows");
    expect(f.find((x) => x.code === "eob-balance")!.atRiskCents).toBe(13000);
  });
  it("flags duplicate codes on the same date but not with a modifier or on another date", () => {
    const dup = auditMedicalEob({ lines: [ml("1", "71046", "Chest X-ray", "80.00"), ml("2", "71046", "Chest X-ray", "80.00")], billedPatientBalance: "160.00" });
    expect(dup).toHaveLength(1);
    expect(dup[0]).toMatchObject({ code: "duplicate-code", atRiskCents: 8000 });
    expect(auditMedicalEob({ lines: [ml("1", "71046", "Chest X-ray", "80.00"), ml("2", "71046", "Chest X-ray modifier 76 repeat", "80.00")], billedPatientBalance: "160.00" })).toEqual([]);
    expect(auditMedicalEob({ lines: [ml("1", "71046", "Chest X-ray", "80.00"), ml("2", "71046", "Chest X-ray", "80.00", "2026-10-09")], billedPatientBalance: "160.00" })).toEqual([]);
  });
  it("flags tests already included in a billed panel", () => {
    const f = auditMedicalEob({ lines: [ml("p", "80053", "Comprehensive metabolic panel", "60.00"), ml("g", "82947", "Glucose", "12.00"), ml("c", "85025", "CBC with diff", "20.00"), ml("c2", "85027", "CBC", "15.00")], billedPatientBalance: "107.00" });
    expect(f.map((x) => [x.code, x.atRiskCents])).toEqual([["unbundled", 1200], ["unbundled", 1500]]);
    expect(auditMedicalEob({ lines: [ml("g", "82947", "Glucose", "12.00")], billedPatientBalance: "12.00" })).toEqual([]);
  });
});

describe("structured e-invoice (UBL / XRechnung / ZUGFeRD)", () => {
  it("parses a clean XRechnung UBL invoice with no findings", () => {
    const e = parseEInvoice(UBL());
    expect(e).toMatchObject({ syntax: "UBL", profile: "XRechnung", number: "RE-2026-001", issueDate: "2026-11-03", dueDate: "2026-12-03", currency: "EUR", seller: "Stadtwerke & Co", sellerCountry: "DE", isCredit: false });
    expect(e.lines).toEqual([expect.objectContaining({ id: "1", name: "Strom Arbeitspreis", quantity: "400", unitPrice: "0.25", lineTotal: "100.00", vatRate: "19", vatCategory: "S" })]);
    expect(e.totals.payable).toBe("119.00");
    expect(validateEInvoice(e)).toEqual([]);
  });
  it("parses ZUGFeRD / Factur-X (CII) and flags a VAT rate that is not a German rate", () => {
    const e = parseEInvoice(CII);
    expect(e).toMatchObject({ syntax: "CII", profile: "ZUGFeRD / Factur-X", number: "ZF-77", issueDate: "2026-11-05", dueDate: "2026-12-05", seller: "Beratung AG" });
    expect(validateEInvoice(e)).toEqual([]);
    const odd = parseEInvoice(CII.replaceAll("<ram:RateApplicablePercent>7<", "<ram:RateApplicablePercent>8<").replace("28.00</ram:CalculatedAmount", "32.00</ram:CalculatedAmount").replace("<ram:TaxTotalAmount currencyID=\"EUR\">28.00", "<ram:TaxTotalAmount currencyID=\"EUR\">32.00").replace("428.00</ram:GrandTotalAmount", "432.00</ram:GrandTotalAmount").replace("428.00</ram:DuePayableAmount", "432.00</ram:DuePayableAmount"));
    expect(codes(validateEInvoice(odd))).toEqual(["vat-rate-unknown"]);
  });
  it("validates line, VAT and total arithmetic and reports the overcharge", () => {
    const bad = validateEInvoice(parseEInvoice(UBL({ tax: "21.00", line: "110.00", payable: "125.00" })));
    expect(codes(bad)).toEqual(expect.arrayContaining(["line-total", "lines-sum", "vat-amount", "gross-total", "payable"]));
    expect(bad.find((f) => f.code === "line-total")!.atRiskCents).toBe(1000);
    expect(bad.find((f) => f.code === "vat-amount")!.atRiskCents).toBe(200);
    expect(bad.find((f) => f.code === "payable")!.atRiskCents).toBe(600);
  });
  it("checks VAT category against the rate and rejects an unbacked line rate", () => {
    expect(codes(validateEInvoice(parseEInvoice(UBL({ cat: "S", vat: "0", tax: "0.00", payable: "100.00" }))))).toEqual(expect.arrayContaining(["vat-category"]));
    expect(codes(validateEInvoice(parseEInvoice(UBL({ cat: "Z", vat: "19" }))))).toContain("vat-category");
  });
  it("reports missing mandatory fields", () => {
    const e = parseEInvoice(UBL().replace("<cbc:ID>RE-2026-001</cbc:ID>", "").replace("<cbc:IssueDate>2026-11-03</cbc:IssueDate>", ""));
    const f = validateEInvoice(e).find((x) => x.code === "schema-missing")!;
    expect(f.detail).toContain("invoice number");
    expect(f.detail).toContain("issue date");
  });
  it("maps to Overbill's own invoice shape with exact amounts", () => {
    const x = eInvoiceToExtracted(parseEInvoice(UBL()));
    expect(x).toMatchObject({ vendorName: "Stadtwerke & Co", number: "RE-2026-001", date: "2026-11-03", dueDate: "2026-12-03", currency: "EUR", subtotal: "100.00", taxAmount: "19.00", taxRate: "19", total: "119.00", lowConfidence: [] });
    expect(x.lines[0]).toMatchObject({ description: "Strom Arbeitspreis", quantity: "400", unitPrice: "0.25", total: "100.00", taxRate: "19" });
    expect(x.notes?.[0]).toContain("XRechnung");
  });
  it("refuses unsafe or malformed XML", () => {
    expect(() => parseXml('<?xml version="1.0"?><!DOCTYPE x [<!ENTITY a "boom">]><x>&a;</x>')).toThrow(/DTD|entities/);
    expect(() => parseXml("<a><b></a>")).toThrow(/well formed/);
    expect(() => parseXml("<a>" + "<b>".repeat(100) + "</b>".repeat(100) + "</a>")).toThrow(/deeply/);
    expect(() => parseEInvoice("<Order/>")).toThrow(/not a UBL/);
  });
});

describe("dispute clocks", () => {
  it("counts whole days to a carrier window and labels the badge", () => {
    const c = disputeClock("2026-10-15", regimeById("carrier-60"), "2026-12-06")!;
    expect(c).toMatchObject({ deadline: "2026-12-14", daysLeft: 8, status: "closing", badge: "8 days left" });
    expect(disputeClock("2026-10-15", regimeById("carrier-60"), "2026-12-14")).toMatchObject({ daysLeft: 0, status: "urgent", badge: "Last day" });
    expect(disputeClock("2026-10-15", regimeById("carrier-60"), "2026-12-20")).toMatchObject({ daysLeft: -6, status: "expired", badge: "Closed 6d ago" });
    expect(disputeClock("2026-10-15", regimeById("carrier-90"), "2026-12-06")).toMatchObject({ deadline: "2027-01-13", status: "open" });
  });
  it("counts multi-year tariff windows by calendar, including 29 February", () => {
    const t = disputeClock("2024-02-29", regimeById("tariff-3y"), "2026-12-06")!;
    expect(t.deadline).toBe("2027-02-28");
    expect(t.status).toBe("open");
    expect(t.badge).toBe("84 days left");
    expect(badgeText(120)).toBe("4 months left");
    expect(disputeClock("2022-12-01", regimeById("tariff-3y"), "2026-12-06")).toMatchObject({ status: "expired", deadline: "2025-12-01" });
    expect(badgeText(800)).toBe("2y 2mo left");
    expect(disputeClock("not-a-date", REGIMES[0], "2026-12-06")).toBeNull();
  });
});

describe("retroactive multi-bill lookback", () => {
  const ln = (id: string, description: string, quantity: string, unitPrice: string, kind: "item" | "fee" = "item"): InvoiceLineItem => ({ id, description, quantity, unitPrice, total: (Number(quantity) * Number(unitPrice)).toFixed(2), kind });
  const inv = (id: string, date: string, lines: InvoiceLineItem[], o: Partial<Invoice> = {}): Invoice => ({ id, vendorId: "v1", vendorName: "Telco", number: `T-${id}`, date, dueDate: date, currency: "EUR", lineItems: lines, subtotal: "0.00", discounts: "0.00", fees: "0.00", taxAmount: "0.00", total: "0.00", paymentStatus: "paid", source: "upload", createdAt: 1, ...o });
  const regimes = [regimeById("carrier-60"), regimeById("tariff-3y")];
  const today = "2026-12-06";

  it("adds up a wrong rate across every earlier bill and splits it by window", () => {
    const rule: LookbackRule = { id: "r", vendorId: "v1", vendorName: "Telco", label: "Fibre 500", match: "fibre 500", kind: "rate", correctUnitPrice: "40.00", currency: "EUR", source: "contract" };
    const bills = [
      inv("a", "2026-11-01", [ln("1", "Fibre 500 monthly", "1", "45.00")]),
      inv("b", "2026-10-01", [ln("1", "Fibre 500 monthly", "1", "45.00")]),
      inv("c", "2025-06-01", [ln("1", "Fibre 500 monthly", "1", "44.00")]),
      inv("d", "2022-01-01", [ln("1", "Fibre 500 monthly", "1", "42.00")]),
      inv("e", "2026-09-01", [ln("1", "Fibre 500 monthly", "1", "40.00")]),
      inv("f", "2026-08-01", [ln("1", "Fibre 500 monthly", "1", "50.00")], { vendorId: "other" }),
      inv("g", "2026-07-01", [ln("1", "Fibre 500 monthly", "1", "99.00")], { isCredit: true }),
      inv("h", "2026-06-01", [ln("1", "Fibre 500 monthly", "1", "45.00")], { currency: "USD" }),
    ];
    const r = retroactiveLookback(bills, rule, regimes, today);
    expect(r.rows.map((x) => [x.invoiceId, x.overchargeCents])).toEqual([["d", 200], ["c", 400], ["b", 500], ["a", 500]]);
    expect(r.totalCents).toBe(1600);
    const w60 = r.windows.find((w) => w.regime === "carrier-60")!, w3 = r.windows.find((w) => w.regime === "tariff-3y")!;
    expect(w60).toMatchObject({ openCents: 500, expiredCents: 1100, nextDeadline: "2026-12-31" }); // only 1 Nov is inside 60 days
    expect(w3).toMatchObject({ openCents: 1400, expiredCents: 200 }); // the January 2022 bill is past 3 years
  });
  it("adds the line's tax rate and scans a recurring fee by description", () => {
    const rule: LookbackRule = { id: "f", vendorId: "v1", vendorName: "Telco", label: "Modem rental", match: "modem rental", kind: "fee", currency: "EUR", source: "domain" };
    const bills = ["2026-11-01", "2026-10-01", "2026-09-01"].map((d, i) => inv(String(i), d, [ln("1", "Modem rental fee", "1", "10.00", "fee"), ln("2", "Service", "1", "30.00")], { taxRate: "21" }));
    const r = retroactiveLookback(bills, rule, regimes, today);
    expect(r.totalCents).toBe(3630); // 3 × 12.10
    expect(r.rows.every((x) => x.overchargeCents === 1210)).toBe(true);
  });
  it("finds nothing when no earlier bill matches", () => {
    const rule: LookbackRule = { id: "x", vendorId: "v1", vendorName: "Telco", label: "x", match: "nothing here", kind: "fee", currency: "EUR", source: "fee" };
    expect(retroactiveLookback([inv("a", "2026-11-01", [ln("1", "Service", "1", "30.00")])], rule, regimes, today)).toMatchObject({ rows: [], totalCents: 0 });
  });
});

import { createSeedState } from "../../data/seed";
import { auditAllUncached } from "../../data/selectors";
import { baselinePolicy } from "../../credits";
import { billForensics, domainAudit } from "./portfolio";
import { auditTelecomInvoice, auditUtilityInvoice, auditMedicalInvoice, domainsOf, utilityFromInvoice } from "./adapters";
import { parsePrefs, DEFAULT_PREFS } from "./prefs";
import type { AppState, Vendor } from "../../types";

describe("from stored invoices to forensics", () => {
  const li = (id: string, description: string, quantity: string, unitPrice: string, kind: "item" | "fee" = "item"): InvoiceLineItem => ({ id, description, quantity, unitPrice, total: (Number(quantity) * Number(unitPrice)).toFixed(2), kind });
  const mk = (id: string, vendorId: string, date: string, lines: InvoiceLineItem[], o: Partial<Invoice> = {}): Invoice => {
    const net = lines.reduce((a, l) => a + Number(l.total), 0);
    return { id, vendorId, vendorName: vendorId, number: `N-${id}`, date, dueDate: date, currency: "EUR", lineItems: lines, subtotal: net.toFixed(2), discounts: "0.00", fees: "0.00", taxAmount: "0.00", total: net.toFixed(2), paymentStatus: "unpaid", source: "upload", createdAt: 1, ...o };
  };
  const vend = (id: string, category: Vendor["category"]): Vendor => ({ id, name: id, category, billing: "variable", monitoring: { enabled: true, notify: false } });
  const stateOf = (invoices: Invoice[], vendors: Vendor[], extra: Partial<AppState> = {}): AppState => ({ ...createSeedState(), invoices, vendors, contractRates: [], recovery: [], ...extra });

  it("reads meter, units, tiers and standing charge off a utility bill", () => {
    const lines = [li("1", "Electricity usage meter reading 1000 to 1250 kWh", "300", "0.30"), li("2", "Standing charge 30 days", "30", "0.45")];
    const vendor: Vendor = { ...vend("grid", "Other"), contract: { tariffs: [{ match: "electricity", currency: "EUR", tiers: [{ upTo: "100", price: "0.20" }, { price: "0.30" }] }] } };
    const inv = mk("u1", "grid", "2026-11-01", lines);
    expect(domainsOf(inv, vendor)).toEqual(["utility"]);
    expect(utilityFromInvoice(inv, vendor)).toMatchObject({ meterStart: "1000", meterEnd: "1250", billedUnits: "300", billedEnergy: "90", periodDays: 30, standingRate: "0.45", billedStanding: "13.50" });
    const f = auditUtilityInvoice(inv, [inv], vendor);
    expect(f.map((x) => [x.code, x.atRiskCents])).toEqual([["meter-units", 1500], ["tariff-recompute", 1000]]); // 50 phantom units at 0.30; billed 90.00 vs slabs 80.00
  });
  it("uses earlier bills for the estimated spike", () => {
    const hist = ["2026-08-01", "2026-09-01", "2026-10-01"].map((d, i) => mk(`h${i}`, "grid", d, [li("1", "Electricity usage", String(300 + i * 10), "0.25")]));
    const est = mk("e", "grid", "2026-11-01", [li("1", "Electricity usage (estimated reading)", "480", "0.25")]);
    expect(auditUtilityInvoice(est, [...hist, est]).map((x) => x.code)).toEqual(["estimate-spike"]);
  });
  it("runs telecom checks with the person's prefs and finds a recurring modem fee across bills", () => {
    const v = vend("telco", "Telecom");
    const bills = ["2026-11-02", "2026-10-02", "2026-09-02", "2026-08-02"].map((d, i) => mk(`t${i}`, "telco", d, [li("1", "Fibre 500 monthly", "1", "40.00"), li("2", "Modem rental fee", "1", "10.00", "fee")]));
    const prefs = parsePrefs(JSON.stringify({ telecom: { telco: { ownsEquipment: true, disconnectedLines: [], activeLines: [], activeAddons: [] } } }));
    expect(auditTelecomInvoice(bills[0], {}).map((x) => x.code)).toEqual(["equipment-rental"]);
    const state = stateOf(bills, [v]);
    const audits = auditAllUncached(state, baselinePolicy(state));
    const fx = billForensics(state, audits, "2026-12-06", prefs);
    expect(Object.keys(fx.byInvoice)).toHaveLength(4);
    const lb = fx.lookbacks.find((l) => l.rule.source === "domain")!;
    expect(lb.rows).toHaveLength(4);
    expect(lb.totalCents).toBe(4000);
    expect(lb.windows.find((w) => w.regime === "carrier-60")!.openCents).toBe(1000); // only the 2 Nov bill is inside 60 days (2 Oct closed on 1 Dec)
    expect(fx.clocks[0]).toMatchObject({ invoiceId: "t0", atRiskCents: 1000 });
    expect(fx.clocks[0].short).toMatchObject({ deadline: "2027-01-01", status: "closing" });
    // Without the ownership answer the rental is only a question: no refund is computed.
    expect(billForensics(state, audits, "2026-12-06", DEFAULT_PREFS).lookbacks.filter((l) => l.rule.source === "domain")).toEqual([]);
  });
  it("auto-scans history for an agreed contract rate", () => {
    const v = vend("lab", "Professional services");
    const bills = ["2026-11-01", "2026-10-01", "2026-09-01"].map((d, i) => mk(`c${i}`, "lab", d, [li("1", "Consulting hours", "10", i === 2 ? "100.00" : "110.00")]));
    const state = stateOf(bills, [v], { contractRates: [{ id: "cr", vendorId: "lab", match: "consulting", unitPrice: "100.00", unit: "hour", currency: "EUR" }] });
    const fx = billForensics(state, auditAllUncached(state, baselinePolicy(state)), "2026-12-06");
    const lb = fx.lookbacks.find((l) => l.rule.source === "contract")!;
    expect(lb.rows.map((r) => [r.invoiceId, r.overchargeCents])).toEqual([["c1", 10000], ["c0", 10000]]);
    expect(lb.totalCents).toBe(20000);
  });
  it("applies the medical engine from typed EOB figures", () => {
    const inv = mk("m1", "clinic", "2026-11-01", [li("1", "99213 Office visit 2026-10-30", "1", "150.00"), li("2", "71046 Chest X-ray 2026-10-30", "1", "80.00"), li("3", "71046 Chest X-ray 2026-10-30", "1", "80.00")], { medical: true });
    const medical = { deadlines: [], patientResponsibility: "100.00", eobLines: [{ id: "e1", label: "Office visit", code: "99213", patientOwes: "20.00", allowed: "95.50" }] };
    const f = auditMedicalInvoice(inv, medical);
    expect(f.map((x) => x.code).sort()).toEqual(["balance-billed", "duplicate-code", "eob-balance"]);
    expect(f.find((x) => x.code === "eob-balance")!.atRiskCents).toBe(21000); // 310.00 billed vs 100.00
    expect(domainAudit(stateOf([inv], [vend("clinic", "Medical")], { medicalBills: { m1: medical } }), inv).length).toBe(3);
  });
  it("never trusts stored preferences", () => {
    expect(parsePrefs("not json")).toEqual(DEFAULT_PREFS);
    expect(parsePrefs(JSON.stringify({ shortWindow: "tariff-3y", longWindow: "carrier-60", telecom: { a: { includedGb: "1e9", activeAddons: [1, "VM01"] } } }))).toEqual({ shortWindow: "carrier-60", longWindow: "tariff-3y", telecom: { a: { disconnectedLines: [], activeLines: [], ownsEquipment: false, activeAddons: ["VM01"], includedGb: undefined, overageRatePerGb: undefined } } });
  });
});
