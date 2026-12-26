import { quantOf } from "../quant-config";
import type { AuditFinding } from "../../types";
import { scaled } from "../currency-scale";
import type { Invoice } from "../../types";
import { D, Decimal, formatMoney, round2, str2, sum } from "../money";
import { allowanceAmount } from "../quant-config";
import type { Rule } from "../types";
import { retentionInTotal } from "../../engine/retention";
import { fromMinor } from "../../engine/minor";
import { proveLine } from "../../engine/line-math";
import { isTaxInclusive, makeFinding, roundingAllowance, taxFactor, weightedTaxFactor, withTax } from "./util";

const m = (v: Decimal.Value, inv: Invoice) => formatMoney(v, inv.currency);

export const arithmeticRule: Rule = (inv, ctx) => {
  const tol = roundingAllowance(ctx.config.roundingTolerance, inv.currency, 1, quantOf(ctx.config).slackMinor);
  const out: AuditFinding[] = [];
  // Quant & Audit Controls: what is forgiven is the larger of the rounding floor and the LOWER of a percentage or a cent cap, with its own
  // limit for being billed too much and for being billed too little. Integer minor units, so the same bill always gets the same answer.
  const q = quantOf(ctx.config);
  const allow = (expected: Decimal.Value, overBilled: boolean) => { const a = D(allowanceAmount(str2(D(expected)), inv.currency, overBilled ? q.upper : q.lower, q.slackMinor)); return a.gt(tol) ? a : tol; };

  // 1. quantity × unit price = line total
  for (const line of inv.lineItems) {
    const expected = round2(D(line.quantity).times(D(line.unitPrice)));
    const diff = D(line.total).minus(expected);
    if (diff.abs().gt(allow(expected, diff.gt(0)))) {
      const over = diff.gt(0);
      // A line that is exactly the opposite of quantity × price was keyed or read with its sign turned round: say so, it is not a pricing question.
      const flipped = proveLine(line, inv.currency).flipped;
      out.push(makeFinding(inv, {
        ruleId: "arithmetic",
        key: `line-${line.id}`,
        classification: "LIKELY_ERROR",
        severity: diff.abs().gte(scaled(50, inv.currency)) ? "high" : "medium",
        title: flipped ? `Line sign looks reversed: "${line.description}"` : `Line total differs from quantity × price: "${line.description}"`,
        explanation: `${line.quantity} × ${m(line.unitPrice, inv)} should come to ${m(expected, inv)}, but the line shows ${m(line.total, inv)}. ${flipped ? "The amount is right but its sign is the other way round: a credit shown as a charge, or a charge shown as a credit." : over ? "The line is higher than its own inputs support." : "The line is lower than its own inputs support."}`,
        expected: m(expected, inv),
        actual: m(line.total, inv),
        difference: m(diff, inv, ),
        evidence: [`Line "${line.description}": quantity ${line.quantity}, unit price ${line.unitPrice}, stated total ${line.total}`, `Recalculated with decimal arithmetic: ${line.quantity} × ${line.unitPrice} = ${str2(expected)}`],
        confidence: "high",
        confidenceReason: "This is pure arithmetic on numbers printed on the invoice itself, so no outside data is involved.",
        uncertainty: "The printed quantity or unit price may be the part that is wrong rather than the total, or the vendor may bill a minimum charge not shown on the invoice.",
        recommendedAction: "Ask the vendor to confirm the quantity and unit price for this line and to reissue the invoice if the total is wrong.",
        amountAtRisk: over ? withTax(diff, taxFactor(inv, line.taxRate)) : "0.00",
      }));
    }
  }

  // 2. sum of item lines = subtotal, sum of fee lines = fees
  const itemSum = sum(inv.lineItems.filter((l) => l.kind === "item").map((l) => D(l.total)));
  // A subtotal that was never listed reads as 0.00. That is a missing figure, not a stated one, so it must not be compared.
  const subtotalMissing = D(inv.subtotal).eq(0) && D(inv.total).gt(0) && (inv.lineItems.length === 0 || itemSum.gt(0));
  if (subtotalMissing && inv.lineItems.length === 0) {
    // Nothing to check the total against: say so, quietly, instead of calling it an error.
    out.push({ ...makeFinding(inv, {
      ruleId: "arithmetic", key: "no-breakdown",
      classification: "REVIEW_NEEDED", severity: "low",
      title: "Couldn't verify the math: no subtotal or line items were listed",
      explanation: `This bill only gave a total of ${m(inv.total, inv)}, so there is nothing to add up and compare it with. That is not a sign of an error.`,
      expected: "A subtotal or itemised lines", actual: `Only a total of ${m(inv.total, inv)}`, difference: "—",
      evidence: [`Stated total ${inv.total}`, "No subtotal and no line items were found on this document"],
      confidence: "low", confidenceReason: "There is no breakdown to test, so this is a limit of the document, not a finding about the vendor.",
      uncertainty: "The breakdown may exist on the original but was not picked up when it was read.",
      recommendedAction: "If the original shows a breakdown, add it by pasting the full text. Otherwise check the total against what you expected to pay.",
      amountAtRisk: "0.00",
    }), informational: true });
    return out;
  }
  const subtotal = subtotalMissing ? itemSum : D(inv.subtotal); // missing subtotal: use the sum of the line items, so the check becomes "line items = total"
  // Tax-inclusive document: the line prices already contain the BTW/VAT, so the tax block is informational.
  const inclusive = isTaxInclusive(inv, tol);
  // A subtotal printed ex-tax next to tax-inclusive lines (lines − tax = subtotal) is the same document read two ways, not an error.
  const subtotalIsNet = inclusive && !subtotalMissing && D(inv.subtotal).minus(itemSum.minus(D(inv.taxAmount))).abs().lte(tol.times(3));
  const subDiff = subtotalMissing || subtotalIsNet ? D(0) : D(inv.subtotal).minus(itemSum);
  if (subDiff.abs().gt(allow(itemSum, subDiff.gt(0)))) {
    out.push(makeFinding(inv, {
      ruleId: "arithmetic", key: "subtotal",
      classification: "LIKELY_ERROR", severity: "high",
      title: "Line items don't add up to the stated subtotal",
      explanation: `The item lines add up to ${m(itemSum, inv)}, but the invoice states a subtotal of ${m(inv.subtotal, inv)}.`,
      expected: m(itemSum, inv), actual: m(inv.subtotal, inv), difference: m(subDiff, inv),
      evidence: inv.lineItems.filter((l) => l.kind === "item").map((l) => `${l.description}: ${l.total}`),
      confidence: "high",
      confidenceReason: "Re-adding the printed line totals is exact arithmetic.",
      uncertainty: "A line may be missing from the extracted data, or the subtotal may include items printed elsewhere on the document.",
      recommendedAction: "Check the original document for a missing line, then ask the vendor to explain the difference.",
      amountAtRisk: subDiff.gt(0) ? withTax(subDiff, weightedTaxFactor(inv.lineItems.filter((l) => l.kind === "item"), inv.taxRate)) : "0.00",
    }));
  }
  const feeSum = sum(inv.lineItems.filter((l) => l.kind === "fee").map((l) => D(l.total)));
  const feeDiff = D(inv.fees).minus(feeSum);
  if (feeDiff.abs().gt(allow(feeSum, feeDiff.gt(0)))) {
    out.push(makeFinding(inv, {
      ruleId: "arithmetic", key: "fees",
      classification: "LIKELY_ERROR", severity: "medium",
      title: "Fee lines don't add up to the stated fees",
      explanation: `Fee lines total ${m(feeSum, inv)} but the invoice states fees of ${m(inv.fees, inv)}.`,
      expected: m(feeSum, inv), actual: m(inv.fees, inv), difference: m(feeDiff, inv),
      evidence: inv.lineItems.filter((l) => l.kind === "fee").map((l) => `${l.description}: ${l.total}`),
      confidence: "high", confidenceReason: "Re-adding printed fee lines is exact arithmetic.",
      uncertainty: "Some fees may be printed outside the itemised lines.",
      recommendedAction: "Ask the vendor to itemise all fees.",
      amountAtRisk: feeDiff.gt(0) ? withTax(feeDiff, weightedTaxFactor(inv.lineItems.filter((l) => l.kind === "fee"), inv.taxRate)) : "0.00",
    }));
  }

  // 3. subtotal − discounts + tax + fees = total
  const baseTotal = inclusive
    ? sum(inv.lineItems.map((l) => D(l.total))).minus(D(inv.discounts)) // tax-inclusive: the tax is inside the lines
    : subtotal.minus(D(inv.discounts)).plus(D(inv.taxAmount)).plus(D(inv.fees));
  // Holdback the buyer is entitled to withhold, already taken out of the printed total, is expected, not an arithmetic error.
  const held = D(fromMinor(retentionInTotal(inv), inv.currency));
  const expectedTotal = baseTotal.minus(held);
  const totDiff = D(inv.total).minus(expectedTotal);
  if (totDiff.abs().gt(allow(expectedTotal, totDiff.gt(0)))) {
    out.push(makeFinding(inv, {
      ruleId: "arithmetic", key: "total",
      classification: "LIKELY_ERROR", severity: "high",
      title: "Total differs from subtotal − discounts + tax + fees",
      explanation: `${subtotalMissing ? "Line items" : "Subtotal"} ${m(subtotal, inv)} − discounts ${m(inv.discounts, inv)} + tax ${m(inv.taxAmount, inv)} + fees ${m(inv.fees, inv)}${held.gt(0) ? ` − retention held back ${m(held, inv)}` : ""} = ${m(expectedTotal, inv)}, but the invoice total is ${m(inv.total, inv)}.`,
      expected: m(expectedTotal, inv), actual: m(inv.total, inv), difference: m(totDiff, inv),
      evidence: [`${subtotalMissing ? "Line items (no subtotal listed)" : "Subtotal"} ${str2(subtotal)}`, `Discounts ${inv.discounts}`, `Tax ${inv.taxAmount}`, `Fees ${inv.fees}`, `Stated total ${inv.total}`],
      confidence: "high",
      confidenceReason: "The components and the total are all printed on the invoice; the check is exact arithmetic.",
      uncertainty: "A charge or credit may appear on the document that wasn't captured in the extracted fields (for example a prior-balance carry-over).",
      recommendedAction: "Compare against the original document and ask the vendor to reconcile the total before you pay.",
      amountAtRisk: totDiff.gt(0) ? str2(totDiff) : "0.00",
    }));
  }
  return out;
};
