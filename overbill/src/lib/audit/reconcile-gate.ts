/**
 * The hold that unverified figures put on verdicts (what counts as verified is in ./verified.ts). While a bill is held the audit
 * makes no overcharge claim from its figures, until the person fixes the field or says the bill really prints it that way.
 */
import type { AuditFinding, Invoice } from "../types";
import { exact, toMinor } from "../engine/minor";
import { solveSignFlips } from "../../quant/detect/signFlips";
import { formatMoney } from "./money";
import { makeFinding } from "./rules/util";
import { holdOf } from "./verified";

export * from "./verified";

const hints = new WeakMap<Invoice, string[]>();
/** Figures whose flipped sign would close the gap, as lines to check. Proposals only: nothing is changed. Bills are replaced, never edited, so this is kept per object. */
function signHints(inv: Invoice, residualMinor: bigint): string[] {
  let out = hints.get(inv);
  if (out) return out;
  const figures = inv.lineItems.map((l, i) => ({ id: l.id, label: `line ${i + 1} "${l.description.slice(0, 60)}"`, amountMinor: toMinor(l.total, inv.currency) }));
  figures.push({ id: "discounts", label: "the discount", amountMinor: -toMinor(inv.discounts || "0", inv.currency) });
  const r = solveSignFlips(figures, residualMinor);
  out = r.proposals.map((p) => `Needs review: it would add up to the cent if the sign of ${p.labels.join(" and ")} were flipped.`);
  if (r.limit === "too_many_figures") out.push("Too many lines to test for a flipped sign.");
  hints.set(inv, out);
  return out;
}
export const RECONCILIATION_CODE = "RECONCILIATION_MISMATCH";

/** The size of the gap as money, without its sign. */
export const gapText = (difference: string, currency: Invoice["currency"]) => formatMoney(difference.replace(/^-/, ""), currency);

const CLAIM_RULES = new Set(["arithmetic", "tax", "price_history", "contract_rate", "unexpected_fee", "duplicate_line", "duplicate_invoice"]);
/** Rules whose every statement is about the figures themselves, money or not: a "price rise" read off an unverified figure is not one. */
const FIGURE_RULES = new Set(["arithmetic", "tax", "price_history", "contract_rate", "duplicate_line"]);

/**
 * Turns overcharge claims into "Needs quick review" with no money at stake, and adds the one finding that says why.
 * Findings that claim no money and do not rest on the figures (payee changes, dates) are left exactly as they are.
 */
export function applyHold(inv: Invoice, findings: AuditFinding[]): AuditFinding[] {
  const hold = holdOf(inv);
  if (!hold) return findings;
  const mismatch = hold.reasons.includes("mismatch"), r = hold.residual;
  const money = (v: string) => formatMoney(v, inv.currency);
  const kept = findings.filter((f) => !(mismatch && f.id.endsWith(":arithmetic:total"))).map((f): AuditFinding => {
    const claims = FIGURE_RULES.has(f.ruleId) || (f.ruleId === "dates" && f.classification === "LIKELY_ERROR" && hold.reasons.includes("bad_date")) || exact(f.amountAtRisk)[0] > BigInt(0) || (f.classification === "LIKELY_ERROR" && CLAIM_RULES.has(f.ruleId));
    return claims ? { ...f, title: `Needs quick review: ${f.title}`, classification: "REVIEW_NEEDED", severity: "low", confidence: "low", confidenceReason: "Held until the figures read from this bill are confirmed.", amountAtRisk: "0.00" } : f;
  });
  const photo = hold.reasons.includes("low_ocr");
  const named = hold.fields.map((f) => f.label).join(", ");
  const note = makeFinding(inv, {
    ruleId: "arithmetic", key: "reconciliation", classification: "REVIEW_NEEDED", severity: "medium",
    title: mismatch ? `Needs quick review: the total is off by ${gapText(r!.difference, inv.currency)}` : photo ? "Needs quick review: the photo was hard to read" : `Needs quick review: check ${named}`,
    explanation: mismatch
      ? `The lines, tax, fees and discounts come to ${money(r!.expected)}, but the bill total reads ${money(r!.stated)}. No overcharge is claimed until a line is fixed or you confirm the bill prints these figures.`
      : photo ? "Some words on this photo were read with low confidence. No overcharge is claimed until you have compared the figures with the bill."
      : `${hold.fields.map((f) => `${f.label}: ${f.why}`).join(" ")} No overcharge is claimed until this is settled.`,
    expected: r ? money(r.expected) : "Lines that add up to the total", actual: money(r ? r.stated : inv.total), difference: r ? money(r.difference) : "Not checked",
    evidence: [...(r ? [`Recomputed from the lines: ${r.expected}`, `Stated total: ${r.stated}`] : []), ...(mismatch ? signHints(inv, r!.residualMinor) : []), ...hold.fields.map((f) => `Not verified, ${f.label}: ${f.why}`)],
    confidence: "low", confidenceReason: "A figure may have been misread, or the bill may carry a line that was not captured.",
    uncertainty: "This can be a reading problem rather than anything the vendor did.",
    recommendedAction: "Compare the named fields with the original, fix the one that differs, or confirm the figures are as printed.",
    amountAtRisk: "0.00",
  });
  return [note, ...kept];
}
