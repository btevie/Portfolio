import { z } from "zod";
import { cleanAiText } from "../ai-guard";
import { MAX_DESC_CHARS } from "../types";
import { D, isValidDecimal } from "../../audit/money";
import { datesInText } from "../source-marks";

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
  | { kind: "contract_rate"; match: string; unitPrice: string; unit: string; /** The line of the bill that states it. */ evidence: string }
  | { kind: "renewal"; date: string; noticeDays?: number; evidence: string };

const numbers = (s: string) => new Set(s.match(/\d+(?:[.,]\d+)*/g) ?? []);

/**
 * Replaces descriptions only. Quantity, unit price and line total are never read from the answer. A rewrite is refused when it does not stay
 * the same size of text, drops everything, or contains a number the original did not (a figure cannot ride in through the wording).
 */
export function applyDescriptions<L extends { description: string }>(lines: L[], answer: Pick<EnrichAnswer, "descriptions">): { lines: L[]; changed: { line: number; from: string; to: string }[] } {
  const out = lines.map((l) => ({ ...l })), changed: { line: number; from: string; to: string }[] = [], seen = new Set<number>();
  for (const d of answer.descriptions) {
    const orig = lines[d.i];
    if (!orig || seen.has(d.i)) continue;
    const to = d.text.trim();
    if (!to || to === orig.description || to.length > MAX_DESC_CHARS) continue;
    const had = numbers(orig.description), now = numbers(to);
    if ([...now].some((n) => !had.has(n)) || [...had].some((n) => !now.has(n))) continue; // no number added, none dropped
    seen.add(d.i);
    out[d.i].description = to;
    changed.push({ line: d.i, from: orig.description, to });
  }
  return { lines: out, changed };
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
    const hit = lines.find((l) => l.toLowerCase().includes(match) && [...l.matchAll(/\d{1,3}(?:[.,' ]\d{3})+(?:[.,]\d{1,2})?|\d+(?:[.,]\d+)?/g)].some((m) => amountDigits(m[0]) === want));
    if (hit) out.push({ kind: "contract_rate", match: r.match.trim(), unitPrice: D(price).toFixed(2), unit: r.unit.trim(), evidence: hit.trim().slice(0, 200) });
  }
  const ren = answer.renewal;
  if (ren && /^\d{4}-\d{2}-\d{2}$/.test(ren.date)) {
    const hit = datesInText(billText, ren.date);
    if (hit) out.push({ kind: "renewal", date: ren.date, ...(ren.noticeDays != null ? { noticeDays: ren.noticeDays } : {}), evidence: hit.slice(0, 200) });
  }
  return out;
}
