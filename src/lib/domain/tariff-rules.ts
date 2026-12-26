import { ratesOn } from "../ledger/rates";
import { D, Decimal, formatMoney, round2, str2, sum } from "../audit/money";
import { normalizeDescription } from "../audit/normalize";
import { earlierSameVendor } from "../audit/history";
import { makeFinding, roundingAllowance, lineTaxFactor, withTax } from "../audit/rules/util";
import type { Rule } from "../audit/types";
import { expectedCharge } from "../quant/tariff";
import type { Invoice, InvoiceLineItem, Tariff } from "../types";

const PRORATE = /(\d{1,2})\s*(?:\/|of|van(?: de)?)\s*(\d{2})\s*(?:days?|dagen)/i;
const PROMO = /\b(promo(tion(al)?)?|introductory|intro (price|rate|offer)|discount(ed)?|actie(prijs|korting)?|welkomstkorting)\b/gi;
const IS_PROMO = new RegExp(PROMO.source, "i");
/** The service a line is about, with proration, promo wording, dates and bracketed notes removed. */
export const baseService = (d: string) => normalizeDescription(d.replace(PRORATE, " ").replace(PROMO, " ").replace(/\([^)]*\)/g, " ").replace(/\b(pro[- ]?rata(ted)?|naar rato)\b/gi, " ").replace(/\b\d{4}-\d{2}(-\d{2})?\b/g, " "));

const AUTHORITY_SOUNDING = /\b(regulatory|compliance|government|universal (service|connectivity)|(cost|tax|regulatory)[- ]recovery)( (cost )?recovery)? ?(fee|charge|surcharge|levy|kosten|heffing|bijdrage|toeslag)\b|\b(overheids|regulerings)(heffing|toeslag)\b/i;
const REAL_TAX = /\b(vat|btw|mwst|tva|sales tax|energy tax|energiebelasting|opslag duurzame)\b/i;

export const looksLikeDisguisedSurcharge = (description: string) => AUTHORITY_SOUNDING.test(description) && !REAL_TAX.test(description);

export interface TierReading { marginal: Decimal; flat: Decimal }
/** What a quantity costs under marginal tiers, and what it would cost if the highest tier reached were applied to every unit. */
export function tierReadings(t: Tariff, quantity: string, date: string): TierReading {
  const marginal = expectedCharge(t, quantity, date);
  if (t.promoPrice && t.promoEnds && date <= t.promoEnds) return { marginal, flat: marginal };
  const units = Decimal.max(0, D(quantity).minus(D(t.included)));
  const tier = t.tiers.find((x) => !x.upTo || units.lte(D(x.upTo))) ?? t.tiers[t.tiers.length - 1];
  return { marginal, flat: units.times(D(tier.price)) };
}

export const tariffRules: Rule = (inv: Invoice, ctx) => {
  if (inv.medical) return [];
  const out: ReturnType<Rule> = [];
  const m = (v: Decimal.Value) => formatMoney(v, inv.currency);
  const tol = roundingAllowance(ctx.config.roundingTolerance, inv.currency);
  const flagged = new Set<string>();
  let hadPromo: boolean | undefined;
  let cache: Invoice[] | null = null;
  const history = () => (cache ??= earlierSameVendor(inv, ctx)); // only needed for part-period and promo lines
  const add = (l: InvoiceLineItem, kind: string, ruleId: "contract_rate" | "unexpected_fee", amount: Decimal, f: { title: string; explanation: string; expected: string; evidence: string[]; action: string; uncertainty: string; confidence: "high" | "medium" | "low" }, actual: Decimal.Value = l.total) => {
    if (ctx.config.disabledRules.includes(ruleId) || flagged.has(l.id) || amount.lte(tol)) return;
    flagged.add(l.id);
    const risk = withTax(amount, lineTaxFactor(inv, l.taxRate));
    out.push(makeFinding(inv, {
      ruleId, key: `dom-${kind}-line-${l.id}`, classification: "REVIEW_NEEDED", severity: f.confidence === "high" ? "high" : "medium", title: f.title, explanation: f.explanation,
      expected: f.expected, actual: m(actual), difference: m(risk), evidence: f.evidence, confidence: f.confidence,
      confidenceReason: f.confidence === "high" ? "Recalculated from a tariff you entered and the figures on the bill." : "Based on wording and earlier bills.",
      uncertainty: f.uncertainty, recommendedAction: f.action, amountAtRisk: risk,
    }));
  };
  const priorLine = (base: string, pick: (l: InvoiceLineItem) => boolean) => {
    const past = history();
    for (let i = past.length - 1; i >= 0; i--) { const l = past[i].lineItems.find((x) => baseService(x.description) === base && pick(x)); if (l) return { l, inv: past[i] }; }
    return null;
  };

  const tariffFor = (x: InvoiceLineItem) => ctx.vendor?.contract?.tariffs?.find((t) => t.currency === inv.currency && normalizeDescription(x.description).includes(normalizeDescription(t.match)));
  for (const l of inv.lineItems) {
    const tariff = tariffFor(l);
    const part = PRORATE.exec(l.description);
    if (part) {
      const used = Number(part[1]), days = Number(part[2]);
      if (days >= 28 && days <= 31 && used >= 0 && used <= days) {
        const prior = priorLine(baseService(l.description), (x) => !PRORATE.test(x.description) && D(x.quantity).eq(l.quantity));
        const rate = ratesOn(ctx.contractRates, inv.date).find((r) => r.vendorId === inv.vendorId && r.currency === inv.currency && normalizeDescription(l.description).includes(normalizeDescription(r.match)));
        const full = rate ? D(l.quantity).times(D(rate.unitPrice)) : prior ? D(prior.l.total) : null;
        if (full) {
          const expected = round2(full.times(used).div(days));
          add(l, rate ? "prorate-rate" : "prorate", "contract_rate", D(l.total).minus(expected), { title: `Part-period charge too high: "${l.description}"`, explanation: `${used} of ${days} days of ${m(full)} is ${m(expected)}, but ${m(l.total)} is billed.`, expected: m(expected), evidence: [`Line "${l.description}": ${l.total}`, rate ? `Agreed rate ${rate.unitPrice} × ${l.quantity}` : `Full period on bill ${prior!.inv.number}: ${prior!.l.total}`, `${str2(full)} × ${used}/${days} = ${str2(expected)}`], action: "Ask the vendor to recalculate the part period and credit the difference.", uncertainty: "A price change or set-up charge inside the period would explain part of it.", confidence: rate ? "high" : "medium" });
        }
      }
    }
    // Tiers and included units apply to the item as a whole: lines split over one tariff are added up and checked once, on the first of them.
    const group = tariff ? inv.lineItems.filter((x) => tariffFor(x) === tariff) : [];
    if (tariff && group.length > 1) {
      // A part period or mixed tax rates among them would make the sum misleading, so then nothing is claimed.
      if (group[0] === l && group.every((x) => !PRORATE.test(x.description) && x.taxRate === l.taxRate)) {
        const quantity = sum(group.map((x) => D(x.quantity))).toString(), billed = sum(group.map((x) => D(x.total)));
        const { marginal, flat } = tierReadings(tariff, quantity, inv.date);
        const expected = round2(marginal);
        add(l, "tariff-group", "contract_rate", billed.minus(expected), { title: `Above your tariff across ${group.length} lines: "${tariff.match}"`, explanation: `Together these lines bill ${m(billed)} for ${quantity} units; your tariff gives ${m(expected)}.`, expected: m(expected), evidence: [...group.map((x) => `Line "${x.description}": quantity ${x.quantity}, billed ${x.total}`), `Tariff "${tariff.match}": marginal ${str2(expected)}, flat bracket ${str2(round2(flat))}`], action: "Send the tier calculation and ask for a corrected bill.", uncertainty: "Check that all these lines fall under this one tariff.", confidence: "medium" }, billed);
      }
    } else if (tariff && !part) {
      const { marginal, flat } = tierReadings(tariff, l.quantity, inv.date);
      const expected = round2(marginal), diff = D(l.total).minus(expected);
      const asFlat = flat.gt(marginal) && D(l.total).minus(round2(flat)).abs().lte(tol);
      const promoOver = tariff.promoEnds && inv.date > tariff.promoEnds;
      add(l, asFlat ? "flat-tier" : "tariff", "contract_rate", diff, { title: asFlat ? `Top tier price applied to every unit: "${l.description}"` : `Above your tariff: "${l.description}"`, explanation: asFlat ? `Tiers apply step by step. All ${l.quantity} units were priced at the highest tier reached (${m(round2(flat))}) instead of ${m(expected)}.` : `Your tariff gives ${m(expected)} for ${l.quantity} units${promoOver ? ` after the promo ended on ${tariff.promoEnds}` : ""}.`, expected: m(expected), evidence: [`Line "${l.description}": quantity ${l.quantity}, billed ${l.total}`, `Tariff "${tariff.match}": marginal ${str2(expected)}, flat bracket ${str2(round2(flat))}`], action: "Send the tier calculation and ask for a corrected bill.", uncertainty: "Check the tariff you typed matches the contract, including any flat-bracket clause.", confidence: "high" });
    }
    // Promo cliff without a typed tariff: the same service was promotional before and costs more now.
    if (!tariff && !PRORATE.test(l.description) && !IS_PROMO.test(l.description)) {
      hadPromo ??= history().some((h) => h.lineItems.some((x) => IS_PROMO.test(x.description)));
      const prior = hadPromo ? priorLine(baseService(l.description), () => true) : null;
      if (prior && IS_PROMO.test(prior.l.description) && D(l.unitPrice).gt(D(prior.l.unitPrice).times("1.15"))) {
        const extra = round2(D(l.unitPrice).minus(D(prior.l.unitPrice)).times(D(l.quantity)));
        add(l, "promo-cliff", "contract_rate", extra, { title: `Promotional price ended: "${l.description}"`, explanation: `Bill ${prior.inv.number} charged a promotional ${m(prior.l.unitPrice)} per unit; this bill charges ${m(l.unitPrice)}.`, expected: `${m(prior.l.unitPrice)} per unit`, evidence: [`Line "${l.description}": unit price ${l.unitPrice}`, `Bill ${prior.inv.number}, line "${prior.l.description}": ${prior.l.unitPrice}`], action: "Check the promo end date in your contract, and ask to extend it or to leave without a fee.", uncertainty: "If the promo period has run out as agreed, this is the normal price.", confidence: "low" });
      }
    }
    if (looksLikeDisguisedSurcharge(l.description)) add(l, "surcharge", "unexpected_fee", D(l.total), { title: `Vendor surcharge worded like a tax: "${l.description}"`, explanation: "The wording sounds like a government charge, but it is listed as the vendor's own line. Such fees are often the vendor's costs passed on.", expected: "A statutory tax, shown as tax", evidence: [`Line "${l.description}": ${l.total}`, `Tax on this bill is shown separately: ${inv.taxAmount}`], action: "Ask which law requires this charge and at what rate. If none, ask for it to be removed.", uncertainty: "Some sectors do have real levies with names like this.", confidence: "low" });
  }
  return out;
};
