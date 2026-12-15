import { quantOf } from "../quant-config";
import type { AuditFinding, Invoice } from "../../types";
import { earlierSameVendor } from "../history";
import { D, Decimal, formatMoney, round2, str2 } from "../money";
import { roundingAllowance, taxFactor, withTax } from "../rules/util";
import type { AuditContext } from "../types";
import { daysInMonth, isoOf, parsePeriod, serviceIndex, serviceKey, tactic } from "./util";
import { PRORATE } from "./rates";

/** A period shorter than this share of the month counts as a part period. */
const PART = 0.9;
/** Reference-rate markup (percent) above which a conversion is worth a look, and above which it is clearly high. */
export const FX_MARKUP = { review: 1, high: 3 } as const;
/** Share of the net bill a separate conversion fee may take before it is flagged (an assumption, stated in the finding). */
export const FX_FEE_ALLOWANCE_PCT = 2;
const FX_WORDS = /\b(fx|forex|foreign (exchange|currency)|currency (conversion|exchange|fee)|conversion (fee|charge)|exchange (rate )?(fee|charge|margin)|valuta\w*|wisselkoers\w*)\b/i;

/** Two edge cases the other detectors leave open: a part period billed at the full price, and an inflated currency conversion. */
export function edgeFindings(inv: Invoice, ctx: AuditContext): AuditFinding[] {
  if (inv.isCredit) return [];
  return [...unproratedPartial(inv, ctx), ...fxMarkup(inv)];
}

/**
 * A line that prints a service period shorter than a month, with no proration wording, charged at the same price as a full
 * cycle on an earlier bill. Expected = full price × (days used / days in the cycle), whichever of the calendar month or 30
 * days is kinder to the vendor, the same convention as the labelled proration check.
 */
function unproratedPartial(inv: Invoice, ctx: AuditContext): AuditFinding[] {
  const out: AuditFinding[] = [];
  const m = (v: Decimal.Value) => formatMoney(v, inv.currency);
  const tol = roundingAllowance(ctx.config.roundingTolerance, inv.currency, 1, quantOf(ctx.config).slackMinor);
  const earlier = earlierSameVendor(inv, ctx).filter((p) => !p.isCredit).reverse(); // newest first
  for (const l of inv.lineItems) {
    if (l.kind !== "item" || PRORATE.test(l.description) || !D(l.quantity).gt(0) || !D(l.total).gt(0)) continue;
    const p = parsePeriod(l.description);
    if (!p) continue;
    const dim = daysInMonth(p.start);
    if (p.days >= dim * PART || p.days < 1) continue;
    // The newest earlier line for the same service that was itself a whole cycle (no period, or one of at least 90% of a month).
    let full: { unit: Decimal; number: string } | null = null;
    for (const e of earlier) {
      const x = serviceIndex(e, PRORATE).get(serviceKey(l.description));
      if (!x) continue;
      const ep = parsePeriod(x.description);
      if (ep && ep.days < daysInMonth(ep.start) * PART) continue;
      full = { unit: D(x.total).div(D(x.quantity)), number: e.number };
      break;
    }
    if (!full) continue;
    const q = D(l.quantity), fullTotal = full.unit.times(q), billed = D(l.total);
    // Only a charge that is the full price (within 3%) is "unprorated"; a different plan or a discount is another story.
    if (billed.lt(fullTotal.times("0.97"))) continue;
    const divisor = Math.min(dim, 30); // the kinder of the calendar month and 30 days
    const share = D(p.days).div(divisor).clamp(0, 1);
    const expected = round2(fullTotal.times(share));
    const extra = billed.minus(expected);
    if (extra.lte(tol.plus(fullTotal.times("0.005")))) continue;
    out.push(tactic(inv, {
      ruleId: "price_history", key: `partial-period-${l.id}`, confidence: "medium",
      title: `Part period billed at the full price: "${l.description}"`,
      explanation: `${p.days} of ${divisor} days (${isoOf(p.start)} to ${isoOf(p.end)}) is ${share.times(100).toFixed(1)}% of a cycle, so the most it should cost is ${m(expected)}. The line charges ${m(billed)}, the same as a whole cycle.`,
      expected: m(expected), actual: m(billed),
      evidence: [`Period ${isoOf(p.start)} to ${isoOf(p.end)}: ${p.days} days`, `Whole-cycle price ${m(str2(fullTotal))} on bill ${full.number}`, `Formula: ${m(str2(fullTotal))} × ${p.days}/${divisor} = ${m(expected)}`],
      why: "The line prints a part period but costs what a whole cycle cost, with no proration noted.",
      uncertainty: "A minimum charge, a setup fee or a plan change inside the line could explain a full price.",
      action: "Ask for the charge worked out day by day, or for the term that sets a minimum.",
      amount: withTax(extra, taxFactor(inv, l.taxRate)),
    }));
  }
  return out;
}

/**
 * The vendor priced in another currency. Compares the rate it applied with the reference rate the person entered (one pair
 * only), and looks for a separate conversion fee that is large against the bill. Money stays in the bill's currency; the
 * vendor's own amount is only ever shown in its own currency.
 */
function fxMarkup(inv: Invoice): AuditFinding[] {
  const out: AuditFinding[] = [];
  const m = (v: Decimal.Value) => formatMoney(v, inv.currency);
  const c = inv.fxCharged;
  if (c && c.from !== inv.currency && c.refRate && D(c.refRate).gt(0) && D(c.rate).gt(0)) {
    const applied = round2(D(c.amount).times(D(c.rate))), fair = round2(D(c.amount).times(D(c.refRate)));
    const markup = D(c.rate).div(D(c.refRate)).minus(1).times(100);
    const extra = applied.minus(fair);
    if (markup.gt(FX_MARKUP.review) && extra.gt(0)) {
      const high = markup.gt(FX_MARKUP.high);
      out.push(tactic(inv, {
        ruleId: "price_history", key: "fx-markup", confidence: "medium", severity: high ? "high" : "medium",
        title: `Currency conversion is ${markup.toFixed(2)}% above the reference rate`,
        explanation: `${formatMoney(c.amount, c.from)} converted at ${c.rate} gives ${m(applied)}. At the reference rate ${c.refRate}${c.refDate ? ` (${c.refDate})` : ""} it is ${m(fair)}.`,
        expected: m(fair), actual: m(applied),
        evidence: [`Vendor price: ${formatMoney(c.amount, c.from)} (${c.from} only, never added to ${inv.currency} totals)`, `Applied ${c.rate} against reference ${c.refRate}: ${markup.toFixed(2)}% markup`, `Formula: ${formatMoney(c.amount, c.from)} × (${c.rate} − ${c.refRate}) = ${m(str2(extra))}`],
        why: "Both rates are for the same currency pair and are multiplied by the same amount, so the gap is exact.",
        uncertainty: "The reference rate is the one you typed, and a vendor may add a disclosed margin or use another day's rate.",
        action: "Ask which rate and date they used, and whether the margin is in your terms.",
        amount: str2(extra),
      }));
    }
  }
  // A separate conversion fee that is large against the bill.
  const net = D(inv.subtotal).minus(D(inv.discounts));
  for (const l of inv.lineItems) {
    if (l.kind !== "fee" || !FX_WORDS.test(l.description) || !D(l.total).gt(0) || !net.gt(0)) continue;
    const allowed = round2(net.times(FX_FEE_ALLOWANCE_PCT).div(100)), fee = D(l.total);
    if (fee.lte(allowed)) continue;
    const share = fee.div(net).times(100);
    out.push(tactic(inv, {
      ruleId: "unexpected_fee", key: `fx-fee-${l.id}`, confidence: "low",
      title: `Conversion fee is ${share.toFixed(1)}% of the bill: "${l.description}"`,
      explanation: `The fee is ${m(fee)} on ${m(str2(net))} of goods and services. Overbill treats up to ${FX_FEE_ALLOWANCE_PCT}% as ordinary, which is ${m(allowed)}.`,
      expected: m(allowed), actual: m(fee),
      evidence: [`Formula: ${m(fee)} − ${FX_FEE_ALLOWANCE_PCT}% × ${m(str2(net))} = ${m(str2(fee.minus(allowed)))}`, "The 2% allowance is Overbill's own rule of thumb, not a legal limit"],
      why: "A fee for converting currency is normally a small share of what is converted.",
      uncertainty: "Your contract may state this fee. The allowance is a rule of thumb.",
      action: "Check the fee against your terms, and ask what rate and margin it covers.",
      amount: str2(fee.minus(allowed)),
    }));
  }
  return out;
}
