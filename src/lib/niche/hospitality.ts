/**
 * Hospitality sanity checks: a service charge or gratuity billed twice (or on top of "service included"), VAT charged on a voluntary
 * tip, and a VAT rate that does not fit the country and date. Rates change by law, so the table only raises a question; a country's
 * rates can be replaced in the vendor's terms.
 */
import { D } from "../audit/money";
import { isTaxInclusive } from "../audit/rules/util";
import { normalizeDescription } from "../audit/normalize";
import { fromMinor, mulMinor, toMinor } from "../engine/minor";
import type { AuditContext } from "../audit/types";
import type { AuditFinding, Invoice, InvoiceLineItem } from "../types";
import { lineMinor, nicheFinding, positive, show, textOf, type NicheFinding } from "./shared";

const SERVICE = /\b(service (charge|fee)|servicio|bedienung(sgeld)?|servizio|auto[- ]?grat(uity)?|house charge|discretionary service|couvert)\b/i;
const TIP = /\b(gratuity|tips?|trinkgeld|pourboire|propina|mancia|fooi|drinkgeld)\b/i;
const INCLUDED = /\b(service|gratuity|tips?|bedienung|servizio)\s+(is\s+)?(included|inclusive|compris[e]?|inbegrepen|inklusive|incluido|incluso)\b|\b(inkl\.?|incl\.?|incluye|compris)\s*(service|bedienung|bediening|servicio)\b/i;
const TOURIST = /\b(city tax|tourist(ic)? tax|tourism (tax|levy)|kurtaxe|bettensteuer|übernachtungssteuer|taxe de séjour|tasa turística|toeristenbelasting|imposta di soggiorno)\b/i;
const PCT = /(\d{1,2}(?:[.,]\d{1,2})?)\s*%/;

type Kind = "accommodation" | "food" | "drink";
const ACCOM = /\b(room|suite|night|overnight|accommodation|lodging|zimmer|übernachtung|logement|hébergement|alojamiento|logies|camera|pernottamento)\b/i;
const DRINK = /\b(wine|beer|cocktail|spirits?|drinks?|beverages?|champagne|whisk(e)?y|gin|wein|bier|getränke?|vin|bière|cerveza|vino|birra|bar)\b/i;
const FOOD = /\b(dinner|lunch|menu|meal|starter|appetizer|main course|dessert|catering|food|speisen|essen|mittagessen|abendessen|repas|plat|comida|menú|pasto)\b/i;
export const kindOf = (d: string): Kind | null => (TOURIST.test(d) || SERVICE.test(d) || TIP.test(d) ? null : ACCOM.test(d) ? "accommodation" : DRINK.test(d) ? "drink" : FOOD.test(d) ? "food" : null);

interface RateRow { from?: string; to?: string; kind: Kind; rates: string[] }
/** Hospitality VAT rates (percent) by country, date and kind of supply, as of December 2026. A question, never a verdict. */
export const HOSPITALITY_VAT: Record<string, RateRow[]> = {
  DE: [
    { kind: "accommodation", rates: ["7"] }, { kind: "drink", rates: ["19"] },
    { kind: "food", to: "2020-06-30", rates: ["19"] }, { kind: "food", from: "2020-07-01", to: "2020-12-31", rates: ["7"] }, { kind: "food", from: "2021-01-01", to: "2022-06-30", rates: ["19"] },
    { kind: "food", from: "2022-07-01", to: "2023-12-31", rates: ["7"] }, { kind: "food", from: "2024-01-01", to: "2025-12-31", rates: ["19"] }, { kind: "food", from: "2026-01-01", rates: ["7"] },
  ],
  NL: [{ kind: "accommodation", to: "2025-12-31", rates: ["9"] }, { kind: "accommodation", from: "2026-01-01", rates: ["21"] }, { kind: "food", rates: ["9"] }, { kind: "drink", rates: ["9", "21"] }],
  GB: (["accommodation", "food", "drink"] as const).flatMap((kind) => [{ kind, to: "2020-07-14", rates: ["20"] }, { kind, from: "2020-07-15", to: "2021-09-30", rates: ["5"] }, { kind, from: "2021-10-01", to: "2022-03-31", rates: ["12.5"] }, { kind, from: "2022-04-01", rates: ["20"] }]),
  FR: [{ kind: "accommodation", rates: ["10"] }, { kind: "food", rates: ["5.5", "10"] }, { kind: "drink", rates: ["10", "20"] }],
  ES: [{ kind: "accommodation", rates: ["10"] }, { kind: "food", rates: ["10"] }, { kind: "drink", rates: ["10", "21"] }],
  IT: [{ kind: "accommodation", rates: ["10"] }, { kind: "food", rates: ["10"] }, { kind: "drink", rates: ["10", "22"] }],
};

export function allowedRates(country: string, kind: Kind, date: string, override?: RateRow[]): string[] | null {
  const rows = (override?.length ? override : HOSPITALITY_VAT[country.toUpperCase()]) ?? [];
  const hit = rows.filter((r) => r.kind === kind && (!r.from || date >= r.from) && (!r.to || date <= r.to));
  return hit.length ? [...new Set(hit.flatMap((r) => r.rates))] : null;
}

function countryOf(inv: Invoice, ctx: AuditContext): string | undefined {
  const t = ctx.vendor?.contract?.niche?.hospitality?.country;
  if (t) return t.toUpperCase();
  const id = inv.payDetails?.taxId?.slice(0, 2).toUpperCase();
  return id && /^[A-Z]{2}$/.test(id) ? (id === "EL" ? "GR" : id) : undefined;
}

export function hospitalityFindings(inv: Invoice, ctx: AuditContext): AuditFinding[] {
  const out: AuditFinding[] = [];
  const cur = inv.currency, terms = ctx.vendor?.contract?.niche?.hospitality;
  const mk = (f: Omit<NicheFinding, "pack">) => out.push(nicheFinding(inv, { pack: "hospitality", ...f }));
  const pos = inv.lineItems.filter((l) => D(l.total).gt(0));
  const service = pos.filter((l) => SERVICE.test(l.description) && !INCLUDED.test(l.description));
  const tips = pos.filter((l) => TIP.test(l.description) && !SERVICE.test(l.description));
  const sum = (ls: InvoiceLineItem[]) => ls.reduce((a, l) => a + lineMinor(l, cur), BigInt(0));
  const pctOf = (l: InvoiceLineItem) => { const m = PCT.exec(l.description); return m ? m[1].replace(",", ".") : undefined; };
  const covered = new Set<string>();

  // 1. Service charge billed more than once. Same amount, same wording or the same percentage: one outlet, one charge.
  if (service.length > 1) {
    const first = service[0];
    const dup = service.slice(1).filter((l) => lineMinor(l, cur) === lineMinor(first, cur) || normalizeDescription(l.description) === normalizeDescription(first.description) || (pctOf(l) && pctOf(l) === pctOf(first)));
    for (const l of dup) { covered.add(l.id); mk({ ruleId: "duplicate_line", code: "service-twice", lineId: l.id, likely: true, title: `Service charge twice: "${l.description}"`, explanation: `"${first.description}" (${show(lineMinor(first, cur), cur)}) and "${l.description}" (${show(lineMinor(l, cur), cur)}) are the same charge with the same amount, wording or percentage.`, expected: "One service charge", actual: "Two", risk: lineMinor(l, cur), evidence: [`Line "${first.description}": ${first.total}`, `Line "${l.description}": ${l.total}`], confidence: "high", confidenceReason: "Matched on amount, wording or percentage.", uncertainty: "Two outlets (restaurant and spa) can each add a charge.", action: "Ask for the second service charge to be removed and credited." }); }
  }
  // 2. Service charge plus a tip, or a tip line twice.
  if (service.length && tips.length) for (const t of tips) { covered.add(t.id); mk({ ruleId: "duplicate_line", code: "tip-on-service", lineId: t.id, title: `Tip added on top of a service charge: "${t.description}"`, explanation: `The bill already charges "${service[0].description}" (${show(lineMinor(service[0], cur), cur)}) and adds "${t.description}" (${show(lineMinor(t, cur), cur)}) as well. A service charge is the tip.`, expected: "Service charge or tip, not both", actual: "Both", risk: lineMinor(t, cur), evidence: [`Service: "${service[0].description}" ${service[0].total}`, `Tip: "${t.description}" ${t.total}`], confidence: "medium", confidenceReason: "Both kinds of line are on the bill; whether you asked for the extra tip is unknown.", uncertainty: "You may have chosen to leave more.", action: "If you did not ask for it, ask for the tip line to be removed." }); }
  else if (tips.length > 1) for (const t of tips.slice(1)) { covered.add(t.id); mk({ ruleId: "duplicate_line", code: "tip-twice", lineId: t.id, title: `Two tip lines: "${t.description}"`, explanation: `The bill adds a gratuity more than once ("${tips[0].description}" and "${t.description}").`, expected: "One gratuity", actual: `${tips.length} gratuity lines`, risk: lineMinor(t, cur), evidence: tips.map((x) => `Line "${x.description}": ${x.total}`), confidence: "medium", confidenceReason: "More than one gratuity line.", uncertainty: "A separate tip for another table or service would be legitimate.", action: "Ask for the duplicate gratuity to be removed." }); }
  // 3. "Service included" in the bill's own wording, then a service charge anyway.
  const text = textOf(inv);
  if (INCLUDED.test(text)) for (const l of [...service, ...tips]) if (!covered.has(l.id)) { covered.add(l.id); mk({ ruleId: "duplicate_line", code: "service-included", lineId: l.id, likely: true, title: `"${l.description}" charged although service is included`, explanation: "The bill says service is included in the prices, and then adds a charge for it.", expected: "No extra service charge", actual: show(lineMinor(l, cur), cur), risk: lineMinor(l, cur), evidence: [`Line "${l.description}": ${l.total}`, `Wording: ${INCLUDED.exec(text)![0]}`], confidence: "high", confidenceReason: "The bill contradicts itself.", uncertainty: "The note may refer to another outlet or an earlier price list.", action: "Ask for the charge to be removed." }); }
  // 4. A stated percentage that is more than the base allows (the larger of net and tax-inclusive base, so only a clear overcharge is flagged).
  const base = pos.filter((l) => !SERVICE.test(l.description) && !TIP.test(l.description) && !TOURIST.test(l.description) && l.kind === "item");
  if (base.length) for (const l of service) {
    const p = pctOf(l); if (!p || covered.has(l.id)) continue;
    const gross = sum(base) + toMinor(inv.taxAmount, cur), most = mulMinor(fromMinor(gross, cur), D(p).div(100).toFixed(8), cur), billed = lineMinor(l, cur);
    if (billed <= most + BigInt(1)) continue;
    covered.add(l.id);
    mk({ ruleId: "arithmetic", code: "service-pct", lineId: l.id, likely: true, title: `Service charge above ${p}%: "${l.description}"`, explanation: `${p}% of the ${show(gross, cur)} the bill adds up to (with tax) is at most ${show(most, cur)}, but ${show(billed, cur)} is charged.`, expected: show(most, cur), actual: show(billed, cur), risk: billed - most, evidence: [`Line "${l.description}": ${l.total}`, `Base: ${fromMinor(gross, cur)} × ${p}%`], confidence: "high", confidenceReason: "Recalculated from the percentage printed on the line.", uncertainty: "A base that includes other lines not on this bill would raise the allowance.", action: "Ask how the service charge was calculated." });
  }
  // 5. VAT on a voluntary tip or on a tourist tax.
  const tol = D("0.01");
  for (const l of pos) {
    if (!(TIP.test(l.description) && !SERVICE.test(l.description)) && !TOURIST.test(l.description)) continue;
    const rate = l.taxRate ?? inv.taxRate;
    if (!rate || !D(rate).gt(0) || (l.taxRate === undefined && inv.lineItems.some((x) => x.taxRate !== undefined))) continue;
    const incl = isTaxInclusive(inv, tol), billed = lineMinor(l, cur);
    const vat = positive(toMinor(incl ? D(l.total).times(rate).div(D(100).plus(rate)).toFixed(8) : D(l.total).times(rate).div(100).toFixed(8), cur));
    if (vat <= BigInt(0)) continue;
    const tourist = TOURIST.test(l.description);
    mk({ ruleId: "tax", code: tourist ? "vat-on-tax" : "vat-on-tip", lineId: l.id, title: `${rate}% VAT on ${tourist ? "a tourist tax" : "a voluntary tip"}: "${l.description}"`, explanation: tourist ? `A local tourist tax is not a supply by the hotel, yet ${rate}% VAT (${show(vat, cur)}) is charged on it.` : `A voluntary tip is normally outside VAT, yet ${rate}% VAT (${show(vat, cur)}) is charged on ${show(billed, cur)}.`, expected: "No VAT on this line", actual: `${rate}% VAT`, risk: vat, evidence: [`Line "${l.description}": ${l.total} at ${rate}%`], confidence: "medium", confidenceReason: "General VAT treatment; local rules vary.", uncertainty: "In some countries a compulsory service charge is part of the price and carries VAT, which is not the case for a free tip.", action: "Ask which rule makes this line taxable." });
  }
  // 6. A VAT rate that does not fit the country and date.
  const country = countryOf(inv, ctx);
  if (country) {
    const kinds = new Set(base.map((l) => kindOf(l.description)).filter(Boolean));
    for (const l of base) {
      const kind = kindOf(l.description); if (!kind) continue;
      const rate = l.taxRate ?? (kinds.size === 1 ? inv.taxRate : undefined);
      if (!rate || !D(rate).gt(0)) continue;
      const ok = allowedRates(country, kind, inv.date, terms?.vatRates); if (!ok) continue;
      if (ok.some((r) => D(r).eq(rate))) continue;
      const lower = ok.map(D).filter((r) => r.lte(rate)).sort((a, b) => b.cmp(a))[0] ?? ok.map(D).sort((a, b) => a.cmp(b))[0];
      const extra = D(rate).gt(lower) ? positive(toMinor(D(l.total).times(D(rate).minus(lower)).div(100).toFixed(8), cur)) : BigInt(0);
      mk({ ruleId: "tax", code: "vat-rate", lineId: l.id, title: `${rate}% VAT on ${kind} in ${country} on ${inv.date}`, explanation: `${kind[0].toUpperCase()}${kind.slice(1)} in ${country} on ${inv.date} is normally taxed at ${ok.join(" or ")}%, not ${rate}%. ${extra > BigInt(0) ? `At ${lower.toString()}% the VAT would be ${show(extra, cur)} lower.` : ""}`, expected: `${ok.join(" or ")}%`, actual: `${rate}%`, risk: extra, evidence: [`Line "${l.description}": ${l.total} at ${rate}%`, `Rates for ${kind} in ${country} on ${inv.date}: ${ok.join(", ")}%`], confidence: "low", confidenceReason: terms?.vatRates?.length ? "Compared with the rates you entered." : "Compared with a built-in table of rates that change by law.", uncertainty: "Mixed supplies, a package price, a rate change inside the stay or the supply place can all differ. Check the current rate in your vendor's country.", action: "Ask the vendor which rate applies and why." });
    }
  }
  return out;
}
