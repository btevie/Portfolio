import { D, Decimal, formatMoney, str2 } from "./money";
import { isTaxInclusive } from "./rules/util";
import type { Invoice, InvoiceLineItem } from "../types";

/** Usual VAT rates (percent) by country: standard first. Rates change and special schemes exist, so a rate outside this list is a question, not a verdict. */
export const COUNTRY_RATES: Record<string, { standard: string; reduced: string[] }> = {
  DE: { standard: "19", reduced: ["7"] }, NL: { standard: "21", reduced: ["9"] }, FR: { standard: "20", reduced: ["10", "5.5", "2.1"] }, AT: { standard: "20", reduced: ["13", "10"] },
  BE: { standard: "21", reduced: ["12", "6"] }, IT: { standard: "22", reduced: ["10", "5", "4"] }, ES: { standard: "21", reduced: ["10", "4"] }, IE: { standard: "23", reduced: ["13.5", "9", "4.8"] },
  PL: { standard: "23", reduced: ["8", "5"] }, PT: { standard: "23", reduced: ["13", "6"] }, LU: { standard: "17", reduced: ["14", "8", "3"] }, SE: { standard: "25", reduced: ["12", "6"] },
  DK: { standard: "25", reduced: [] }, FI: { standard: "25.5", reduced: ["14", "10"] }, CZ: { standard: "21", reduced: ["12"] }, GB: { standard: "20", reduced: ["5"] },
};
/** The month this table was last checked. Older than a year, the UI says so and asks you to confirm the rates. */
export const RATES_AS_OF = "2026-12";
export const ratesStale = (today: string): boolean => { const [y, m] = RATES_AS_OF.split("-").map(Number); const [ty, tm] = today.split("-").map(Number); return (ty - y) * 12 + (tm - m) > 12; };
export const EU = new Set(["DE", "NL", "FR", "AT", "BE", "IT", "ES", "IE", "PL", "PT", "LU", "SE", "DK", "FI", "CZ"]);

/** Format check per country. A match means "shaped like a VAT ID", never "registered": that needs the VIES service. */
const VAT_ID: Record<string, RegExp> = {
  DE: /^DE\d{9}$/, NL: /^NL\d{9}B\d{2}$/, FR: /^FR[0-9A-Z]{2}\d{9}$/, AT: /^ATU\d{8}$/, BE: /^BE[01]\d{9}$/, IT: /^IT\d{11}$/, ES: /^ES[A-Z0-9]\d{7}[A-Z0-9]$/, IE: /^IE\d[A-Z0-9+*]\d{5}[A-Z]{1,2}$/,
  PL: /^PL\d{10}$/, PT: /^PT\d{9}$/, LU: /^LU\d{8}$/, SE: /^SE\d{12}$/, DK: /^DK\d{8}$/, FI: /^FI\d{8}$/, CZ: /^CZ\d{8,10}$/,
};
export const normalizeVatId = (s: string) => s.replace(/[\s.\-]/g, "").toUpperCase();
export function vatIdCountry(id: string): string | null { const n = normalizeVatId(id); const c = n.slice(0, 2); return VAT_ID[c]?.test(n) ? c : null; }

const NON_TAXABLE = /\b(deposit|borg|waarborgsom|disbursements?|verschotten|pass[- ]?through|doorbelast\w*|court fees?|griffierecht|leges|government fee|statutory fee|stamp duty|late[- ]payment interest|interest|rente|damages|schadevergoeding|compensation payment|refundable)\b/i;
const REVERSE_WORDS = /\b(reverse[- ]charge|btw verlegd|verlegd|autoliquidation|steuerschuldnerschaft|intra[- ]?community|intracommunautair|art(?:icle|\.)?\s*196)\b/i;

export interface VatContext {
  /** Where the vendor is established (ISO code). */
  supplierCountry: string;
  /** Your side: set a VAT ID and the bill is treated as business-to-business. */
  buyerCountry?: string;
  buyerVatId?: string;
  /** Goods or services. Reverse charge for a cross-border business sale works the same way for both in the EU, with different place-of-supply details. */
  supply?: "services" | "goods";
  /** Rates (percent) you confirmed for the vendor's country. They replace the built-in table, so a rate change never waits for an update. */
  rateOverride?: string[];
}

export interface VatFinding {
  id: string;
  code: "rate-unusual" | "reverse-charge-missing" | "reverse-charge-unbacked" | "vat-on-non-taxable" | "vat-id-format";
  severity: "low" | "medium" | "high";
  title: string;
  detail: string;
  /** VAT you should not have been charged, in cents. */
  atRiskCents: number;
  lineIds: string[];
}

const cents = (d: Decimal) => d.times(100).toDecimalPlaces(0, Decimal.ROUND_HALF_UP).toNumber();
const rateOf = (inv: Invoice, l: InvoiceLineItem) => (l.taxRate ?? inv.taxRate);
const known = (country: string, rate: string, override?: string[]) => { const r = COUNTRY_RATES[country]; const list = override?.length ? override : r ? [r.standard, ...r.reduced] : null; return !list || [...list, "0"].some((x) => D(x).eq(D(rate))); };

/** VAT on one line, exact: tax-inclusive bills split the gross, tax-exclusive bills add on top. */
function lineVat(inv: Invoice, l: InvoiceLineItem): Decimal {
  const r = rateOf(inv, l);
  if (r === undefined || D(r).lte(0)) return D(0);
  const gross = D(l.total);
  return isTaxInclusive(inv, D("0.01")) ? gross.minus(gross.div(D(1).plus(D(r).div(100)))) : gross.times(D(r)).div(100);
}

export function auditVat(inv: Invoice, ctx: VatContext): VatFinding[] {
  if (inv.isCredit) return [];
  const out: VatFinding[] = [];
  const money = (c: number) => formatMoney(str2(D(c).div(100)), inv.currency);
  const sc = ctx.supplierCountry.toUpperCase(), bc = ctx.buyerCountry?.toUpperCase();
  const buyerId = ctx.buyerVatId ? normalizeVatId(ctx.buyerVatId) : undefined;

  if (buyerId && !vatIdCountry(buyerId)) out.push({ id: "vat-id-format", code: "vat-id-format", severity: "low", title: "Your VAT ID does not look valid", detail: `"${ctx.buyerVatId}" is not shaped like an EU VAT number, so it cannot support a reverse-charge claim. Check it with the national tax office or VIES.`, atRiskCents: 0, lineIds: [] });
  const idOk = buyerId ? vatIdCountry(buyerId) !== null : false;
  const crossBorderB2B = idOk && !!bc && bc !== sc && EU.has(sc) && EU.has(bc) && vatIdCountry(buyerId!) === bc;
  const totalVat = cents(D(inv.taxAmount));
  const text = `${inv.lineItems.map((l) => l.description).join(" ")} ${(inv.readNotes ?? []).join(" ")}`;

  if (crossBorderB2B && totalVat > 0 && !REVERSE_WORDS.test(text)) {
    out.push({ id: "reverse-charge-missing", code: "reverse-charge-missing", severity: "high", title: "VAT charged on a cross-border business sale", detail: `${sc} supplier, ${bc} business customer with a VAT ID (${buyerId}). The VAT is normally accounted for by the customer (reverse charge), so the bill should show 0% and the wording "reverse charge". ${money(totalVat)} of VAT was charged.`, atRiskCents: totalVat, lineIds: inv.lineItems.map((l) => l.id) });
  } else if (!idOk && REVERSE_WORDS.test(text) && totalVat === 0 && EU.has(sc)) {
    out.push({ id: "reverse-charge-unbacked", code: "reverse-charge-unbacked", severity: "low", title: "Reverse charge claimed, but no valid VAT ID of yours is on record", detail: "The vendor applied reverse charge without a VAT ID from you that Overbill can see. If you have one, make sure the vendor has it, or you may be asked to pay the VAT later.", atRiskCents: 0, lineIds: [] });
  }

  const taxable = inv.lineItems.filter((l) => D(l.total).gt(0));
  const nt = taxable.filter((l) => NON_TAXABLE.test(l.description) && D(rateOf(inv, l) ?? 0).gt(0));
  if (nt.length) {
    const c = nt.reduce((a, l) => a + cents(lineVat(inv, l)), 0);
    if (c > 0) out.push({ id: "vat-on-non-taxable", code: "vat-on-non-taxable", severity: "medium", title: `VAT on ${nt.length === 1 ? "a charge" : `${nt.length} charges`} that is usually outside VAT`, detail: `${nt.map((l) => `"${l.description}"`).join(", ")}: deposits, pass-through costs, government fees, interest and damages are normally not subject to VAT. ${money(c)} of VAT was charged on them. There are exceptions (for example a fee for a service), so ask the vendor to explain.`, atRiskCents: c, lineIds: nt.map((l) => l.id) });
  }

  if ((COUNTRY_RATES[sc] || ctx.rateOverride?.length) && !(crossBorderB2B && totalVat === 0)) {
    const odd = taxable.filter((l) => { const r = rateOf(inv, l); return r !== undefined && D(r).gt(0) && !known(sc, r, ctx.rateOverride); });
    for (const l of odd) out.push({ id: `rate-unusual-${l.id}`, code: "rate-unusual", severity: "medium", title: `${rateOf(inv, l)}% is not a usual ${sc} rate`, detail: `"${l.description}" uses ${rateOf(inv, l)}%. ${ctx.rateOverride?.length ? "Rates you confirmed" : "Usual rates"} for ${sc}: ${(ctx.rateOverride?.length ? ctx.rateOverride : [COUNTRY_RATES[sc].standard, ...COUNTRY_RATES[sc].reduced]).join("%, ")}%. ${ctx.rateOverride?.length ? "" : "Rates change and special schemes exist, so this is a question."}`, atRiskCents: 0, lineIds: [l.id] });
  }
  return out;
}

export interface CorrectionRequest { subject: string; body: string; creditCents: number }

/** A formal request for a corrected invoice and a VAT credit note. It states facts and amounts; it does not threaten or cite more than it needs to. */
export function buildVatCorrectionRequest(inv: Invoice, findings: VatFinding[], who: { sender: string; buyerVatId?: string; buyerCountry?: string; supplierCountry: string }): CorrectionRequest | { error: string } {
  const f = findings.filter((x) => x.atRiskCents > 0);
  if (!f.length) return { error: "No VAT amount to correct on this bill." };
  const credit = f.reduce((a, x) => a + x.atRiskCents, 0);
  const m = (c: number) => formatMoney(str2(D(c).div(100)), inv.currency);
  const ref = `invoice ${inv.number} dated ${inv.date}`;
  const reverse = f.some((x) => x.code === "reverse-charge-missing");
  const items = f.map((x, i) => `${i + 1}. ${x.title}: ${m(x.atRiskCents)}.\n   ${x.detail}`).join("\n");
  const body = [
    `Dear ${inv.vendorName} billing team,`,
    `I am writing about ${ref}, total ${formatMoney(inv.total, inv.currency)}, which includes VAT of ${formatMoney(inv.taxAmount, inv.currency)}.`,
    `I believe the VAT on this invoice is wrong:\n${items}`,
    reverse ? `My VAT identification number is ${who.buyerVatId ? normalizeVatId(who.buyerVatId) : "[your VAT ID]"} (${who.buyerCountry ?? "[country]"}). For a business-to-business supply from ${who.supplierCountry} to ${who.buyerCountry ?? "my country"}, the customer normally accounts for the VAT (reverse charge, article 196 of Directive 2006/112/EC where it applies), and the invoice should say so.` : "Please check the VAT treatment against the rules that apply to these charges.",
    `I ask you to:\n1. Issue a credit note for the VAT of ${m(credit)}, referring to ${ref}.\n2. Issue a corrected invoice${reverse ? " at 0% VAT with the words \"reverse charge\" and both VAT numbers" : " with the right VAT treatment"}.\n3. Confirm the corrected amount due. I will pay the net amount that is correct and I am not withholding anything I owe.`,
    "If you think the VAT was right, please send the legal basis and the tax category you used for each line.",
    `Kind regards,\n${who.sender || "[your name]"}`,
  ].join("\n\n");
  return { subject: `Corrected invoice and VAT credit note request: ${inv.number}`, body, creditCents: credit };
}
