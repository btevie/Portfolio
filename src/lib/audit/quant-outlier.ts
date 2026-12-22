import { quantOf } from "./quant-config";
import type Decimal from "decimal.js";
import type { AuditFinding, Invoice } from "../types";
import { priorInvoices } from "./history";
import { normalizeDescription } from "./normalize";
import { modifiedZ, robustBaseline } from "../quant/robust";
import { D, formatMoney, str2 } from "./money";
import { lineTaxFactor, makeFinding, withTax } from "./rules/util";
import type { AuditContext } from "./types";

function parseISO(s: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s || "");
  return m ? Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : null;
}

const daysBetween = (a: number, b: number) => Math.round((b - a) / 86_400_000);

function median(sorted: Decimal[]): Decimal {
  const n = sorted.length;
  if (n === 0) return D(0);
  const mid = Math.floor(n / 2);
  return n % 2 === 1 ? sorted[mid] : sorted[mid - 1].plus(sorted[mid]).div(2);
}

/** Relative Size Factor: the largest bill over the second largest. Ten times usually means an extra zero. */
const RSF_LIMIT = 5;
/** Earlier charges of the same line needed before its unit price has a usual range. */
const UNIT_HISTORY = 5;

/** A bill's charged unit prices by line wording, worked out once per bill: every later bill from the vendor asks again. */
const rateCache = new WeakMap<Invoice, { key: string; price: number; one: boolean }[]>();
function ratesOf(i: Invoice) {
  let hit = rateCache.get(i);
  if (!hit) rateCache.set(i, (hit = i.lineItems.filter((l) => l.kind === "item" && D(l.unitPrice).gt(0) && D(l.quantity).gt(0)).map((l) => ({ key: normalizeDescription(l.description), price: Number(l.unitPrice), one: D(l.quantity).eq(1) }))));
  return hit;
}

export function quantOutlierFindings(inv: Invoice, ctx: AuditContext): AuditFinding[] {
  const out: AuditFinding[] = [];
  const curTotal = D(inv.total);
  if (curTotal.lte(0)) return out;

  const m = (v: string | Decimal) => formatMoney(typeof v === "string" ? v : str2(v), inv.currency);
  const prior = priorInvoices(inv, ctx).filter((p) => p.currency === inv.currency && D(p.total).gt(0));

  // 1. Iglewicz-Hoaglin Modified Z-Score (MAD) Robust Outlier Detection
  if (prior.length >= 3) {
    const histTotals = prior.map((p) => D(p.total)).sort((a, b) => a.cmp(b));
    const med = median(histTotals);
    const absDevs = histTotals.map((x) => x.minus(med).abs()).sort((a, b) => a.cmp(b));
    const mad = median(absDevs);

    if (mad.gt("0.50") && curTotal.gt(med)) {
      const modZ = curTotal.minus(med).mul("0.6745").div(mad);
      const zThreshold = D(quantOf(ctx.config).madK); // the multiplier chosen in Quant & Audit Controls (2.0 to 4.0, default 3.5)

      if (modZ.gte(zThreshold)) {
        const excess = curTotal.minus(med);
        out.push(
          makeFinding(inv, {
            ruleId: "price_history",
            key: "quant-mad-outlier",
            classification: modZ.gte(zThreshold.mul("1.4")) ? "LIKELY_ERROR" : "REVIEW_NEEDED",
            severity: modZ.gte(zThreshold.mul("1.4")) ? "high" : "medium",
            title: `Statistical outlier: total is ${modZ.toFixed(1)}σ above ${inv.vendorName}’s median (${m(med)})`,
            explanation: `Using a robust Median Absolute Deviation (MAD) model across ${prior.length} prior bills, ${inv.vendorName}’s typical bill is ${m(med)} (±${m(mad)} MAD). This invoice of ${m(curTotal)} sits at a Modified Z-score of ${modZ.toFixed(2)}.`,
            expected: `~${m(med)} (robust median ± ${m(mad)} MAD)`,
            actual: m(curTotal),
            difference: formatMoney(str2(excess), inv.currency, { signed: true }),
            evidence: [
              `Sample size: ${prior.length} prior ${inv.currency} invoices`,
              `Robust median: ${m(med)} | MAD: ${m(mad)}`,
              `Modified Z-score: ${modZ.toFixed(2)} (threshold: ${zThreshold.toFixed(2)})`,
            ],
            confidence: prior.length >= 5 ? "high" : "medium",
            confidenceReason: "Iglewicz-Hoaglin MAD Modified Z-score resists distortion from single historical spikes.",
            uncertainty: "A legitimate one-off order, annual renewal, or seasonal surge can trigger a statistical outlier.",
            recommendedAction: "Verify whether scope or usage increased proportionally; if not, ask the vendor to justify the variance.",
            amountAtRisk: str2(excess),
          })
        );
      }
    }
  }

  // Relative Size Factor. A hint beside the outlier check, so it never adds money of its own.
  if (prior.length >= 3 && !inv.isCredit) {
    const second = prior.filter((p) => !p.isCredit).reduce((max, p) => (D(p.total).gt(max) ? D(p.total) : max), D(0));
    const rsf = curTotal.div(second);
    if (second.gt(0) && rsf.gte(RSF_LIMIT)) out.push(makeFinding(inv, {
      ruleId: "price_history", key: "quant-rsf", classification: "REVIEW_NEEDED", severity: "medium",
      title: `${rsf.toFixed(1)}× the largest earlier bill from ${inv.vendorName}`,
      explanation: `This bill is ${m(curTotal)}. The largest of the ${prior.length} earlier bills was ${m(second)}. A jump this size is often an extra zero or two charges run together.`,
      expected: `Closer to ${m(second)}`, actual: m(curTotal), difference: formatMoney(str2(curTotal.minus(second)), inv.currency, { signed: true }),
      evidence: [`Relative size factor (largest ÷ second largest): ${rsf.toFixed(2)}, flagged from ${RSF_LIMIT}`],
      confidence: "medium", confidenceReason: "A ratio of the two largest bills from this vendor.",
      uncertainty: "An annual renewal or a one-off order can be many times a normal bill.",
      recommendedAction: "Check the decimal point and the quantities before paying.",
      amountAtRisk: "0.00",
    }));
  }

  // Unit price of each line against its own median and MAD. Total usage can swing; the price per unit should not.
  const earlier = new Map<string, { prices: number[]; allOne: boolean }>();
  for (const p of prior) if (!p.isCredit) for (const r of ratesOf(p)) {
    const e = earlier.get(r.key) ?? { prices: [], allOne: true };
    if (ratesOf(p).some((o) => o.key === r.key && o.price !== r.price)) continue;
    e.prices.push(r.price); e.allOne &&= r.one; earlier.set(r.key, e);
  }
  const tiered = new Set(ratesOf(inv).filter((r, _, all) => all.some((o) => o.key === r.key && o.price !== r.price)).map((r) => r.key));
  for (const line of inv.isCredit ? [] : inv.lineItems) {
    if (tiered.has(normalizeDescription(line.description))) continue;
    const seen = line.kind === "item" ? earlier.get(normalizeDescription(line.description)) : undefined;
    // Always one unit means the "unit price" is just the amount (a lump sum), which the total checks already judge.
    if (!seen || seen.prices.length < UNIT_HISTORY || !D(line.quantity).gt(0) || (seen.allOne && D(line.quantity).eq(1))) continue;
    const history = seen.prices;
    const base = robustBaseline(history)!, rate = Number(line.unitPrice), z = modifiedZ(rate, base);
    // A statistically odd but tiny move (under 2%) is not worth anyone's time.
    if (z < quantOf(ctx.config).madK || rate < base.median * 1.02) continue;
    const usual = D(base.median.toFixed(6)), extra = D(line.unitPrice).minus(usual).times(line.quantity).toDecimalPlaces(2);
    out.push(makeFinding(inv, {
      ruleId: "price_history", key: `quant-unit-mad-${line.id}`, classification: "REVIEW_NEEDED", severity: "medium",
      title: `Unit price of "${line.description}" is above its usual range`,
      explanation: `The price per unit is ${line.unitPrice}. Across ${history.length} earlier charges the middle price was ${usual.toString()}, and this one is far outside their normal spread. This holds however much you used.`,
      expected: `About ${usual.toString()} per unit`, actual: `${line.unitPrice} per unit`, difference: formatMoney(str2(extra), inv.currency, { signed: true }),
      evidence: [`Line "${line.description}": ${history.length} earlier unit prices, median ${usual.toString()}`, `Modified z-score ${z.toFixed(1)}`],
      confidence: "medium", confidenceReason: "Median and MAD of this line's own unit prices.",
      uncertainty: "An agreed price change or a different tier explains some rises.",
      recommendedAction: "Ask which tariff change was announced, and from what date.",
      amountAtRisk: withTax(extra, lineTaxFactor(inv, line.taxRate)),
    }));
  }

  // 2. Rolling 7-Day Split-Invoice / Structuring Circumvention
  const invDate = parseISO(inv.date);
  if (invDate !== null && prior.length >= 1) {
    const cluster = prior.filter((p) => {
      const pDate = parseISO(p.date);
      return pDate !== null && Math.abs(daysBetween(pDate, invDate)) <= 7 && p.id !== inv.id && p.number.trim().toLowerCase() !== inv.number.trim().toLowerCase();
    });

    if (cluster.length >= 2) {
      const clusterSum = cluster.reduce((acc, p) => acc.plus(D(p.total)), curTotal);
      const nearMirror = cluster.some((p) => D(p.total).minus(curTotal).abs().lte(curTotal.mul("0.15")));
      if (nearMirror || (cluster.length >= 2 && clusterSum.gte(500))) {
        out.push(
          makeFinding(inv, {
            ruleId: "duplicate_invoice",
            key: "quant-split-structuring",
            classification: "REVIEW_NEEDED",
            severity: "high",
            title: `Split-billing cluster: ${cluster.length + 1} invoices from ${inv.vendorName} within 7 days (${m(clusterSum)} total)`,
            explanation: `${inv.vendorName} issued ${cluster.length + 1} separate invoices totaling ${m(clusterSum)} within 7 days. Vendors sometimes split one engagement or re-bill the same work under a new invoice number.`,
            expected: "Single consolidated invoice or distinct documented deliveries",
            actual: `${cluster.length + 1} invoices in ≤7 days totaling ${m(clusterSum)}`,
            difference: formatMoney(str2(curTotal), inv.currency, { signed: true }),
            evidence: [
              `Current invoice: ${inv.number} (${inv.date}) for ${m(curTotal)}`,
              ...cluster.map((c) => `Nearby invoice: ${c.number} (${c.date}) for ${m(c.total)}`),
            ],
            confidence: "medium",
            confidenceReason: "Temporal clustering analysis across a rolling 7-day window.",
            uncertainty: "Separate urgent orders or split shipments in the same week can legitimately produce multiple invoices.",
            recommendedAction: "Confirm each invoice in this 7-day cluster corresponds to separate goods or services before paying.",
            amountAtRisk: str2(curTotal),
          })
        );
      }
    }
  }

  // 3. Nigrini Psychological Barrier / Manual Padding Check
  const barriers = [50, 100, 200, 250, 500, 1000, 2500, 5000];
  for (const line of inv.lineItems) {
    const lt = D(line.total);
    if (lt.lt(48)) continue;
    const hitBarrier = barriers.find((b) => D(b).minus(lt).gt(0) && D(b).minus(lt).lte(5) && D(b).gte(100));
    if (hitBarrier && (inv.medical || line.kind === "fee" || /consult|admin|fee|service|toeslag|kosten|misc/i.test(line.description))) {
      out.push(
        makeFinding(inv, {
          ruleId: "unexpected_fee",
          key: `quant-barrier-${line.id}`,
          classification: "REVIEW_NEEDED",
          severity: "low",
          title: `Threshold-hugging charge: "${line.description}" (${m(lt)}) sits just under ${m(D(hitBarrier))}`,
          explanation: `Line item "${line.description}" (${m(lt)}) sits just beneath the round ${m(D(hitBarrier))} threshold. That is a common sign of estimated lump-sum pricing rather than metered billing.`,
          expected: "Metered or itemized rate breakdown",
          actual: `${m(lt)} (just under ${m(D(hitBarrier))})`,
          difference: formatMoney(str2(lt), inv.currency, { signed: true }),
          evidence: [
            `Line item: "${line.description}" = ${m(lt)}`,
            `Nearest round barrier: ${m(D(hitBarrier))}`,
          ],
          confidence: "low",
          confidenceReason: "Nigrini digit-clustering heuristic on non-retail service/fee lines.",
          uncertainty: "Fixed-tier packages can legitimately end in .95 or .99.",
          recommendedAction: "Ask for an itemized breakdown of hours, units, or rate schedule behind this lump-sum charge.",
          amountAtRisk: withTax(lt, lineTaxFactor(inv, line.taxRate)),
        })
      );
      break;
    }
  }

  // A higher total and higher unit prices on the same bill are one increase seen twice, so only the larger view keeps its money.
  const whole = out.findIndex((f) => f.id.endsWith("quant-mad-outlier"));
  if (whole >= 0) {
    const units = out.filter((f) => f.id.includes("quant-unit-mad-"));
    const unitSum = units.reduce((a, f) => a.plus(D(f.amountAtRisk)), D(0));
    if (unitSum.gt(out[whole].amountAtRisk)) out[whole] = { ...out[whole], amountAtRisk: "0.00" };
    else for (const u of units) out[out.indexOf(u)] = { ...u, amountAtRisk: "0.00" };
  }

  return out;
}
