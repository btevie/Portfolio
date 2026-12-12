import type { AuditFinding, Invoice } from "../types";
import { fourWay } from "../engine/residuals";
import { formatMoney } from "./money";
import { makeFinding } from "./rules/util";

/** One bill whose small line differences all lean the same way, beyond chance. The cross-bill check needs history; this one needs only the bill. Review, never a claim of error. */
export function invoiceBiasFindings(inv: Invoice): AuditFinding[] {
  if (inv.isCredit) return [];
  const f = fourWay(inv);
  if (!f || f.line.cause !== "systematic_bias") return [];
  const d = f.line.drift, dir = Number(d.net) > 0 ? "above" : "below", m = (v: string) => formatMoney(v, inv.currency, { signed: true });
  return [makeFinding(inv, {
    ruleId: "arithmetic", key: "line-drift-bias", classification: "REVIEW_NEEDED", severity: "low",
    title: `Line totals lean ${dir} their own price × quantity (${Math.max(d.up, d.down)} of ${d.up + d.down} lines)`,
    explanation: `${d.up + d.down} line totals differ from quantity × unit price by one minor unit, and ${Math.max(d.up, d.down)} of them go the same way (one-sided p = ${d.p.toFixed(4)}). Together that is ${m(d.net)}.`,
    expected: "Rounding that goes up and down about equally", actual: `${d.up} up, ${d.down} down`, difference: m(d.net),
    evidence: [`Lines ${dir} their computed amount: ${Math.max(d.up, d.down)} of ${d.up + d.down}`, `Net drift: ${m(d.net)}`],
    confidence: "medium", confidenceReason: "Exact one-sided binomial test on integer minor-unit differences, from this bill alone.",
    uncertainty: "Some systems round every line up on purpose.", recommendedAction: "Ask the vendor how line amounts are rounded.",
    amountAtRisk: Number(d.net) > 0 ? d.net.replace("-", "") : "0.00",
  })];
}
