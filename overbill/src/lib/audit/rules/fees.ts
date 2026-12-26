import type { AuditFinding } from "../../types";
import { feeRuleFor, windowLabel } from "../clauses";
import { detectBillingTraps } from "../billing-traps";
import { earlierSameVendor, priorInvoices } from "../history";
import { isVerified } from "../verified";
import { isSummaryOnly } from "../input-detail";
import { D, formatMoney } from "../money";
import { normalizeDescription } from "../normalize";
import type { Rule } from "../types";
import { makeFinding, taxFactor, withTax } from "./util";

const FEE_WORDS = /\b(fee|surcharge|admin|administration|handling|penalty|late charge|service charge)\b/;

export const unexpectedFeeRule: Rule = (inv, ctx) => {
  const prior = priorInvoices(inv, ctx).filter((p) => !isSummaryOnly(p)); // a total-only bill says nothing about which fees were on it
  // A fee printed on a held bill was still printed: its wording counts as seen, so it is not called new.
  const held = earlierSameVendor(inv, ctx, true).filter((p) => !isVerified(p));
  const known = new Set([...prior, ...held].flatMap((p) => p.lineItems.map((l) => normalizeDescription(l.description))));
  const out: AuditFinding[] = [];
  const feeShareBase = D(inv.subtotal).plus(D(inv.fees));
  const m = (v: string) => formatMoney(v, inv.currency);

  for (const line of inv.lineItems) {
    if (D(line.total).lte(0)) continue;
    const desc = normalizeDescription(line.description);

    // What the person's agreement says about this fee comes before any pattern guess.
    const rule = feeRuleFor(ctx.vendor?.contract?.feeRules, line.description, inv.currency, inv.date);
    if (rule) {
      const max = rule.allowed ? rule.maxAmount : "0";
      const over = max === undefined ? D(0) : D(line.total).minus(D(max));
      if (over.lte(0)) continue;
      out.push(makeFinding(inv, {
        ruleId: "unexpected_fee", key: `rule-${rule.id}-${line.id}`, classification: "LIKELY_ERROR", severity: "medium",
        title: `${rule.allowed ? "Fee above what you agreed" : "Fee your agreement does not allow"}: "${line.description}"`,
        explanation: `You recorded that “${rule.match}” is ${rule.allowed ? `allowed up to ${m(max!)}` : "not allowed"}. This line charges ${m(line.total)}.`,
        expected: m(max!), actual: m(line.total), difference: formatMoney(over, inv.currency, { signed: true }),
        evidence: [`Fee rule (entered by you): “${rule.match}” ${rule.allowed ? `up to ${max}` : "not allowed"}, ${windowLabel(rule)}`, `Line "${line.description}": ${line.total}, bill dated ${inv.date}`],
        confidence: "high", confidenceReason: "A rule you supplied is compared directly with the fee on the bill.",
        uncertainty: "This depends on the rule you entered still being current.",
        recommendedAction: "Send the vendor the clause and ask for a credit.",
        amountAtRisk: withTax(over, taxFactor(inv, line.taxRate)),
      }));
      continue;
    }

    // 1. Check known Dutch/EU/SaaS billing traps (works even on the first invoice!)
    const traps = detectBillingTraps(line.description);
    for (const trap of traps) {
      const uncertainty =
          trap.code === "ERR_PREMATURE_COLLECTION"
            ? "This charge may be valid if you already received a compliant 14-day written reminder (14-dagenbrief) and missed the payment deadline."
            : trap.code === "ERR_WEEE_DISPOSAL_FEE"
              ? "This charge may be valid if it covers specialized commercial installation or transport beyond statutory 1-for-1 WEEE take-back."
              : trap.code === "ERR_HEALTHCARE_TARIFF_UNBUNDLED"
                ? "This charge may be valid if a distinct, separately billable NZa procedure code was performed and documented."
                : "This charge may be valid if you explicitly opted into the add-on or agreed to it in your contract.";
      out.push(makeFinding(inv, {
        ruleId: "unexpected_fee",
        key: `trap-${trap.code}-${line.id}`,
        classification: "REVIEW_NEEDED",
        severity: trap.confidence === "high" ? "medium" : "low",
        title: `${trap.label}: "${line.description}"`,
        explanation: `${trap.reason} (${m(line.total)} billed on this line).`,
        expected: `${m("0")} (verify whether optional or non-compliant)`,
        actual: m(line.total),
        difference: formatMoney(line.total, inv.currency, { signed: true }),
        evidence: [
          `Category: ${trap.category} (${trap.code})`,
          `Line "${line.description}": ${m(line.total)}`,
        ],
        confidence: trap.confidence,
        confidenceReason: `Matched common billing-trap pattern (${trap.category}) on the line description.`,
        uncertainty,
        recommendedAction: trap.action,
        amountAtRisk: withTax(D(line.total), taxFactor(inv, line.taxRate)),
      }));
    }

    // 2. Existing check: new fee line not seen on earlier invoices from this vendor
    if (prior.length === 0 || traps.length > 0) continue;
    const feeLike = line.kind === "fee" || FEE_WORDS.test(desc);
    if (!feeLike || known.has(desc)) continue;
    const share = feeShareBase.isZero() ? D(0) : D(line.total).div(feeShareBase);
    out.push(makeFinding(inv, {
      ruleId: "unexpected_fee",
      key: `${encodeURIComponent(desc).slice(0, 40)}-${line.id}`,
      classification: "REVIEW_NEEDED",
      severity: share.gte("0.05") ? "medium" : "low",
      title: `New fee that wasn't on earlier invoices: "${line.description}"`,
      explanation: `${inv.vendorName} added a ${m(line.total)} charge labelled "${line.description}". None of the ${prior.length} earlier invoices from this vendor include it.`,
      expected: `${m("0")} (no such fee previously)`,
      actual: m(line.total),
      difference: formatMoney(line.total, inv.currency, { signed: true }),
      evidence: [
        `New line: ${line.description}: ${line.total}`,
        `Not present on ${prior.length} earlier invoices (${prior[0].date} to ${prior[prior.length - 1].date})`,
        `Fee is ${share.times(100).toDecimalPlaces(1).toString()}% of subtotal plus stated fees`,
      ],
      confidence: "medium",
      confidenceReason: "It's certain the line is new; it's not certain it is unjustified.",
      uncertainty: "A new fee may be permitted by your agreement, linked to a service you requested, or announced in a notice you didn't see.",
      recommendedAction: "Ask what the fee covers and where it's authorised in your agreement or terms.",
      amountAtRisk: withTax(D(line.total), taxFactor(inv, line.taxRate)),
    }));
  }
  return out;
};
