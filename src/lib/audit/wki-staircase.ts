import { BIK_STAFFEL_DATA } from "../rules-data";
import type { AuditFinding, Invoice } from "../types";
import { priorInvoices } from "./history";
import { D, Decimal, formatMoney, str2 } from "./money";
import { daysBetween, parseISO } from "./normalize";
import type { AuditContext } from "./types";
import { isTaxInclusive, makeFinding } from "./rules/util";

const BIK_WORDS = /\b(incassokosten|buitengerechtelijke\s+kosten|aanmaningskosten|herinneringskosten|administratiekosten\s+incasso|collection\s+fee|dunning\s+fee)\b/i;

/**
 * Dutch statutory sliding scale (staffel) under the Besluit vergoeding voor buitengerechtelijke incassokosten (BIK), with the
 * minimum and cap. The bands and limits come from rules-data (dated, with source).
 */
export function statutoryBikMaxEur(principal: Decimal): Decimal {
  if (principal.lte(0)) return D(0);
  const cfg = BIK_STAFFEL_DATA[BIK_STAFFEL_DATA.length - 1];
  let fee = D(0);
  let lower = 0;
  for (const band of cfg.bands) {
    if (principal.lte(lower)) break;
    const top = band.upTo === null ? principal : Decimal.min(principal, D(band.upTo));
    fee = fee.plus(top.minus(lower).times(band.pct));
    if (band.upTo === null) break;
    lower = band.upTo;
  }
  return Decimal.min(Decimal.max(fee, D(cfg.minimumEur)), D(cfg.maximumEur));
}

export function wkiStaircaseFindings(inv: Invoice, ctx: AuditContext): AuditFinding[] {
  if (inv.currency !== "EUR") return [];
  const feeLines = inv.lineItems.filter((l) => BIK_WORDS.test(l.description) && D(l.total).gt(0));
  if (feeLines.length === 0) return [];

  const out: AuditFinding[] = [];
  const m = (v: string) => formatMoney(v, "EUR");
  // The staffel data is dated: on an invoice from a later year we cannot vouch it is still current.
  const staffelYear = BIK_STAFFEL_DATA[BIK_STAFFEL_DATA.length - 1].year;
  const staleStaffel = Number(inv.date.slice(0, 4)) > staffelYear;

  const chargedFee = feeLines.reduce((acc, l) => acc.plus(D(l.total)), D(0));
  // The invoice total (VAT included) less the fee. The statutory base can be the amount with or without VAT depending on whether the creditor can reclaim it;
  // the larger base gives the larger allowance, so a vendor is never accused on a base that may be too low.
  const principal = Decimal.max(D(0), D(inv.total).minus(chargedFee));
  const maxAllowed = statutoryBikMaxEur(principal);

  // 1. Check whether charged collection costs exceed the exact Dutch statutory BIK staffel
  if (chargedFee.gt(maxAllowed.plus("0.05"))) {
    const excess = chargedFee.minus(maxAllowed);
    out.push(
      makeFinding(inv, {
        ruleId: "unexpected_fee",
        key: "nl-bik-staffel-cap",
        classification: staleStaffel ? "REVIEW_NEEDED" : "LIKELY_ERROR",
        severity: "high",
        title: `Collection fee (${m(str2(chargedFee))}) exceeds Dutch statutory BIK cap (${m(str2(maxAllowed))})`,
        explanation: `Under the Dutch Besluit vergoeding voor buitengerechtelijke incassokosten (BIK), the maximum collection fee on a principal of ${m(str2(principal))} is ${m(str2(maxAllowed))} (15% on first €2,500, min. €40). This invoice charges ${m(str2(chargedFee))} (+${m(str2(excess))} above the legal maximum).`,
        expected: `${m(str2(maxAllowed))} at most (Dutch BIK staffel)`,
        actual: m(str2(chargedFee)),
        difference: formatMoney(str2(excess), "EUR", { signed: true }),
        evidence: [
          `Underlying principal: ${m(str2(principal))}`,
          `Statutory BIK sliding-scale maximum: ${m(str2(maxAllowed))}`,
          `Charged collection/dunning lines: ${feeLines.map((l) => `"${l.description}" (${m(l.total)})`).join(", ")}`,
        ],
        confidence: staleStaffel ? "low" : "medium",
        confidenceReason: staleStaffel
          ? `The BIK staffel held is dated ${staffelYear} and this invoice is from a later year, so the cap may have changed. Verify before disputing.`
          : "Exact arithmetic against the statutory BIK sliding scale, but the principal is inferred from this invoice's total, so the cap is only as reliable as that assumption.",
        uncertainty: "Verify whether the fee covers multiple combined overdue invoices not listed on this single document. The cap is worked out on the invoice total including VAT; if the principal on the original notice is lower, the real cap is lower too.",
        recommendedAction: "Dispute any amount above the statutory BIK cap. Note that collection fees also require a prior 14-day formal notice (14-dagenbrief) and cannot include 21% VAT if the creditor is VAT-registered.",
        amountAtRisk: str2(excess),
      })
    );
  }

  // A statutory collection fee carries no VAT when the creditor can reclaim VAT itself.
  const taxed = feeLines.filter((l) => D(l.taxRate ?? "0").gt(0));
  if (taxed.length && D(inv.taxAmount).gt(0)) {
    const inside = isTaxInclusive(inv, D("0.01"));
    // An invoice-wide discount lowers every line's tax base in proportion, as in the tax check.
    const gross = inv.lineItems.reduce((a, l) => a.plus(D(l.total)), D(0));
    const kept = gross.isZero() ? D(1) : gross.minus(D(inv.discounts)).div(gross);
    const vat = taxed.reduce((acc, l) => { const r = D(l.taxRate!); return acc.plus(D(l.total).times(kept).times(r).div(inside ? r.plus(100) : D(100))); }, D(0));
    out.push(
      makeFinding(inv, {
        ruleId: "unexpected_fee",
        key: "nl-bik-vat",
        classification: "REVIEW_NEEDED",
        severity: "medium",
        title: `VAT charged on a collection fee (${m(str2(vat))})`,
        explanation: "A creditor that is registered for VAT cannot add VAT to the statutory Dutch collection fee (BIK).",
        expected: "No VAT on the collection fee",
        actual: `${m(str2(vat))} VAT`,
        difference: formatMoney(str2(vat), "EUR", { signed: true }),
        evidence: taxed.map((l) => `"${l.description}" (${m(l.total)}) at ${l.taxRate}%`),
        confidence: "medium",
        confidenceReason: "The rate is printed on the collection-fee line.",
        uncertainty: "A creditor that cannot reclaim VAT may add it to the fee.",
        recommendedAction: "Ask for the VAT on the collection fee to be removed, unless the creditor shows it cannot reclaim VAT.",
        amountAtRisk: str2(vat),
      })
    );
  }

  // 2. Check Wet kwaliteit incassodiensten (WKI) cumulative installment stacking within 180 days
  const invDate = parseISO(inv.date);
  if (invDate !== null) {
    const priorBikBills = priorInvoices(inv, ctx).filter((p) => {
      const pDate = parseISO(p.date);
      if (pDate === null || Math.abs(daysBetween(pDate, invDate)) > 180) return false;
      return p.lineItems.some((l) => BIK_WORDS.test(l.description) && D(l.total).gt(0));
    });

    if (priorBikBills.length >= 1) {
      out.push(
        makeFinding(inv, {
          ruleId: "unexpected_fee",
          key: "nl-wki-cumulation",
          classification: "REVIEW_NEEDED",
          severity: "high",
          title: `Possible WKI cumulative collection-fee stacking (${priorBikBills.length + 1} notices in 180 days)`,
          explanation: `${inv.vendorName} has charged collection/dunning fees across ${priorBikBills.length + 1} invoices within 180 days. Under the Dutch Wet kwaliteit incassodiensten (WKI), stacking full €40+ collection fees onto consecutive recurring installments is strictly limited.`,
          expected: "WKI-compliant capped cumulative fee across recurring installments",
          actual: `${priorBikBills.length + 1} separate collection-fee charges in 180 days`,
          difference: formatMoney(str2(chargedFee), "EUR", { signed: true }),
          evidence: [
            `Earlier collection-fee bills: ${priorBikBills.map((p) => `${p.number} (${p.date})`).join(", ")}`,
            `Current bill: ${inv.number} (${inv.date}) charging ${m(str2(chargedFee))}`,
          ],
          confidence: "medium",
          confidenceReason: "Cross-invoice detection of repeated statutory collection charges within a 6-month window.",
          uncertainty: "Separate unrelated contracts with the same vendor may be assessed independently under WKI.",
          recommendedAction: "Ask the vendor or collection agency to recalculate cumulative fees in accordance with the Dutch Wet kwaliteit incassodiensten (WKI) installment cap.",
          amountAtRisk: str2(chargedFee),
        })
      );
    }
  }

  return out;
}
