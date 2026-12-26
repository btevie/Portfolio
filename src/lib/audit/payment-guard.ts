import type { AuditFinding, Invoice } from "../types";
import { priorInvoices } from "./history";
import { D, formatMoney, str2 } from "./money";
import type { AuditContext } from "./types";
import { makeFinding } from "./rules/util";

import { findPaymentReferences } from "../payment-refs";
import { findIbans, isKnownIbanCountry, isValidIban, normalizeIban } from "../iban-guard";

export { normalizeIban };
/** ISO 13616 Mod-97 check plus the country's fixed length, on the normalised (NFKC, no invisible characters) number. */
export const isValidIbanMod97 = isValidIban;

export function extractIbans(inv: Invoice): string[] {
  // "PO12 STANDARD SUPPORT" starts like an account number but names no country that issues them: ordinary text.
  return [...new Set(findIbans([inv.number, inv.payDetails?.iban ?? "", ...inv.lineItems.map((l) => l.description)].join(" \n ")).filter(isKnownIbanCountry))];
}

/** A payment reference or bill-slip number whose check digits do not hold: paid as printed, it may not be matched to the bill, or may go astray. */
export function paymentReferenceFindings(inv: Invoice): AuditFinding[] {
  const text = [inv.payDetails?.reference ?? "", inv.number, ...inv.lineItems.map((l) => l.description)].join(" \n ");
  return findPaymentReferences(text).filter((h) => !h.valid).map((h) => makeFinding(inv, {
    ruleId: "unexpected_fee", key: `ref-${h.scheme}-${h.raw.replace(/\W/g, "")}`,
    classification: "REVIEW_NEEDED", severity: "medium",
    title: `${h.label} fails its check digits (${h.raw})`,
    explanation: `The ${h.label.toLowerCase()} "${h.raw}" on this bill does not pass its own check. ${h.why} That usually means a typing or copying mistake, and a payment sent with it may not be matched to this bill.`,
    expected: "A reference whose check digits hold", actual: h.raw, difference: "Failed check digits",
    evidence: [`Found: ${h.raw}`, h.why],
    confidence: "medium", confidenceReason: "Deterministic check-digit test of the reference scheme.",
    uncertainty: "The text may have been misread (O for 0, 1 for I), or the vendor may use its own numbering that only looks like this scheme.",
    recommendedAction: "Compare the reference with the original bill, or ask the vendor, before you pay.",
  }));
}

export function paymentGuardFindings(inv: Invoice, ctx: AuditContext): AuditFinding[] {
  return [...ibanGuardFindings(inv, ctx), ...paymentReferenceFindings(inv)];
}

function ibanGuardFindings(inv: Invoice, ctx: AuditContext): AuditFinding[] {
  const out: AuditFinding[] = [];
  const currentIbans = extractIbans(inv);
  if (currentIbans.length === 0) return out;

  const m = (v: string) => formatMoney(v, inv.currency);

  // 1. Check ISO 13616 Mod-97 mathematical checksum on every detected IBAN
  for (const iban of currentIbans) {
    if (!isValidIbanMod97(iban)) {
      out.push(
        makeFinding(inv, {
          ruleId: "unexpected_fee",
          key: `iban-mod97-${iban}`,
          classification: "LIKELY_ERROR",
          severity: "high",
          title: `Invalid IBAN checksum (${iban})`,
          explanation: `The IBAN "${iban}" printed on this invoice fails the ISO 13616 Mod-97 mathematical check-digit test. That means a typo or a changed payment instruction.`,
          expected: "Valid ISO 13616 Mod-97 IBAN",
          actual: iban,
          difference: "Failed Mod-97 checksum",
          evidence: [`Detected IBAN: ${iban}`, "Check digits do not satisfy mod 97 = 1"],
          confidence: "high",
          confidenceReason: "Deterministic ISO 13616 Mod-97 checksum verification.",
          uncertainty: "Verify that OCR or text copy did not misread a character (such as O vs 0 or I vs 1).",
          recommendedAction: "Do not transfer funds to this IBAN until you confirm the exact account number on the original document or with the vendor.",
          amountAtRisk: str2(D(inv.total)),
        })
      );
    }
  }

  // 2. Vendor Bank-Account Swap (Business Email Compromise / Invoice Hijacking) check
  const prior = priorInvoices(inv, ctx);
  // An account is trusted only if it is the first one this vendor ever used on file, or it has been used on at least two earlier invoices.
  // An account that appeared for the first time on a later invoice (a possible swap) therefore keeps being flagged on the next invoice too,
  // instead of becoming "known" just because the unconfirmed invoice is now history.
  const historicalIbans = new Set<string>();
  const uses = new Map<string, number>();
  let baselineSeen = false;
  for (const p of prior) {
    const valid = [...new Set(extractIbans(p).filter(isValidIbanMod97))];
    if (!valid.length) continue;
    for (const oldIban of valid) uses.set(oldIban, (uses.get(oldIban) ?? 0) + 1);
    if (!baselineSeen) { baselineSeen = true; valid.forEach((i) => historicalIbans.add(i)); }
  }
  for (const [iban, n] of uses) if (n >= 2) historicalIbans.add(iban);

  if (historicalIbans.size > 0) {
    for (const iban of currentIbans) {
      if (isValidIbanMod97(iban) && !historicalIbans.has(iban)) {
        const knownList = [...historicalIbans].join(", ");
        out.push(
          makeFinding(inv, {
            ruleId: "unexpected_fee",
            key: `iban-swap-${iban}`,
            classification: "LIKELY_ERROR",
            severity: "high",
            title: `IBAN changed: verify before paying (${inv.vendorName})`,
            explanation: `This invoice lists IBAN ${iban}, whereas earlier bills from ${inv.vendorName} used ${knownList}. Sudden IBAN changes are a primary indicator of invoice-hijacking fraud (Business Email Compromise).`,
            expected: knownList,
            actual: iban,
            difference: m(inv.total),
            evidence: [
              `Previous verified IBAN(s) for ${inv.vendorName}: ${knownList}`,
              `New IBAN on invoice ${inv.number}: ${iban}`,
            ],
            confidence: "high",
            confidenceReason: "Direct comparison against historical IBANs recorded for this vendor.",
            uncertainty: "Vendors occasionally switch banks or use a factoring/escrow account.",
            recommendedAction: "Call the vendor using a known phone number (not the number on this PDF) to confirm the bank change before paying.",
            amountAtRisk: str2(D(inv.total)),
          })
        );
      }
    }
  }

  return out;
}
