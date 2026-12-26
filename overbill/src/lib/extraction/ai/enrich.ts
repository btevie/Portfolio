import { z } from "zod";
import { cleanAiText } from "../ai-guard";
import { MAX_DESC_CHARS } from "../types";
import { D, isValidDecimal } from "../../audit/money";
import { datesInText } from "../source-marks";
import { anchorText, verifySpan, type SourceSpan } from "../../grounding/span";

/**
 * What the optional local AI is allowed to do, and nothing else: tidy the wording of line descriptions, and PROPOSE agreed rates or a renewal date.
 * It never reads, computes or changes an amount. Every function here takes the model's answer as untrusted and returns only what survives a deterministic check.
 */
const text = (max: number) => z.string().max(max * 4).transform((s) => cleanAiText(s, max));
export const EnrichAnswerSchema = z.object({
  descriptions: z.array(z.object({ i: z.number().int().min(0).max(500), text: text(MAX_DESC_CHARS) })).max(200),
  contractRates: z.array(z.object({ match: text(80), unitPrice: z.string().max(30), unit: text(30) })).max(10),
  renewal: z.object({ date: z.string().max(10), noticeDays: z.number().int().min(0).max(730).nullable() }).nullable(),
});
export type EnrichAnswer = z.infer<typeof EnrichAnswerSchema>;

export type RuleProposal =
  | { kind: "contract_rate"; match: string; unitPrice: string; unit: string; /** The line of the bill that states it. */ evidence: string; /** Where that line sits in the text it was read from. */ span: SourceSpan }
  | { kind: "renewal"; date: string; noticeDays?: number; evidence: string; span: SourceSpan };

const numbers = (s: string) => new Set(s.match(/\d+(?:[.,]\d+)*/g) ?? []);

/**
 * Replaces descriptions only. Quantity, unit price and line total are never read from the answer. A rewrite is refused when it does not stay
 * the same size of text, drops everything, or contains a number the original did not (a figure cannot ride in through the wording).
 */
export function applyDescriptions<L extends { description: string }>(lines: L[], answer: Pick<EnrichAnswer, "descriptions">, source?: string): { lines: L[]; changed: { line: number; from: string; to: string; span?: SourceSpan }[]; needsReview: number } {
  const out = lines.map((l) => ({ ...l })), changed: { line: number; from: string; to: string; span?: SourceSpan }[] = [], seen = new Set<number>();
  let needsReview = 0;
  for (const d of answer.descriptions) {
    const orig = lines[d.i];
    if (!orig || seen.has(d.i)) continue;
    const to = d.text.trim();
    if (!to || to === orig.description || to.length > MAX_DESC_CHARS) continue;
    const had = numbers(orig.description), now = numbers(to);
    if ([...now].some((n) => !had.has(n)) || [...had].some((n) => !now.has(n))) continue; // no number added, none dropped
    // Grounded: a reworded line is only kept when the original it replaces is really in the document. Otherwise the original stays and the line is left for the person.
    const span = source === undefined ? undefined : anchorText(source, orig.description) ?? undefined;
    if (source !== undefined && !span) { needsReview++; continue; }
    seen.add(d.i);
    out[d.i].description = to;
    changed.push({ line: d.i, from: orig.description, to, ...(span ? { span } : {}) });
  }
  return { lines: out, changed, needsReview };
}

const digitsOnly = (s: string) => s.replace(/[^\d]/g, "");
/** "1,234.56", "1.234,56", "1 234,56" and "12.5" as the digits of a two-decimal amount. */
function amountDigits(raw: string): string | null {
  const t = raw.replace(/[' ]/g, ""), last = Math.max(t.lastIndexOf("."), t.lastIndexOf(","));
  const dec = last >= 0 && t.length - last - 1 <= 2 ? t.slice(last + 1) : "", whole = (last >= 0 && dec ? t.slice(0, last) : t).replace(/[.,]/g, "");
  if (!whole) return null;
  try { return digitsOnly(D(dec ? `${whole}.${dec}` : whole).toFixed(2)); } catch { return null; }
}

/**
 * Keeps a proposal only when the bill's own text backs it: the rate must be a positive amount printed on a line that also contains the match words,
 * and a renewal date must appear in the text. The person still confirms each one before anything is saved.
 */
export function vetRules(answer: Pick<EnrichAnswer, "contractRates" | "renewal">, billText: string): RuleProposal[] {
  const lines = billText.split("\n"), out: RuleProposal[] = [];
  for (const r of answer.contractRates) {
    const price = r.unitPrice.trim().replace(",", ".");
    if (!isValidDecimal(price) || !D(price).gt(0) || !r.match.trim() || !r.unit.trim()) continue;
    const want = digitsOnly(D(price).toFixed(2)), match = r.match.trim().toLowerCase();
    // The quoted evidence is the stretch of the line holding the words and the rate, so a long line is not cut before the figure.
    let evidence: string | null = null;
    for (const l of lines) {
      const at = l.toLowerCase().indexOf(match);
      if (at < 0) continue;
      const tok = [...l.matchAll(/\d{1,3}(?:[.,' ]\d{3})+(?:[.,]\d{1,2})?|\d+(?:[.,]\d+)?/g)].find((m) => amountDigits(m[0]) === want);
      if (!tok) continue;
      const from = Math.max(0, Math.min(at, tok.index ?? 0) - 10), to = Math.min(l.length, Math.max(at + match.length, (tok.index ?? 0) + tok[0].length) + 10);
      if (to - from <= 200) { evidence = l.slice(from, to).trim(); break; }
    }
    const span = evidence ? anchorText(billText, evidence) : null;
    if (evidence && span) out.push({ kind: "contract_rate", match: r.match.trim(), unitPrice: D(price).toFixed(2), unit: r.unit.trim(), evidence, span });
  }
  const ren = answer.renewal;
  if (ren && /^\d{4}-\d{2}-\d{2}$/.test(ren.date)) {
    const hit = datesInText(billText, ren.date);
    const span = hit && datesInText(hit.slice(0, 200), ren.date) ? anchorText(billText, hit.slice(0, 200)) : null; // a line cut before its date is not evidence
    if (hit && span) out.push({ kind: "renewal", date: ren.date, ...(ren.noticeDays != null ? { noticeDays: ren.noticeDays } : {}), evidence: hit.slice(0, 200), span });
  }
  return out;
}

/**
 * Checks a proposal that arrived from somewhere else (the local AI route) against the text on this page, so nothing is trusted on the way:
 * the quoted span must be that text, the rate must be printed in it, and a renewal date must be written in it.
 */
export function proposalIsGrounded(p: RuleProposal, billText: string): boolean {
  if (!p || typeof p !== "object" || !verifySpan(billText, p.span)) return false;
  if (p.kind === "contract_rate") {
    if (!isValidDecimal(p.unitPrice) || !D(p.unitPrice).gt(0) || !p.match?.trim() || !p.unit?.trim()) return false;
    const want = digitsOnly(D(p.unitPrice).toFixed(2));
    return p.span.text.toLowerCase().includes(p.match.trim().toLowerCase()) && [...p.span.text.matchAll(/\d{1,3}(?:[.,' ]\d{3})+(?:[.,]\d{1,2})?|\d+(?:[.,]\d+)?/g)].some((m) => amountDigits(m[0]) === want);
  }
  if (p.kind === "renewal") return /^\d{4}-\d{2}-\d{2}$/.test(p.date) && datesInText(p.span.text, p.date) !== null;
  return false;
}
