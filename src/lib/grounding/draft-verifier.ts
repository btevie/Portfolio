import { extractFigures, type FigureKind } from "./figures";
import { verifySpan, type SourceSpan } from "./span";
import { vendorHref } from "../private-ref";

/**
 * The last gate before a dispute draft is shown: every amount, date, reference code, statute reference and percentage in the text
 * must already appear in the verified structured record the draft was built from. A figure that does not is reported, not trusted,
 * whether it came from a template, a model, or an edit. Nothing here changes the text.
 */
export interface Violation { kind: FigureKind; text: string; index: number; reason: string }
export interface DraftCheck { ok: boolean; violations: Violation[]; checked: number }

/** The verified record as text and values. Everything in `corpus` is data that already passed the deterministic checks. */
export interface VerifiedRecord { corpus: readonly string[]; /** Extra exact values (ISO dates, minor-unit amounts as strings) to accept. */ dates?: readonly string[]; minor?: readonly string[]; codes?: readonly string[] }

const REASON: Record<FigureKind, string> = {
  amount: "This amount is not on the bill or in the check results.",
  date: "This date is not on the bill or in the check results.",
  code: "This reference or rule is not on the bill or in the check results.",
  rate: "This percentage is not on the bill or in the check results.",
};

/** Reads the verified record once and returns a cheap checker, so a draft can be re-checked on every keystroke. */
export function prepareVerifier(rec: VerifiedRecord): (draft: string, dismissed?: ReadonlySet<string>) => DraftCheck {
  const known: Record<FigureKind, Set<string>> = { amount: new Set(rec.minor), date: new Set(rec.dates), code: new Set((rec.codes ?? []).map((c) => c.toUpperCase())), rate: new Set() };
  for (const text of rec.corpus) for (const f of extractFigures(text, true)) for (const r of f.readings) known[f.kind].add(r);
  return (draft, dismissed) => {
    const found = extractFigures(draft);
    const violations: Violation[] = [];
    for (const f of found) {
      if (f.readings.some((r) => known[f.kind].has(r)) || dismissed?.has(f.text)) continue;
      violations.push({ kind: f.kind, text: f.text, index: f.index, reason: REASON[f.kind] });
    }
    return { ok: violations.length === 0, violations, checked: found.length };
  };
}

export const verifyDraft = (draft: string, rec: VerifiedRecord, dismissed?: ReadonlySet<string>): DraftCheck => prepareVerifier(rec)(draft, dismissed);

export const draftWarning = (c: DraftCheck): string | null =>
  c.ok ? null : `${c.violations.length} figure${c.violations.length === 1 ? "" : "s"} in this note ${c.violations.length === 1 ? "is" : "are"} not on the bill or in the checks: ${[...new Set(c.violations.map((v) => v.text))].slice(0, 5).join(", ")}. Check ${c.violations.length === 1 ? "it" : "them"} before sending.`;

/** A citation as shown to the person: it must point at something that exists in the record. */
export interface CitationLike { kind: string; label: string; detail: string; anchor?: string; href?: string }
export interface CitationRecord { lineIds: readonly string[]; invoiceIds: readonly string[]; vendorId?: string; dates: readonly string[] }

/** Splits citations into those that point at a real line, date, earlier bill or vendor, and those that do not (fabricated or stale). */
export function verifyCitations<C extends CitationLike>(cites: readonly C[], rec: CitationRecord): { valid: C[]; rejected: { cite: C; reason: string }[] } {
  const valid: C[] = [], rejected: { cite: C; reason: string }[] = [];
  const lineAnchor = (a: string) => a.startsWith("src-line-") ? a.slice(9) : null;
  for (const c of cites) {
    let why = "";
    const line = c.anchor ? lineAnchor(c.anchor) : null;
    if (c.kind === "line" && (line === null || !rec.lineIds.includes(line))) why = "It points at a line that is not on this bill.";
    else if (c.kind === "date" && !extractFigures(c.detail).some((f) => f.kind === "date" && f.readings.some((r) => rec.dates.includes(r)))) why = "That date is not on this bill.";
    else if (c.kind === "history" && !(c.href && rec.invoiceIds.some((id) => c.href === `/invoices/${id}`))) why = "That earlier bill is not in your records.";
    else if (c.kind === "contract" && c.href && rec.vendorId && c.href !== vendorHref(rec.vendorId)) why = "That agreement belongs to another vendor.";
    if (why) rejected.push({ cite: c, reason: why }); else valid.push(c);
  }
  return { valid, rejected };
}

/** A model-supplied quote that claims a place in the source: real only if that text is really there. */
export const quoteIsReal = (source: string, span: SourceSpan | undefined, pages?: readonly string[]): boolean => verifySpan(source, span, pages);
