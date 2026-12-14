import type { AuditFinding, Invoice, InvoiceLineItem } from "../../types";
import { priorInvoices } from "../history";
import { D, formatMoney, str2 } from "../money";
import { normalizeDescription } from "../normalize";
import { makeFinding, taxFactor, withTax } from "../rules/util";
import type { AuditContext } from "../types";

const UNITS: [RegExp, string, number][] = [
  [/^(h|hr|hrs|hour|hours|uur)$/, "hrs", 1], [/^(min|mins|minute|minutes)$/, "hrs", 1 / 60],
  [/^kwh$/, "kWh", 1], [/^mwh$/, "kWh", 1000],
  [/^gb$/, "GB", 1], [/^tb$/, "GB", 1000], [/^mb$/, "GB", 0.001],
  [/^(session|sessions)$/, "sessions", 1],
];
const SIZE = /(\d+(?:[.,]\d+)?)\s*(hours?|hrs?|h|uur|minutes?|mins?|kwh|mwh|gb|tb|mb|sessions?)\b/i;

/** A pack size written in a description ("Data 50 GB"), converted to one canonical unit. */
export function packSize(description: string): { size: number; unit: string; rest: string } | null {
  const m = SIZE.exec(description);
  if (!m) return null;
  const hit = UNITS.find(([rx]) => rx.test(m[2].toLowerCase()));
  const size = Number(m[1].replace(",", ".")) * (hit?.[2] ?? 0);
  return hit && size > 0 ? { size, unit: hit[1], rest: normalizeDescription(description.replace(m[0], " ")).replace(/\s+/g, " ").trim() } : null;
}

const effective = (l: InvoiceLineItem) => {
  const p = packSize(l.description), qty = Number(l.quantity);
  return p && qty > 0 && D(l.total).gt(0) ? { ...p, units: p.size * qty, rate: Number(l.total) / (p.size * qty) } : null;
};

/** Shrinkflation: the pack got smaller and the price per canonical unit rose by more than 3%. */
const cache = new WeakMap<InvoiceLineItem, ReturnType<typeof effective>>();
const cached = (l: InvoiceLineItem) => { let v = cache.get(l); if (v === undefined) cache.set(l, (v = effective(l))); return v; };

export function shrinkflationFindings(inv: Invoice, ctx: AuditContext): AuditFinding[] {
  if (!inv.lineItems.some(cached)) return [];
  const prior = priorInvoices(inv, ctx).filter((p) => p.currency === inv.currency).sort((a, b) => b.date.localeCompare(a.date));
  const out: AuditFinding[] = [];
  for (const line of inv.lineItems) {
    const now = cached(line);
    if (!now) continue;
    for (const p of prior) {
      const was = p.lineItems.map(cached).find((e) => e && e.unit === now.unit && e.rest === now.rest);
      if (!was) continue;
      if (now.size < was.size && now.rate > was.rate * 1.03) {
        const excess = D(((now.rate - was.rate) * now.units).toFixed(2));
        const rate = (v: number) => `${formatMoney(v.toFixed(2), inv.currency)}/${now.unit}`;
        out.push(makeFinding(inv, {
          ruleId: "price_history", key: `shrink-line-${line.id}`, classification: "REVIEW_NEEDED", severity: "medium",
          title: `Less for your money: "${line.description}"`,
          explanation: `The pack went from ${was.size} to ${now.size} ${now.unit} while the price per ${now.unit} rose from ${rate(was.rate)} to ${rate(now.rate)}.`,
          expected: rate(was.rate), actual: rate(now.rate), difference: formatMoney(str2(excess), inv.currency, { signed: true }),
          evidence: [`Earlier bill ${p.number}: ${was.units} ${was.unit}`, `This bill: ${now.units} ${now.unit}`],
          confidence: "medium", confidenceReason: "Units are read from the line descriptions and converted before comparing.",
          uncertainty: "A different plan or quality level can justify the new rate.", recommendedAction: "Ask why the included amount dropped.",
          amountAtRisk: withTax(excess, taxFactor(inv, line.taxRate)),
        }));
      }
      break;
    }
  }
  return out;
}
