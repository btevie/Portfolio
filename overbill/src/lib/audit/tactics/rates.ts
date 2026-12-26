import { quantOf } from "../quant-config";
import type { AuditFinding, Invoice, InvoiceLineItem } from "../../types";
import { scaled } from "../currency-scale";
import { earlierSameVendor, priorInvoices } from "../history";
import { D, Decimal, formatMoney, round2, str2, sum } from "../money";
import { parseISO } from "../normalize";
import { isTaxInclusive, roundingAllowance, taxFactor, withTax } from "../rules/util";
import type { AuditContext } from "../types";
import { daysInMonth, isoOf, parsePeriod, serviceIndex, serviceKey, tactic } from "./util";

export const PRORATE = /\b(pro[- ]?rat(a|ed|ion)|naar rato|mid[- ]cycle|part[- ]period|upgrade|downgrade|plan change|gedeeltelijk)\b/i;
const PROMO = /\b(promo(tion(al)?)?|introductory|intro (price|rate|offer)|welcome (price|rate)|actie(prijs)?|welkomstkorting)\b/i;
const PROMO_END = /(?:until|through|valid (?:to|until)|ends?(?: on)?|tot en met|t\/m|tot)\s+(\d{4}-\d{2}-\d{2})/i;
const CLOSING = /\b(final|closing|termination|cancellation|early[- ]termination|eindafrekening|slotfactuur|opzeg\w*|refund)\b/i;

/** Effective unit rate, proration, tax, credit-memo, post-cancellation and promotional-rate checks. */
export function rateFindings(inv: Invoice, ctx: AuditContext): AuditFinding[] {
  if (inv.isCredit) return [];
  const out: AuditFinding[] = [];
  const m = (v: Decimal.Value) => formatMoney(v, inv.currency);
  const tol = roundingAllowance(ctx.config.roundingTolerance, inv.currency, 1, quantOf(ctx.config).slackMinor);
  const prior = priorInvoices(inv, ctx).filter((p) => !p.isCredit);
  const earlier = earlierSameVendor(inv, ctx).filter((p) => !p.isCredit);
  const items = inv.lineItems.filter((l) => l.kind === "item" && D(l.quantity).gt(0) && D(l.total).gt(0));
  const tax = (l: InvoiceLineItem, amt: Decimal) => withTax(amt, taxFactor(inv, l.taxRate));
  const same = (p: Invoice, l: InvoiceLineItem): InvoiceLineItem[] => { const x = serviceIndex(p, PRORATE).get(serviceKey(l.description)); return x ? [x] : []; };

  // 1. Effective unit rate (amount / quantity) creeping up bill after bill, each step small.
  for (const l of items) {
    if (PRORATE.test(l.description)) continue;
    const seen: { r: Decimal; n: string; q: string }[] = [];
    for (let i = prior.length - 1; i >= 0 && seen.length < 5; i--) { const x = same(prior[i], l)[0]; if (x) seen.unshift({ r: D(x.total).div(D(x.quantity)), n: prior[i].number, q: D(x.quantity).toString() }); }
    const rates = seen;
    if (rates.length < 3) continue;
    // With one quantity every time this is the plain price creep that the drift and CUSUM checks already report.
    if (new Set([...rates.map((x) => x.q), D(l.quantity).toString()]).size < 2) continue;
    const now = D(l.total).div(D(l.quantity)), first = rates[0].r;
    const steps = rates.map((x, i) => (i ? x.r.div(rates[i - 1].r).minus(1).toNumber() : 0)).slice(1);
    steps.push(now.div(rates[rates.length - 1].r).minus(1).toNumber());
    const rising = steps.filter((s) => s > 0.002).length;
    if (steps.every((s) => s >= -0.001 && s <= 0.06) && rising >= 3 && now.gte(first.times("1.06"))) {
      const extra = now.minus(first).times(D(l.quantity));
      if (extra.lt(scaled(2, inv.currency))) continue;
      out.push(tactic(inv, {
        ruleId: "price_history", key: `rate-creep-${l.id}`, confidence: "medium",
        title: `Effective unit rate has crept up ${now.div(first).minus(1).times(100).toFixed(1)}%: "${l.description}"`,
        explanation: `Total divided by quantity went ${rates.map((x) => str2(x.r)).join(" → ")} → ${str2(now)}. No single step is large, so each bill looked normal.`,
        expected: `${m(str2(first))} per unit`, actual: `${m(str2(now))} per unit`,
        evidence: [`Bills ${rates.map((x) => x.n).join(", ")}`, `Rising in ${rising} of ${steps.length} steps`, `Quantity this bill: ${l.quantity}`],
        why: "A steady climb of the effective rate over several bills, in small steps, is how a price rises without a notice.",
        uncertainty: "Indexation or a contract clause may allow it.",
        action: "Ask for the price list or contract clause behind the rises, and compare with the rate when you signed.",
        amount: tax(l, extra),
      }));
    }
  }

  // 2. Proration from a printed period: the charge for part of a cycle must follow the days.
  for (const l of items) {
    if (!PRORATE.test(l.description)) continue;
    const p = parsePeriod(l.description);
    if (!p) continue;
    const full = [...earlier].reverse().map((e) => same(e, l)[0]).find(Boolean);
    if (!full) continue;
    const dim = daysInMonth(p.start);
    const parts = [p.days / dim, p.days / 30];
    const top = Math.max(...parts);
    const q = D(l.quantity), unit = D(l.unitPrice);
    let expected: Decimal, billed: Decimal, shown: string;
    if (q.lt(1)) { // quantity is the fraction of the cycle
      if (!D(full.unitPrice).eq(unit)) continue;
      const over = q.minus(D(top).toDecimalPlaces(4)).minus("0.005");
      if (over.lte(0)) continue;
      expected = round2(unit.times(D(top))); billed = round2(unit.times(q)); shown = `quantity ${q.toString()} of a cycle`;
    } else { // whole units with a prorated total
      const fullTotal = D(full.unitPrice).times(q);
      expected = round2(fullTotal.times(D(top))); billed = D(l.total); shown = `${m(fullTotal)} for a whole cycle`;
      if (billed.minus(expected).lte(tol.plus(fullTotal.times("0.005")))) continue;
    }
    const extra = billed.minus(expected);
    out.push(tactic(inv, {
      ruleId: "contract_rate", key: `proration-${l.id}`, confidence: "medium",
      title: `Part-cycle charge above the days used: "${l.description}"`,
      explanation: `${p.days} days (${isoOf(p.start)} to ${isoOf(p.end)}) of a ${dim}-day month is at most ${m(expected)}. The line charges ${m(billed)}.`,
      expected: m(expected), actual: m(billed),
      evidence: [`Period ${isoOf(p.start)} to ${isoOf(p.end)}: ${p.days} days`, `Whole cycle: ${shown}`, `Bill ${earlier[earlier.length - 1]?.number ?? "earlier"} set the full price`],
      why: "Days used over days in the cycle (calendar month or 30 days, whichever is kinder to the vendor) gives the most a part cycle can cost.",
      uncertainty: "A plan change fee, a different plan price or a minimum charge could be part of the line.",
      action: "Ask for the proration worked out day by day.",
      amount: tax(l, extra),
    }));
  }

  // 3. Tax rate and base consistency.
  const rate = inv.taxRate !== undefined ? D(inv.taxRate) : null;
  const lineRates = new Set(inv.lineItems.map((l) => l.taxRate ?? inv.taxRate));
  const base = sum(inv.lineItems.map((l) => D(l.total))).plus(inv.lineItems.some((l) => l.kind === "fee") ? 0 : D(inv.fees));
  const net = base.minus(D(inv.discounts));
  if (rate && rate.gt(0) && lineRates.size === 1 && !isTaxInclusive(inv, tol)) {
    const rates = prior.map((p) => p.taxRate).filter((r): r is string => r !== undefined);
    if (rates.length >= 2 && new Set(rates.map((r) => D(r).toString())).size === 1) {
      const usual = D(rates[0]);
      if (rate.gt(usual) && !usual.isZero()) {
        const extra = net.times(rate.minus(usual)).div(100);
        if (extra.gt(tol)) out.push(tactic(inv, {
          ruleId: "tax", key: "rate-drift", confidence: "medium",
          title: `Tax rate ${rate.toString()}% (always ${usual.toString()}% before)`,
          explanation: `The last ${rates.length} bills from ${inv.vendorName} used ${usual.toString()}%. This one uses ${rate.toString()}% on ${m(str2(net))}.`,
          expected: `${usual.toString()}%`, actual: `${rate.toString()}%`,
          evidence: [`Earlier rates: ${rates.join(", ")}%`, `Taxable amount: ${m(str2(net))}`], why: "The same vendor and kind of charge kept one rate until now.",
          uncertainty: "A statutory rate change or a different product can change the rate.",
          action: "Ask which law or product change moved the rate.", amount: str2(extra),
        }));
      }
    }
    // Tax on the amount before discounts.
    if (D(inv.discounts).gt(0) && net.gt(0)) {
      const right = round2(net.times(rate).div(100)), onGross = round2(base.times(rate).div(100)), stated = D(inv.taxAmount);
      if (onGross.minus(right).gt(tol) && stated.minus(onGross).abs().lte(tol) && stated.minus(right).gt(tol)) out.push(tactic(inv, {
        ruleId: "tax", key: "pre-discount-base", confidence: "high", likelyError: true,
        title: "Tax worked out before the discount",
        explanation: `${rate.toString()}% of ${m(str2(base))} (before ${m(inv.discounts)} discount) is ${m(onGross)}, the tax stated. After the discount it is ${m(right)}.`,
        expected: m(right), actual: m(stated), evidence: [`Taxable before discount: ${m(str2(base))}`, `Taxable after discount: ${m(str2(net))}`], why: "Exact arithmetic: the stated tax matches the pre-discount base.",
        uncertainty: "Some vouchers are not discounts for tax purposes.", action: "Ask for a corrected invoice with tax on the discounted amount.", amount: str2(stated.minus(right)),
      }));
    }
  }

  // 4. A credit memo that no bill has used yet.
  const t = parseISO(inv.date);
  if (t !== null) {
    const later = (c: Invoice) => { const ct = parseISO(c.date); return ct !== null && ct <= t; };
    for (const c of ctx.invoices) {
      if (!c.isCredit || c.currency !== inv.currency || c.vendorId !== inv.vendorId || !later(c) || c.id === inv.id || D(c.total).lte(0)) continue;
      const bills = ctx.invoices.filter((b) => !b.isCredit && b.currency === inv.currency && b.vendorId === inv.vendorId && parseISO(b.date) !== null && parseISO(b.date)! >= parseISO(c.date)! && b.id !== c.id);
      const firstAfter = bills.filter((b) => b.date > c.date || b.id === inv.id).sort((a, b) => a.date.localeCompare(b.date) || a.createdAt - b.createdAt)[0];
      if (!firstAfter || firstAfter.id !== inv.id || bills.some((b) => D(b.discounts).gte(D(c.subtotal).minus(tol)))) continue;
      const amt = Decimal.min(D(c.total), D(inv.total));
      out.push(tactic(inv, {
        ruleId: "arithmetic", key: `credit-unapplied-${c.id}`, confidence: "medium",
        title: `Credit note ${c.number} (${m(c.total)}) is not used on this bill`,
        explanation: `${inv.vendorName} issued credit note ${c.number} on ${c.date}. This is the next bill and its discount is ${m(inv.discounts)}.`,
        expected: `${m(str2(D(inv.total).minus(amt)))} after the credit`, actual: m(inv.total),
        evidence: [`Credit note ${c.number}: ${m(c.total)} on ${c.date}`, `This bill discounts: ${m(inv.discounts)}`], why: "No bill since the credit note carries a discount as large as the credit.",
        uncertainty: "The credit may have been refunded to you in cash.",
        action: "Ask to apply the credit to this bill, or for the refund of it.", amount: str2(amt),
      }));
    }
  }

  // 5. Charges after the agreement ended.
  const ended = ctx.vendor?.contract?.cancelledOn;
  const endMs = ended ? parseISO(ended) : null;
  if (endMs !== null && t !== null && t > endMs) {
    const billable = inv.lineItems.filter((l) => D(l.total).gt(0) && !CLOSING.test(l.description) && (parsePeriod(l.description)?.end ?? Infinity) > endMs);
    if (billable.length) {
      const amt = sum(billable.map((l) => D(l.total)));
      // Only a printed service period that starts after the end date proves the charge is for time you no longer had; a bill merely dated later may be for usage before it.
      const certain = billable.every((l) => (parsePeriod(l.description)?.start ?? 0) > endMs);
      out.push(tactic(inv, {
        ruleId: "contract_rate", key: "after-cancellation", confidence: certain ? "high" : "medium", likelyError: certain,
        title: `Charged after you ended the agreement on ${ended}`,
        explanation: `This bill is dated ${inv.date}, after the end date you recorded. ${billable.length} line${billable.length > 1 ? "s" : ""} carry no closing wording or an earlier period.`,
        expected: m(0), actual: m(str2(amt)),
        evidence: [`Cancelled on ${ended}`, ...billable.map((l) => `Line "${l.description}": ${m(l.total)}`)], why: "The end date comes from you.",
        uncertainty: "A notice period, a closing bill or a minimum term can be legitimate. Check the contract.",
        action: "Send your cancellation proof and ask for the charge to be reversed.", amount: str2(Decimal.min(D(inv.total), sum(billable.map((l) => D(tax(l, D(l.total))))))),
      }));
    }
  }

  // 6. A promotional rate with a printed end date that was not honoured inside its window.
  for (const l of items) {
    const end = PROMO.test(l.description) ? PROMO_END.exec(l.description)?.[1] : undefined;
    if (!end || inv.date > end) continue;
    const before = [...earlier].reverse().map((e) => same(e, l)[0]).find(Boolean);
    if (!before || !D(l.unitPrice).gte(D(before.unitPrice).times("1.03"))) continue;
    const extra = D(l.unitPrice).minus(D(before.unitPrice)).times(D(l.quantity));
    if (extra.lt(scaled(1, inv.currency))) continue;
    out.push(tactic(inv, {
      ruleId: "contract_rate", key: `promo-${l.id}`, confidence: "medium",
      title: `Promotional rate (until ${end}) not held: "${l.description}"`,
      explanation: `The line says the promotion runs to ${end}, yet the unit price is ${m(l.unitPrice)} against ${m(before.unitPrice)} on an earlier bill.`,
      expected: `${m(before.unitPrice)} per unit`, actual: `${m(l.unitPrice)} per unit`,
      evidence: [`Line "${l.description}"`, `Earlier unit price ${m(before.unitPrice)}`], why: "The bill is dated inside the promotion window printed on the line.",
      uncertainty: "The promotion may have a quantity cap or applied only to the first bills.",
      action: "Ask for the promotional terms and a credit for the difference.", amount: tax(l, extra),
    }));
  }
  return out;
}
