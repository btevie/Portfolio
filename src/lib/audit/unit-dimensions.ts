/**
 * Dimensional check of one line: a quantity counted in one unit, multiplied by a price stated per a different one.
 * Deliberately narrow: only time and energy, and only when the description itself states both units, the stated number is the
 * line's quantity, and the line total really is quantity × unit price.
 */
import type { AuditFinding, Invoice } from "../types";
import { D, formatMoney, str2 } from "./money";
import { makeFinding, taxFactor, withTax } from "./rules/util";

// Minutes per unit for time (a month is 365/12 days), watt-hours per unit for energy.
const COUNTED: Record<string, ["time" | "energy", number]> = {
  day: ["time", 1440], days: ["time", 1440], dagen: ["time", 1440], week: ["time", 10080], weeks: ["time", 10080],
  month: ["time", 43800], months: ["time", 43800], maanden: ["time", 43800], kwh: ["energy", 1000], mwh: ["energy", 1_000_000],
};
const PRICED: Record<string, keyof typeof COUNTED> = {
  "per day": "day", "/day": "day", "p.day": "day", daily: "day", "per week": "week", "/week": "week", weekly: "week",
  "per month": "month", "/month": "month", monthly: "month", "per kwh": "kwh", "/kwh": "kwh", "per mwh": "mwh", "/mwh": "mwh",
};
const COUNT = /(\d+(?:[.,]\d+)?)\s*(days?|dagen|weeks?|months?|maanden|kwh|mwh)\b/gi;
const PRICE = /(?:\bper\s+|\/\s*|\bp\.)(?:day|week|month|kwh|mwh)\b|\b(?:daily|weekly|monthly)\b/gi;

export function unitDimensionFindings(inv: Invoice): AuditFinding[] {
  const out: AuditFinding[] = [];
  for (const line of inv.lineItems) {
    const text = line.description;
    const prices = [...text.matchAll(PRICE)];
    if (prices.length !== 1) continue; // two price bases on one line is ambiguous
    const priced = PRICED[prices[0][0].toLowerCase().replace(/\s+/g, " ").replace("/ ", "/")];
    const qty = D(line.quantity), price = D(line.unitPrice), total = D(line.total);
    if (!priced || qty.lte(1) || total.lte(0)) continue;
    const counted = [...text.matchAll(COUNT)].find((c) => D(c[1].replace(",", ".")).eq(qty));
    if (!counted || qty.times(price).minus(total).abs().gt("0.02")) continue;
    const unit = counted[2].toLowerCase();
    const [dimQ, sizeQ] = COUNTED[unit], [dimP, sizeP] = COUNTED[priced];
    if (dimQ === dimP && sizeQ === sizeP) continue;
    // Only an overcharge has money attached, and only within one dimension can it be converted.
    const converted = dimQ === dimP ? D(str2(qty.times(sizeQ).div(sizeP).times(price))) : null;
    if (converted && converted.gte(total)) continue;
    const excess = converted ? total.minus(converted) : null;
    const m = (v: string) => formatMoney(v, inv.currency);
    out.push(makeFinding(inv, {
      ruleId: "arithmetic", key: `unit-mismatch-${line.id}`, classification: "REVIEW_NEEDED", severity: "medium",
      title: `Units do not match on "${text}"`,
      explanation: `The quantity is ${qty.toString()} ${unit}, but the price is stated per ${priced}. The line multiplies them as if they were the same unit.`,
      expected: converted ? `${m(str2(converted))} (${qty.toString()} ${unit} converted to ${priced}s)` : "Quantity and price in the same unit",
      actual: m(str2(total)),
      difference: excess ? formatMoney(str2(excess), inv.currency, { signed: true }) : "Cannot be converted",
      evidence: [`${qty.toString()} × ${m(str2(price))} = ${m(str2(total))}`, `Units read from the description: "${counted[0]}" and "${prices[0][0].trim()}"`],
      confidence: "medium", confidenceReason: "Both units are read from the line's own description.",
      uncertainty: "The description may be worded loosely while the price is right. Check the tariff sheet.",
      recommendedAction: "Ask the vendor which unit the price applies to and to recalculate this line.",
      amountAtRisk: excess ? withTax(excess, taxFactor(inv, line.taxRate)) : "0.00",
    }));
  }
  return out;
}
