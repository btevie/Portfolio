import { D, Decimal } from "../money";
import type { ExtractedInvoice } from "../../extraction/types";
import { parseXml, pick, pickAll, txt, type XNode } from "./xml";
import { finding, fromCents, toCents, type DomainFinding } from "./types";

export interface EInvLine { id: string; name: string; quantity: string; unitPrice: string; lineTotal: string; /** Allowances (negative) and charges (positive) on this line, net. */ adjust: string; vatCategory?: string; vatRate?: string }
export interface EInvVat { category?: string; rate?: string; taxable: string; tax: string }
export interface EInvoice {
  syntax: "UBL" | "CII";
  profile: "XRechnung" | "ZUGFeRD / Factur-X" | "Peppol BIS" | "EN 16931" | "unknown";
  customizationId?: string;
  isCredit: boolean;
  number?: string; issueDate?: string; dueDate?: string; currency?: string;
  seller?: string; sellerCountry?: string; buyer?: string;
  /** The seller's VAT / tax registration number, upper case without spaces. */
  sellerTaxId?: string;
  /** Payment terms text ("2/10 net 30", "2% Skonto bei Zahlung innerhalb von 10 Tagen"), when the invoice carries it. */
  paymentTerms?: string;
  lines: EInvLine[];
  vat: EInvVat[];
  /** Where the invoice says to pay. Compared with the vendor's confirmed details before payment. */
  payment?: { iban?: string; payee?: string; method?: "bank_transfer" | "direct_debit" | "card" | "cheque" | "other" };
  /** Document-level allowances and charges, net. When present the per-rate sums cannot be rebuilt from lines alone. */
  docAdjust: string;
  totals: { lineTotal?: string; taxExclusive?: string; tax?: string; taxInclusive?: string; prepaid?: string; payable?: string };
}

const num = (s: string | undefined) => (s !== undefined && /^-?\d+(\.\d+)?$/.test(s.trim()) ? s.trim() : undefined);
const iso = (s: string | undefined) => { if (!s) return undefined; const t = s.trim(); const m = /^(\d{4})-?(\d{2})-?(\d{2})/.exec(t); return m ? `${m[1]}-${m[2]}-${m[3]}` : undefined; };

const taxId = (s: string | undefined) => { const t = (s ?? "").replace(/[^A-Za-z0-9]/g, "").toUpperCase(); return t.length >= 6 && t.length <= 20 ? t : undefined; };
const terms = (s: string | undefined) => { const t = (s ?? "").replace(/\s+/g, " ").trim().slice(0, 200); return t || undefined; };

function profileOf(id: string | undefined, syntax: EInvoice["syntax"]): EInvoice["profile"] {
  const s = (id ?? "").toLowerCase();
  if (s.includes("xrechnung")) return "XRechnung";
  if (s.includes("zugferd") || s.includes("factur-x") || s.includes("facturx")) return "ZUGFeRD / Factur-X";
  if (s.includes("peppol")) return "Peppol BIS";
  if (s.includes("en16931")) return "EN 16931";
  return syntax === "CII" && s ? "ZUGFeRD / Factur-X" : "unknown";
}

const adj = (nodes: XNode[], flag: (n: XNode) => string | undefined, amount: (n: XNode) => string | undefined) =>
  nodes.reduce((a, n) => { const v = D(num(amount(n))); return flag(n)?.toLowerCase() === "true" ? a.plus(v) : a.minus(v); }, D(0));

/** UN/CEFACT payment means codes: 49 direct debit, 48/54/55 card, 20/21 cheque, 30/58 credit transfer. */
function payMethod(code: string | undefined): NonNullable<EInvoice["payment"]>["method"] {
  const c = (code ?? "").trim();
  if (c === "49" || c === "59") return "direct_debit";
  if (["48", "54", "55"].includes(c)) return "card";
  if (c === "20" || c === "21") return "cheque";
  if (c === "30" || c === "58" || c === "31") return "bank_transfer";
  return c ? "other" : undefined;
}

function parseUbl(root: XNode): EInvoice {
  const credit = root.name === "CreditNote";
  const lineName = credit ? "CreditNoteLine" : "InvoiceLine";
  const qtyName = credit ? "CreditedQuantity" : "InvoicedQuantity";
  const party = (p: string) => txt(root, p, "Party", "PartyLegalEntity", "RegistrationName") ?? txt(root, p, "Party", "PartyName", "Name");
  const lines = pickAll(root, lineName).map((l, i) => ({
    id: txt(l, "ID") ?? String(i + 1), name: txt(l, "Item", "Name") ?? "", quantity: num(txt(l, qtyName)) ?? "0", unitPrice: num(txt(l, "Price", "PriceAmount")) ?? "0",
    lineTotal: num(txt(l, "LineExtensionAmount")) ?? "0",
    adjust: adj(pickAll(l, "AllowanceCharge"), (n) => txt(n, "ChargeIndicator"), (n) => txt(n, "Amount")).toString(),
    vatCategory: txt(l, "Item", "ClassifiedTaxCategory", "ID"), vatRate: num(txt(l, "Item", "ClassifiedTaxCategory", "Percent")),
  }));
  const vat = pickAll(root, "TaxTotal", "TaxSubtotal").map((s) => ({ category: txt(s, "TaxCategory", "ID"), rate: num(txt(s, "TaxCategory", "Percent")), taxable: num(txt(s, "TaxableAmount")) ?? "0", tax: num(txt(s, "TaxAmount")) ?? "0" }));
  const m = pick(root, "LegalMonetaryTotal");
  const cid = txt(root, "CustomizationID");
  const pm = pick(root, "PaymentMeans");
  const payment = pm ? { ...(txt(pm, "PayeeFinancialAccount", "ID") ? { iban: txt(pm, "PayeeFinancialAccount", "ID")!.replace(/\s+/g, "").toUpperCase() } : {}), ...(txt(root, "PayeeParty", "PartyName", "Name") ?? txt(pm, "PayeeFinancialAccount", "Name") ? { payee: txt(root, "PayeeParty", "PartyName", "Name") ?? txt(pm, "PayeeFinancialAccount", "Name") } : {}), method: payMethod(txt(pm, "PaymentMeansCode")) } : undefined;
  return {
    payment,
    syntax: "UBL", profile: profileOf(cid, "UBL"), customizationId: cid, isCredit: credit || txt(root, "InvoiceTypeCode") === "381",
    sellerTaxId: taxId(txt(root, "AccountingSupplierParty", "Party", "PartyTaxScheme", "CompanyID")), paymentTerms: terms(txt(root, "PaymentTerms", "Note")),
    number: txt(root, "ID"), issueDate: iso(txt(root, "IssueDate")), dueDate: iso(txt(root, "DueDate") ?? txt(root, "PaymentMeans", "PaymentDueDate")), currency: txt(root, "DocumentCurrencyCode"),
    seller: party("AccountingSupplierParty"), sellerCountry: txt(root, "AccountingSupplierParty", "Party", "PostalAddress", "Country", "IdentificationCode"), buyer: party("AccountingCustomerParty"),
    lines, vat, docAdjust: adj(pickAll(root, "AllowanceCharge"), (n) => txt(n, "ChargeIndicator"), (n) => txt(n, "Amount")).toString(),
    totals: { lineTotal: num(txt(m, "LineExtensionAmount")), taxExclusive: num(txt(m, "TaxExclusiveAmount")), tax: num(txt(root, "TaxTotal", "TaxAmount")), taxInclusive: num(txt(m, "TaxInclusiveAmount")), prepaid: num(txt(m, "PrepaidAmount")), payable: num(txt(m, "PayableAmount")) },
  };
}

function parseCii(root: XNode): EInvoice {
  const doc = pick(root, "ExchangedDocument"), tx = pick(root, "SupplyChainTradeTransaction");
  const agree = pick(tx, "ApplicableHeaderTradeAgreement"), set = pick(tx, "ApplicableHeaderTradeSettlement"), sum = pick(set, "SpecifiedTradeSettlementHeaderMonetarySummation");
  const cid = txt(root, "ExchangedDocumentContext", "GuidelineSpecifiedDocumentContextParameter", "ID");
  const lines = pickAll(tx, "IncludedSupplyChainTradeLineItem").map((l, i) => {
    const s = pick(l, "SpecifiedLineTradeSettlement");
    return {
      id: txt(l, "AssociatedDocumentLineDocument", "LineID") ?? String(i + 1), name: txt(l, "SpecifiedTradeProduct", "Name") ?? "",
      quantity: num(txt(l, "SpecifiedLineTradeDelivery", "BilledQuantity")) ?? "0", unitPrice: num(txt(l, "SpecifiedLineTradeAgreement", "NetPriceProductTradePrice", "ChargeAmount")) ?? "0",
      lineTotal: num(txt(s, "SpecifiedTradeSettlementLineMonetarySummation", "LineTotalAmount")) ?? "0",
      adjust: adj(pickAll(s, "SpecifiedTradeAllowanceCharge"), (n) => txt(n, "ChargeIndicator", "Indicator"), (n) => txt(n, "ActualAmount")).toString(),
      vatCategory: txt(s, "ApplicableTradeTax", "CategoryCode"), vatRate: num(txt(s, "ApplicableTradeTax", "RateApplicablePercent")),
    };
  });
  const vat = pickAll(set, "ApplicableTradeTax").map((t) => ({ category: txt(t, "CategoryCode"), rate: num(txt(t, "RateApplicablePercent")), taxable: num(txt(t, "BasisAmount")) ?? "0", tax: num(txt(t, "CalculatedAmount")) ?? "0" }));
  const spm = pick(set, "SpecifiedTradeSettlementPaymentMeans");
  const ciiIban = txt(spm, "PayeePartyCreditorFinancialAccount", "IBANID") ?? txt(spm, "PayeePartyCreditorFinancialAccount", "ProprietaryID");
  const ciiPayee = txt(set, "PayeeTradeParty", "Name");
  const payment = spm || ciiPayee ? { ...(ciiIban ? { iban: ciiIban.replace(/\s+/g, "").toUpperCase() } : {}), ...(ciiPayee ? { payee: ciiPayee } : {}), method: payMethod(txt(spm, "TypeCode")) } : undefined;
  return {
    payment,
    syntax: "CII", profile: profileOf(cid, "CII"), customizationId: cid, isCredit: txt(doc, "TypeCode") === "381",
    sellerTaxId: taxId(txt(agree, "SellerTradeParty", "SpecifiedTaxRegistration", "ID")), paymentTerms: terms(txt(set, "SpecifiedTradePaymentTerms", "Description")),
    number: txt(doc, "ID"), issueDate: iso(txt(doc, "IssueDateTime", "DateTimeString")), dueDate: iso(txt(set, "SpecifiedTradePaymentTerms", "DueDateDateTime", "DateTimeString")), currency: txt(set, "InvoiceCurrencyCode"),
    seller: txt(agree, "SellerTradeParty", "Name"), sellerCountry: txt(agree, "SellerTradeParty", "PostalTradeAddress", "CountryID"), buyer: txt(agree, "BuyerTradeParty", "Name"),
    lines, vat, docAdjust: adj(pickAll(set, "SpecifiedTradeAllowanceCharge"), (n) => txt(n, "ChargeIndicator", "Indicator"), (n) => txt(n, "ActualAmount")).toString(),
    totals: { lineTotal: num(txt(sum, "LineTotalAmount")), taxExclusive: num(txt(sum, "TaxBasisTotalAmount")), tax: num(txt(sum, "TaxTotalAmount")), taxInclusive: num(txt(sum, "GrandTotalAmount")), prepaid: num(txt(sum, "TotalPrepaidAmount")), payable: num(txt(sum, "DuePayableAmount")) },
  };
}

/** True when the text looks like a UBL or CII e-invoice (cheap check before a full parse). */
export const looksLikeEInvoice = (t: string): boolean => /<(?:\w+:)?(?:Invoice|CreditNote|CrossIndustryInvoice)\b/.test(t.slice(0, 4000));

export function parseEInvoice(xml: string): EInvoice {
  const root = parseXml(xml);
  if (root.name === "Invoice" || root.name === "CreditNote") return parseUbl(root);
  if (root.name === "CrossIndustryInvoice") return parseCii(root);
  throw new Error(`This XML is a <${root.name}>, not a UBL, XRechnung or ZUGFeRD / Factur-X invoice.`);
}

/** Standard and reduced VAT rates (percent) of some EU countries, to question a rate that matches none. Rates change: this only raises a question. */
export const KNOWN_VAT: Record<string, string[]> = {
  DE: ["19", "7"], NL: ["21", "9"], FR: ["20", "10", "5.5", "2.1"], AT: ["20", "13", "10"], BE: ["21", "12", "6"], IT: ["22", "10", "5", "4"],
  ES: ["21", "10", "4"], IE: ["23", "13.5", "9", "4.8"], PL: ["23", "8", "5"], GB: ["20", "5"],
};
const ZERO_CATEGORIES = new Set(["Z", "E", "AE", "K", "G", "O", "NS"]);
const r2 = (d: Decimal) => d.toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
const m2 = (d: Decimal.Value | undefined) => fromCents(toCents(D(d)));

/** Schema, line and VAT validation of a parsed e-invoice (EN 16931 business rules, the arithmetic ones). */
export function validateEInvoice(e: EInvoice): DomainFinding[] {
  const out: DomainFinding[] = [];
  const add = (code: string, severity: DomainFinding["severity"], title: string, detail: string, expected: string, actual: string, risk = 0, id = code) =>
    out.push(finding({ id: `einv-${id}`, domain: "einvoice", code, severity, title, detail, expected, actual, atRiskCents: risk }));
  const missing = [["invoice number", e.number], ["issue date", e.issueDate], ["currency", e.currency], ["seller name", e.seller], ["payable amount", e.totals.payable]].filter(([, v]) => !v).map(([k]) => k);
  if (!e.lines.length) missing.push("at least one line");
  if (missing.length) add("schema-missing", "high", "Required e-invoice fields are missing", `A valid ${e.profile === "unknown" ? "EN 16931" : e.profile} invoice needs: ${missing.join(", ")}.`, "all mandatory fields", `missing ${missing.join(", ")}`);
  if (e.profile === "unknown") add("schema-profile", "low", "No recognised e-invoice profile", "The document has no XRechnung, ZUGFeRD / Factur-X or Peppol identifier, so it may not be accepted by a public buyer.", "a CustomizationID / guideline id", e.customizationId ?? "none");

  let lineSum = D(0);
  for (const l of e.lines) {
    const exp = r2(D(l.quantity).times(D(l.unitPrice)).plus(D(l.adjust)));
    lineSum = lineSum.plus(D(l.lineTotal));
    const diff = D(l.lineTotal).minus(exp);
    if (diff.abs().gte("0.01")) add("line-total", "high", `Line ${l.id}: quantity × price does not equal the line total`, `${l.quantity} × ${l.unitPrice}${D(l.adjust).isZero() ? "" : ` with ${m2(l.adjust)} of allowances and charges`} = ${m2(exp)}, but the line says ${m2(l.lineTotal)}.`, m2(exp), m2(l.lineTotal), diff.gt(0) ? toCents(diff) : 0, `line-total-${l.id}`);
    if (l.vatCategory && l.vatRate !== undefined) {
      const rate = D(l.vatRate);
      if (l.vatCategory === "S" && rate.isZero()) add("vat-category", "high", `Line ${l.id}: standard-rated line with a 0% rate`, "Category S (standard) needs a rate above zero.", "rate > 0", "0", 0, `vat-cat-${l.id}`);
      if (ZERO_CATEGORIES.has(l.vatCategory) && !rate.isZero()) add("vat-category", "high", `Line ${l.id}: category ${l.vatCategory} with a ${l.vatRate}% rate`, `Category ${l.vatCategory} (exempt, zero-rated, reverse charge or out of scope) must carry a 0% rate.`, "0", l.vatRate, 0, `vat-cat-${l.id}`);
    }
  }
  if (e.totals.lineTotal !== undefined && e.lines.length && !lineSum.eq(D(e.totals.lineTotal))) add("lines-sum", "high", "Lines do not add up to the invoice's line total", `The lines add up to ${m2(lineSum)} but the document states ${m2(e.totals.lineTotal)}.`, m2(lineSum), m2(e.totals.lineTotal), D(e.totals.lineTotal).gt(lineSum) ? toCents(D(e.totals.lineTotal).minus(lineSum)) : 0);

  let taxSum = D(0);
  for (const v of e.vat) {
    taxSum = taxSum.plus(D(v.tax));
    if (v.rate === undefined) continue;
    const rate = v.rate;
    const exp = r2(D(v.taxable).times(D(v.rate)).div(100)), diff = D(v.tax).minus(exp);
    if (diff.abs().gte("0.01")) add("vat-amount", "high", `VAT at ${v.rate}%: ${m2(v.tax)} billed, ${m2(exp)} expected`, `${m2(v.taxable)} × ${v.rate}% = ${m2(exp)}.`, m2(exp), m2(v.tax), diff.gt(0) ? toCents(diff) : 0, `vat-amount-${v.category ?? ""}-${v.rate}`);
    if (!e.docAdjust || D(e.docAdjust).isZero()) {
      const base = e.lines.filter((l) => (l.vatCategory ?? "") === (v.category ?? "") && D(l.vatRate ?? rate).eq(D(rate))).reduce((a, l) => a.plus(D(l.lineTotal)), D(0));
      if (e.lines.length && base.gt(0) && !base.eq(D(v.taxable))) add("vat-base", "medium", `VAT base at ${v.rate}% differs from the lines at that rate`, `Lines at ${v.rate}% add up to ${m2(base)}; the VAT breakdown uses ${m2(v.taxable)}.`, m2(base), m2(v.taxable), 0, `vat-base-${v.category ?? ""}-${v.rate}`);
    }
  }
  for (const l of e.lines) if (l.vatRate !== undefined && e.vat.length && !e.vat.some((v) => v.rate !== undefined && D(v.rate).eq(D(l.vatRate!)) && (v.category ?? "") === (l.vatCategory ?? v.category ?? ""))) add("vat-rate-unbacked", "high", `Line ${l.id} uses ${l.vatRate}% VAT that is not in the VAT breakdown`, "Every line's VAT rate needs a matching breakdown entry.", "a breakdown row", "none", 0, `vat-unbacked-${l.id}`);
  if (e.totals.tax !== undefined && e.vat.length && !taxSum.eq(D(e.totals.tax))) add("vat-total", "high", "VAT breakdown does not add up to the VAT total", `Breakdown ${m2(taxSum)}, total VAT ${m2(e.totals.tax)}.`, m2(taxSum), m2(e.totals.tax), D(e.totals.tax).gt(taxSum) ? toCents(D(e.totals.tax).minus(taxSum)) : 0);
  const known = e.sellerCountry ? KNOWN_VAT[e.sellerCountry.toUpperCase()] : undefined;
  if (known) for (const v of e.vat) if (v.rate !== undefined && !D(v.rate).isZero() && !known.some((k) => D(k).eq(D(v.rate!)))) add("vat-rate-unknown", "low", `${v.rate}% is not a usual ${e.sellerCountry!.toUpperCase()} VAT rate`, `Usual rates there: ${known.join("%, ")}%. Rates change and special schemes exist, so treat this as a question.`, known.join("/") + "%", `${v.rate}%`, 0, `vat-known-${v.rate}`);

  if (e.totals.taxExclusive !== undefined && e.totals.lineTotal !== undefined) {
    const exp = D(e.totals.lineTotal).plus(D(e.docAdjust));
    if (!exp.eq(D(e.totals.taxExclusive))) add("net-total", "high", "Net total does not match the lines", `Lines ${m2(e.totals.lineTotal)} plus document allowances and charges ${m2(e.docAdjust)} = ${m2(exp)}, but the net total is ${m2(e.totals.taxExclusive)}.`, m2(exp), m2(e.totals.taxExclusive), D(e.totals.taxExclusive).gt(exp) ? toCents(D(e.totals.taxExclusive).minus(exp)) : 0);
  }
  if (e.totals.taxExclusive !== undefined && e.totals.tax !== undefined && e.totals.taxInclusive !== undefined) {
    const exp = D(e.totals.taxExclusive).plus(D(e.totals.tax));
    if (!exp.eq(D(e.totals.taxInclusive))) add("gross-total", "high", "Gross total is not net plus VAT", `${m2(e.totals.taxExclusive)} + ${m2(e.totals.tax)} = ${m2(exp)}, but the invoice says ${m2(e.totals.taxInclusive)}.`, m2(exp), m2(e.totals.taxInclusive), D(e.totals.taxInclusive).gt(exp) ? toCents(D(e.totals.taxInclusive).minus(exp)) : 0);
  }
  if (e.totals.taxInclusive !== undefined && e.totals.payable !== undefined) {
    const exp = D(e.totals.taxInclusive).minus(D(e.totals.prepaid));
    if (!exp.eq(D(e.totals.payable))) add("payable", "high", "Amount due is not gross minus prepaid", `${m2(e.totals.taxInclusive)} − ${m2(e.totals.prepaid)} = ${m2(exp)}, but the amount due is ${m2(e.totals.payable)}.`, m2(exp), m2(e.totals.payable), D(e.totals.payable).gt(exp) ? toCents(D(e.totals.payable).minus(exp)) : 0);
  }
  return out;
}

/** The invoice in Overbill's own shape, so a structured file goes through the same audit as a PDF. The amounts are exact: nothing is read from an image. */
export function eInvoiceToExtracted(e: EInvoice): ExtractedInvoice {
  const findings = validateEInvoice(e);
  const rates = [...new Set(e.vat.map((v) => v.rate).filter(Boolean))];
  const net = e.totals.taxExclusive ?? e.totals.lineTotal ?? "0";
  return {
    vendorName: e.seller ?? "", number: e.number ?? "", date: e.issueDate ?? "", dueDate: e.dueDate ?? e.issueDate ?? "", currency: e.currency ?? "EUR",
    lines: e.lines.map((l) => ({ description: l.name || `Line ${l.id}`, quantity: l.quantity, unitPrice: l.unitPrice, total: l.lineTotal, kind: "item" as const, ...(l.vatRate !== undefined ? { taxRate: l.vatRate } : {}) })),
    subtotal: net, discounts: "0.00", fees: "0.00", taxAmount: e.totals.tax ?? "0.00", ...(rates.length === 1 ? { taxRate: rates[0] } : {}),
    total: e.totals.taxInclusive ?? e.totals.payable ?? "0", isCredit: e.isCredit || undefined,
    lowConfidence: [e.seller ? null : "vendorName", e.number ? null : "number", e.issueDate ? null : "date"].filter(Boolean) as ExtractedInvoice["lowConfidence"],
    notes: [`Read from structured ${e.syntax === "UBL" ? "UBL" : "CII"} XML${e.profile === "unknown" ? "" : ` (${e.profile})`}: the amounts are exact, not read from an image.`, ...findings.filter((f) => f.severity !== "low").slice(0, 6).map((f) => `E-invoice check: ${f.title}. ${f.detail}`)],
    method: "text",
    ...(e.paymentTerms ? { paymentTerms: e.paymentTerms } : {}),
    ...((e.payment && (e.payment.iban || e.payment.payee || e.payment.method)) || e.sellerTaxId ? { payDetails: { ...(e.payment?.iban ? { iban: e.payment.iban } : {}), ...(e.payment?.payee ? { payee: e.payment.payee.slice(0, 80) } : {}), ...(e.payment?.method ? { method: e.payment.method } : {}), ...(e.sellerTaxId ? { taxId: e.sellerTaxId } : {}) } } : {}),
  };
}
