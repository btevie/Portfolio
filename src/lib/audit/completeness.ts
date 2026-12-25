/**
 * Proof of absence: "nothing found" only counts when there was something to look at. A bill read from a file cannot be Clean while an
 * anchor is missing, a core check did not run, or a line's figure has no sealed (SHA-256) source on the page. It claims no money; the
 * person can dismiss it after looking, which is their sign-off.
 */
import { figure } from "../extraction/column-bind";
import { sha256Hex } from "../state-ledger";
import type { AuditFinding, Invoice, LineProof, ProofField, RuleId } from "../types";
import { D, isValidDecimal } from "./money";
import { parseISO } from "./normalize";
import { makeFinding } from "./rules/util";
import { residualOf } from "./verified";

type Span = NonNullable<LineProof["fields"][ProofField]["span"]>;
export const spanHash = (s: Span): string => sha256Hex(JSON.stringify([s.page ?? 0, s.start, s.end, s.text]));

export const sealSpans = (proofs: readonly LineProof[]): LineProof[] => proofs.map((p) => ({
  ...p, fields: Object.fromEntries(Object.entries(p.fields).map(([k, f]) => [k, f.span ? { ...f, span: { ...f.span, sha256: spanHash(f.span) } } : f])) as LineProof["fields"],
}));

const CORE: RuleId[] = ["arithmetic", "duplicate_invoice"];

/** What is missing, in plain words. Empty: the bill may be called Clean. Bills saved before spans were sealed are not judged. */
export function completenessGaps(inv: Invoice, disabled: readonly RuleId[] = []): string[] {
  if (inv.source !== "upload" || inv.isCredit || !inv.proofVersion || inv.extraction === "mock") return [];
  const gaps: string[] = [];
  if (!inv.vendorName.trim()) gaps.push("No vendor name.");
  if (!inv.number.trim()) gaps.push("No invoice number.");
  if (parseISO(inv.date) === null) gaps.push("No readable invoice date.");
  if (!isValidDecimal(inv.total)) gaps.push("No readable total.");
  for (const id of CORE) if (disabled.includes(id)) gaps.push(`The ${id.replace("_", " ")} check is switched off.`);
  if (!inv.lineItems.length) return isValidDecimal(inv.total) && D(inv.total).isZero() ? gaps : [...gaps, "No line items, so the lines were not checked."];
  // Figures the person has confirmed against the bill stand on their word, not on the reader's spans.
  if (inv.figuresConfirmed && inv.figuresConfirmed === residualOf(inv)?.stamp) return gaps;
  const proofs = new Map((inv.lineProofs ?? []).map((p) => [p.line, p]));
  // A spreadsheet import has columns and no page text, so there is nothing to point into.
  const structured = inv.extraction !== "ocr" && inv.extraction !== "pdf" && [...proofs.values()].every((p) => p.fields.total.tier === "read" && !p.fields.total.span);
  inv.lineItems.forEach((l, i) => {
    const p = proofs.get(i), s = p?.fields.total.span;
    if (!p) gaps.push(`Line ${i + 1} has no record of where it was read.`);
    else if (structured) return;
    else if (!s) gaps.push(`Line ${i + 1}: the amount ${l.total} was not found on the page.`);
    else {
      const read = figure(s.text.replace(/'/g, ""));
      if (s.sha256 !== spanHash(s) || read === null || !isValidDecimal(read) || !D(read).abs().eq(D(l.total).abs())) gaps.push(`Line ${i + 1}: the saved source no longer matches ${l.total}.`);
    }
  });
  return gaps;
}

export function completenessFindings(inv: Invoice, disabled: readonly RuleId[]): AuditFinding[] {
  const gaps = completenessGaps(inv, disabled);
  if (!gaps.length) return [];
  return [makeFinding(inv, {
    // The gaps are part of the id, so dismissing one set does not hide a different one later.
    ruleId: "arithmetic", key: `completeness-${sha256Hex(gaps.join("|")).slice(0, 8)}`, classification: "REVIEW_NEEDED", severity: "low",
    title: "Not proven clean: parts of this bill could not be checked",
    explanation: `${gaps.slice(0, 6).join(" ")}${gaps.length > 6 ? ` And ${gaps.length - 6} more.` : ""}`,
    expected: "Every anchor and line amount traced to the bill", actual: `${gaps.length} gap${gaps.length === 1 ? "" : "s"}`, difference: "Not checked",
    evidence: gaps.slice(0, 20),
    confidence: "low", confidenceReason: "This says what was not checked. It is not a claim against the vendor.",
    uncertainty: "The bill may be perfectly correct.",
    recommendedAction: "Compare the named parts with the original, then dismiss this if they match.",
    amountAtRisk: "0.00",
  })];
}
