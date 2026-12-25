/**
 * Recurring utilities: the unit rate against the previous statement. Usage moves every month, so a total can fall while the rate rises.
 * Exact: both rows must multiply out, and the extra cost is this bill's quantity at the two rates in integer minor units.
 */
import { guardRateJump } from "../engine/basis";
import { fromMinor, mulMinor } from "../engine/minor";
import type { AuditFinding, Invoice, InvoiceLineItem } from "../types";
import { priorInvoices } from "./history";
import { D, formatMoney } from "./money";
import { rowCheck } from "./row-verify";
import { makeFinding, taxFactor, withTax } from "./rules/util";
import { serviceKey } from "./tactics/util";
import type { AuditContext } from "./types";

const USAGE = /\b(kwh|mwh|gj|therms?|ccf|gallons?)\b|\bm(3|³)(?![\p{L}\p{N}])/iu;

/** Without the amount used, which is different every month: "Electricity 312 kWh" and "Electricity 200 kWh" are one service. */
const bare = (description: string) => description.replace(/\d[\d.,]*\s*(?=(?:kwh|mwh|gj|therms?|ccf|gallons?|m3|m³)(?![\p{L}\p{N}]))/giu, "");

const SINGLES = new WeakMap<Invoice, Map<string, InvoiceLineItem | null>>();
/** The one item line for each service; a service billed on several lines (tiers) has no single rate to compare. Kept per bill: later bills all ask. */
function single(inv: Invoice): Map<string, InvoiceLineItem | null> {
  let out = SINGLES.get(inv);
  if (out) return out;
  out = new Map();
  for (const l of inv.lineItems) {
    if (l.kind !== "item") continue;
    const k = serviceKey(bare(l.description));
    out.set(k, out.has(k) ? null : l);
  }
  SINGLES.set(inv, out);
  return out;
}

export function unitDeltaFindings(inv: Invoice, ctx: AuditContext): AuditFinding[] {
  if (inv.isCredit) return [];
  const metered = ctx.vendor?.billing === "variable", out: AuditFinding[] = [];
  const eligible = inv.lineItems.filter((l) => l.kind === "item" && D(l.quantity).gt(0) && (USAGE.test(l.description) || (metered && !D(l.quantity).eq(1))));
  if (!eligible.length) return [];
  const prior = priorInvoices(inv, ctx).filter((p) => !p.isCredit && p.currency === inv.currency);
  if (!prior.length) return [];
  const money = (v: string) => formatMoney(v, inv.currency);
  for (const [key, l] of single(inv)) {
    if (!l || key.length < 3 || !eligible.includes(l)) continue;
    let hit: Invoice | undefined;
    for (let n = prior.length - 1; n >= 0 && !hit; n--) if (single(prior[n]).has(key)) hit = prior[n];
    const was = hit && single(hit).get(key);
    if (!hit || !was || !D(l.unitPrice).gt(D(was.unitPrice)) || !rowCheck(l, inv.currency).ok || !rowCheck(was, inv.currency).ok) continue;
    if (!guardRateJump({ description: bare(was.description), currency: inv.currency }, { description: bare(l.description), currency: inv.currency }).allow) continue;
    const extra = mulMinor(l.quantity, l.unitPrice, inv.currency) - mulMinor(l.quantity, was.unitPrice, inv.currency);
    if (extra <= BigInt(0)) continue;
    const gap = fromMinor(extra, inv.currency);
    out.push(makeFinding(inv, {
      ruleId: "price_history", key: `unit-delta-${l.id}`, classification: "REVIEW_NEEDED", severity: "low",
      title: `Unit rate up since the last statement: "${l.description}"`,
      explanation: `The rate was ${was.unitPrice} on ${hit.number} and is ${l.unitPrice} now. At this bill's quantity of ${l.quantity} that is ${money(gap)} more.`,
      expected: `${was.unitPrice} per unit`, actual: `${l.unitPrice} per unit`, difference: money(gap),
      evidence: [`Previous (${hit.number}): ${was.quantity} × ${was.unitPrice} = ${was.total}`, `This bill: ${l.quantity} × ${l.unitPrice} = ${l.total}`],
      confidence: "medium", confidenceReason: "Both rates are printed on your own statements and both rows multiply out.",
      uncertainty: "A new tariff period, indexation or a change in levies may allow the new rate.",
      recommendedAction: "Check the tariff you agreed, and ask which notice announced the new rate.",
      amountAtRisk: withTax(D(gap), taxFactor(inv, l.taxRate)),
    }));
  }
  return out;
}
