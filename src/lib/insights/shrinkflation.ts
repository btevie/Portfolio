import { priorInvoices } from "../audit/history";
import { D, Decimal, formatMoney, str2 } from "../audit/money";
import { normalizeDescription } from "../audit/normalize";
import { makeFinding, taxFactor, withTax } from "../audit/rules/util";
import type { AuditContext } from "../audit/types";
import type { AuditFinding, Invoice } from "../types";

/** Canonical base unit and multiplier for each unit word. */
const UNITS: Record<string, [string, number]> = {
  mb: ["GB", 0.001], gb: ["GB", 1], tb: ["GB", 1000],
  min: ["min", 1], mins: ["min", 1], minutes: ["min", 1], h: ["min", 60], hr: ["min", 60], hrs: ["min", 60], hours: ["min", 60],
  wh: ["kWh", 0.001], kwh: ["kWh", 1], mwh: ["kWh", 1000],
  g: ["g", 1], kg: ["g", 1000], ml: ["ml", 1], l: ["ml", 1000],
  sessions: ["session", 1], session: ["session", 1], boxes: ["box", 1], box: ["box", 1], seats: ["seat", 1], seat: ["seat", 1], users: ["user", 1], user: ["user", 1], sms: ["SMS", 1],
};
const SIZE = new RegExp(`(?<![\\w.,])(\\d+(?:[.,]\\d+)?)\\s*(${Object.keys(UNITS).sort((a, b) => b.length - a.length).join("|")})(?![\\w/])`, "i");

export function packSize(description: string): { stem: string; unit: string; size: Decimal } | null {
  const m = SIZE.exec(description);
  if (!m) return null;
  const [unit, k] = UNITS[m[2].toLowerCase()];
  const size = D(m[1].replace(",", ".")).times(k);
  if (size.lte(0)) return null;
  return { stem: normalizeDescription(description.replace(m[0], " ")), unit, size };
}

/** The included amount shrank while the price per base unit rose by more than 3%. */
export function shrinkflationFindings(inv: Invoice, ctx: AuditContext): AuditFinding[] {
  const prior = priorInvoices(inv, ctx).reverse();
  const out: AuditFinding[] = [];
  for (const line of inv.lineItems) {
    const now = packSize(line.description);
    if (!now || now.stem.length < 3 || D(line.unitPrice).lte(0) || D(line.quantity).lte(0)) continue;
    let before: { price: Decimal; size: Decimal; quantity: string; number: string; text: string } | null = null;
    for (const p of prior) {
      for (const l of p.lineItems) {
        const s = packSize(l.description);
        if (!before && s && s.stem === now.stem && s.unit === now.unit && D(l.unitPrice).gt(0)) before = { price: D(l.unitPrice), size: s.size, quantity: l.quantity, number: p.number, text: l.description };
      }
      if (before) break;
    }
    if (!before || !now.size.lt(before.size)) continue;
    // 1 x 20 GB sold as 2 x 10 GB includes just as much, so nothing shrank.
    if (!D(line.quantity).times(now.size).lt(D(before.quantity).times(before.size))) continue;
    const oldRate = before.price.div(before.size), newRate = D(line.unitPrice).div(now.size);
    if (newRate.lte(oldRate.times("1.03"))) continue;
    const extra = newRate.minus(oldRate).times(now.size).times(D(line.quantity));
    const rise = newRate.div(oldRate).minus(1).times(100).toFixed(1);
    const m = (v: Decimal) => formatMoney(str2(v), inv.currency);
    const rate = (v: Decimal) => `${inv.currency} ${v.toSignificantDigits(4).toString()} per ${now.unit}`;
    out.push(makeFinding(inv, {
      ruleId: "price_history", key: `shrink-${line.id}`, classification: "REVIEW_NEEDED", severity: extra.gte(50) ? "medium" : "low",
      title: `Less included for the money: +${rise}% per ${now.unit} on "${line.description}"`,
      explanation: `The included amount went from ${before.size.toString()} to ${now.size.toString()} ${now.unit} while the price went from ${m(before.price)} to ${m(D(line.unitPrice))}. Per ${now.unit} that is ${rise}% more.`,
      expected: rate(oldRate), actual: rate(newRate), difference: `+${m(extra)}`,
      evidence: [`Previous (${before.number}): "${before.text}" at ${m(before.price)}`, `Current (${inv.number}): "${line.description}" at ${m(D(line.unitPrice))}`],
      confidence: "medium", confidenceReason: "Compares the size written in the line description across your own invoices.",
      uncertainty: "You may have chosen a smaller plan or pack, where a higher unit price is normal.",
      recommendedAction: "Ask whether the included amount was reduced and whether that change was agreed.",
      amountAtRisk: withTax(extra, taxFactor(inv, line.taxRate)),
    }));
  }
  return out;
}
