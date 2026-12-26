import { quantOf } from "../quant-config";
import { ratesOn } from "../../ledger/rates";
import type { AuditFinding, Invoice, InvoiceLineItem } from "../../types";
import { detectBillingTraps } from "../billing-traps";
import { scaled } from "../currency-scale";
import { priorInvoices } from "../history";
import { D, Decimal, formatMoney, round2, str2, sum } from "../money";
import { normalizeDescription } from "../normalize";
import { roundingAllowance, taxFactor, withTax } from "../rules/util";
import type { AuditContext } from "../types";
import { lineIndex, median, tactic } from "./util";

// Words the core fee rule already watches; a new line with these is its job, not ours.
const CORE_FEE_WORDS = /\b(fee|surcharge|admin|administration|handling|penalty|late charge|service charge)\b/;
const SURCHARGE = /\b(surcharge|toeslag|(admin(istration|istrative)?|processing|convenience|handling|service|regulatory|compliance|environmental|fuel|energy|congestion|booking|transaction|payment)(\s+\w+){0,2}\s+(fee|charge|levy|cost|recovery|kosten)|(regulatory|cost)\s+recovery)\b/i;
const ADDON = /\b(add[- ]?on|rider|optional|protection|insurance|warranty|extended (cover|care|support)|premium (support|care|plus)|verzekering|garantie|beveiliging)\b/i;
const MIN_SPEND = /\b(minimum (spend|commitment|usage|charge|billing|fee|monthly)|min\.? (spend|charge|commit\w*)|shortfall|true[- ]?up|commitment (fee|charge)|minimumtarief|minimum bedrag)\b/i;
const TIERS = [5, 10, 25, 50, 100, 250, 500, 1000, 2500, 5000, 10000, 25000, 50000, 100000];

const lineKey = (l: InvoiceLineItem) => normalizeDescription(l.description);
const taxOn = (inv: Invoice, l: InvoiceLineItem, amt: Decimal) => withTax(amt, taxFactor(inv, l.taxRate));

/** Latest earlier line (newest bill first) with the same description. */
function lastSame(prior: Invoice[], l: InvoiceLineItem): { inv: Invoice; line: InvoiceLineItem } | null {
  const k = lineKey(l);
  for (let i = prior.length - 1; i >= 0; i--) {
    const hit = lineIndex(prior[i]).get(k);
    if (hit) return { inv: prior[i], line: hit };
  }
  return null;
}

/** New surcharges, add-ons and tier-boundary jumps, and minimum-spend shortfalls. */
export function structuralFindings(inv: Invoice, ctx: AuditContext): AuditFinding[] {
  if (inv.isCredit) return [];
  const out: AuditFinding[] = [];
  const prior = priorInvoices(inv, ctx).filter((p) => !p.isCredit);
  const m = (v: Decimal.Value) => formatMoney(v, inv.currency);
  const isKnown = (key: string) => prior.some((p) => lineIndex(p).has(key));
  const net = sum(inv.lineItems.filter((l) => l.kind === "item" && !MIN_SPEND.test(l.description)).map((l) => D(l.total))).minus(D(inv.discounts));

  for (const l of inv.lineItems) {
    const total = D(l.total);
    if (total.lte(0)) continue;
    const key = lineKey(l);
    const trapped = () => detectBillingTraps(l.description).length > 0;

    // 1. Surcharge wording the core fee rule does not know, appearing for the first time.
    if (prior.length >= 2 && SURCHARGE.test(l.description) && !CORE_FEE_WORDS.test(key) && !isKnown(key) && !trapped()) {
      out.push(tactic(inv, {
        ruleId: "unexpected_fee", key: `surcharge-new-${l.id}`, severity: "medium", confidence: "medium",
        title: `New surcharge: "${l.description}"`,
        explanation: `${m(total)} for "${l.description}" appears on none of the ${prior.length} earlier bills from ${inv.vendorName}.`,
        expected: `${m(0)} (not on earlier bills)`, actual: m(total),
        evidence: [`Line "${l.description}": ${m(total)}`, `Not found on ${prior.length} earlier bills`],
        why: "The wording is that of an added fee (processing, convenience, fuel, regulatory recovery) and the line is new for this vendor.",
        uncertainty: "A genuine new service or a change you agreed to would also add a line.",
        action: "Ask what the charge is for, and where in your contract it is allowed. Ask for it to be removed if it is not.",
        amount: taxOn(inv, l, total),
      }));
    }

    // 2. A recurring surcharge that grows faster than the bill it is added to.
    if (SURCHARGE.test(l.description) && net.gt(0)) {
      const seen = prior.flatMap((p) => p.lineItems.filter((x) => lineKey(x) === key && D(x.total).gt(0)).map((x) => ({ x, base: sum(p.lineItems.filter((y) => y.kind === "item" && !MIN_SPEND.test(y.description)).map((y) => D(y.total))).minus(D(p.discounts)) })))
        .filter((h) => h.base.gt(0));
      if (seen.length >= 2) {
        const shares = seen.map((h) => D(h.x.total).div(h.base).toNumber());
        const usual = median(shares), last = D(seen[seen.length - 1].x.total);
        const share = total.div(net).toNumber();
        const expected = round2(net.times(usual));
        const extra = total.minus(expected);
        if (usual > 0 && share >= usual * 1.5 && total.gte(last.times("1.1")) && extra.gte(scaled(2, inv.currency))) {
          out.push(tactic(inv, {
            ruleId: "unexpected_fee", key: `surcharge-growth-${l.id}`, confidence: "medium",
            title: `Surcharge growing faster than the bill: "${l.description}"`,
            explanation: `This surcharge was usually ${(usual * 100).toFixed(1)}% of the net bill and is now ${(share * 100).toFixed(1)}% (${m(total)}).`,
            expected: m(expected), actual: m(total),
            evidence: [`Usual share ${(usual * 100).toFixed(2)}% over ${seen.length} bills`, `Now ${m(total)} on a net bill of ${m(net)}`, `Last bill: ${m(last)}`],
            why: "The share of the bill taken by the surcharge rose by half or more, and the amount rose at least 10%.",
            uncertainty: "A published rate change (for example a fuel index) can explain it.",
            action: "Ask for the published rate or index behind the new percentage.",
            amount: taxOn(inv, l, extra),
          }));
        }
      }
    }

    // 3. Add-on or rider that is new on a long-running account.
    if (prior.length >= 3 && ADDON.test(l.description) && !SURCHARGE.test(l.description) && !isKnown(key) && !trapped()) {
      out.push(tactic(inv, {
        ruleId: "unexpected_fee", key: `addon-${l.id}`, confidence: "medium",
        title: `Possible add-on you did not ask for: "${l.description}"`,
        explanation: `"${l.description}" (${m(total)}) is new after ${prior.length} bills without it, and reads as an optional add-on or rider.`,
        expected: `${m(0)} unless you ordered it`, actual: m(total),
        evidence: [`Line "${l.description}": ${m(total)}`, `Not on ${prior.length} earlier bills`],
        why: "Optional cover, protection and support add-ons are a common way for a bill to grow without a request.",
        uncertainty: "You may have ordered it by phone, or it may have come with a plan change.",
        action: "Check your order history. If you did not ask for it, cancel it and ask for a refund of what was charged.",
        amount: taxOn(inv, l, total),
      }));
    }

    // 4. Quantity crosses a tier boundary and the unit price goes UP (volume pricing should fall).
    if (l.kind === "item" && D(l.quantity).gte(TIERS[0]) && !ratesOn(ctx.contractRates, inv.date).some((r) => r.vendorId === inv.vendorId && key.includes(normalizeDescription(r.match)))) {
      const last = lastSame(prior, l);
      const q1 = D(l.quantity), u1 = D(l.unitPrice);
      if (last && q1.gt(0) && u1.gt(0)) {
        const q0 = D(last.line.quantity), u0 = D(last.line.unitPrice);
        const crossed = TIERS.find((b) => q0.lt(b) && q1.gte(b));
        if (crossed !== undefined && q0.gt(0) && u0.gt(0) && u1.gte(u0.times("1.03"))) {
          const extra = u1.minus(u0).times(q1);
          if (extra.gte(scaled(2, inv.currency))) {
            out.push(tactic(inv, {
              ruleId: "price_history", key: `tier-${l.id}`, confidence: "medium",
              title: `Price per unit rose when quantity passed ${crossed}: "${l.description}"`,
              explanation: `Quantity went from ${q0.toString()} to ${q1.toString()} (past ${crossed}) and the unit price from ${m(u0)} to ${m(u1)}. Higher volume normally costs less per unit.`,
              expected: `${m(u0)} per unit or less`, actual: `${m(u1)} per unit`,
              evidence: [`Bill ${last.inv.number}: ${q0.toString()} × ${m(u0)}`, `This bill: ${q1.toString()} × ${m(u1)}`, `Boundary crossed: ${crossed}`],
              why: "A step up in unit price exactly where the quantity passes a round tier boundary is the pattern of a tier jump applied to every unit.",
              uncertainty: "Some price lists do rise at a higher tier (for example a premium band).",
              action: "Ask for the tier table and check that each tier applies only to the units inside it.",
              amount: taxOn(inv, l, extra),
            }));
          }
        }
      }
    }
  }

  // 5. Minimum-spend shortfall lines.
  const tol = roundingAllowance(ctx.config.roundingTolerance, inv.currency, 1, quantOf(ctx.config).slackMinor);
  for (const l of inv.lineItems) {
    const total = D(l.total);
    if (total.lte(0) || !MIN_SPEND.test(l.description)) continue;
    const floor = ctx.vendor?.contract?.minimumSpend;
    const history = prior.map((p) => {
      const sf = sum(p.lineItems.filter((x) => MIN_SPEND.test(x.description)).map((x) => D(x.total)));
      const use = sum(p.lineItems.filter((x) => x.kind === "item" && !MIN_SPEND.test(x.description)).map((x) => D(x.total))).minus(D(p.discounts));
      return { sf, commit: use.plus(sf) };
    }).filter((h) => h.sf.gt(0));
    if (floor && D(floor).gt(0)) {
      const owed = Decimal.max(0, D(floor).minus(net));
      const over = total.minus(owed);
      if (over.gt(tol)) {
        out.push(tactic(inv, {
          ruleId: "contract_rate", key: `minspend-${l.id}`, confidence: "high", likelyError: true,
          title: `Minimum-spend shortfall too high: "${l.description}"`,
          explanation: `Your minimum is ${m(floor)}; usage this bill is ${m(net)}, so the shortfall is ${m(owed)}. The bill charges ${m(total)}.`,
          expected: m(owed), actual: m(total),
          evidence: [`Minimum spend you entered: ${m(floor)}`, `Usage on this bill: ${m(net)}`, `Shortfall line: ${m(total)}`],
          why: "Exact arithmetic against the minimum you recorded for this vendor.",
          uncertainty: "Check that the minimum applies per bill and not per quarter or year.",
          action: "Ask for the shortfall to be recalculated against your actual usage.",
          amount: taxOn(inv, l, over),
        }));
      }
    } else if (history.length >= 2) {
      const commit = median(history.map((h) => h.commit.toNumber()));
      const now = net.plus(sum(inv.lineItems.filter((x) => MIN_SPEND.test(x.description)).map((x) => D(x.total))));
      const over = now.minus(D(commit));
      if (over.gt(tol) && over.gte(scaled(2, inv.currency))) {
        out.push(tactic(inv, {
          ruleId: "contract_rate", key: `minspend-${l.id}`, confidence: "medium",
          title: `Usage plus shortfall is above the usual commitment: "${l.description}"`,
          explanation: `Usage plus shortfall normally comes to ${m(str2(D(commit)))}. This bill reaches ${m(now)}.`,
          expected: m(str2(D(commit))), actual: m(now),
          evidence: [`Usual commitment (median of ${history.length} bills): ${m(str2(D(commit)))}`, `This bill: usage ${m(net)} + shortfall ${m(sum(inv.lineItems.filter((x) => MIN_SPEND.test(x.description)).map((x) => D(x.total))))}`],
          why: "With a fixed minimum the two together should be the same every time.",
          uncertainty: "The minimum may have been raised by an agreed change.",
          action: "Ask which minimum the shortfall was worked out from. Enter it on the vendor page so Overbill can check it.",
          amount: taxOn(inv, l, over),
        }));
      }
    } else if (!isKnown(lineKey(l))) {
      out.push(tactic(inv, {
        ruleId: "contract_rate", key: `minspend-${l.id}`, confidence: "low", severity: "low",
        title: `Minimum-spend or shortfall charge: "${l.description}"`,
        explanation: `${m(total)} is billed as a minimum, shortfall or true-up, and no minimum spend is recorded for ${inv.vendorName}.`,
        expected: "A minimum spend written in your contract", actual: m(total),
        evidence: [`Line "${l.description}": ${m(total)}`, "No minimum spend on the vendor page"],
        why: "Shortfall charges are only valid when the contract sets a minimum; Overbill has none to compare with.",
        uncertainty: "If your contract has a minimum, this may be right.",
        action: "Find the minimum in your contract and enter it on the vendor page.",
        amount: taxOn(inv, l, total),
      }));
    }
  }
  return out;
}
