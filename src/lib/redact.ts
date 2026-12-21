import type { AppState } from "./types";

/** Screen-sharing and export masking. Pattern-based: it hides what it recognises, and is not a guarantee that nothing personal remains. */
const PATTERNS: RegExp[] = [
  /\b[A-Z]{2}\d{2}(?: ?[A-Z0-9]{4}){2,7}(?: ?[A-Z0-9]{1,4})?\b/g, // IBAN
  /[\p{L}\p{N}._%+-]+@[\p{L}\p{N}.-]+\.\p{L}{2,}/gu, // email
  /\+\d[\d ()-]{7,}\d/g, // international phone
  /\b(?:account|acct|customer|member|policy|patient|klant|iban)(?:\s*(?:no\.?|number|nummer|id|#))?\s*[:#]?\s*(?=[A-Z-]*\d)[A-Z0-9-]{5,}/gi,
  /\b\d{8,}\b/g, // long account-like numbers
  /\b\d{4} ?[A-Z]{2}\b(?=[ ,]+[A-Z][a-z])/g, // Dutch postcode before a town
  /\b[A-Z]{1,2}\d[A-Z\d]? \d[A-Z]{2}\b/g, // UK postcode
  /\b\d{1,5} (?:[A-Z][\p{L}'-]* ){1,3}(?:Street|St|Road|Rd|Avenue|Ave|Lane|Drive|Boulevard|Way|Court|Close)\b\.?/gu,
  /\b\p{Lu}[\p{L}'-]*(?:straat|laan|weg|plein|gracht|kade|dreef) \d+[a-zA-Z]?\b/gu,
];
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The exact names and numbers this person's data holds: profile, people on medical bills, and invoice numbers. */
export function privateTerms(s: AppState): string[] {
  const first = s.user.name.trim().split(/\s+/)[0] ?? ""; // a note or greeting often uses the first name alone
  const all = [s.user.name, first, s.user.email, s.user.company, ...Object.values(s.medicalBills ?? {}).map((b) => b.forPerson ?? ""), ...s.invoices.map((i) => i.number), ...(s.settings.redactTerms ?? [])];
  return [...new Set(all.map((t) => t.trim()).filter((t) => t.length >= 3))].sort((a, b) => b.length - a.length);
}

export function matcher(terms: string[]): RegExp[] {
  return terms.length ? [new RegExp(`(?<![\\p{L}\\p{N}])(?:${terms.map(escape).join("|")})(?![\\p{L}\\p{N}])`, "giu"), ...PATTERNS] : PATTERNS;
}
export const hasPrivate = (text: string, res: RegExp[]) => res.some((r) => { r.lastIndex = 0; return r.test(text); });
export const maskText = (text: string, res: RegExp[]) => res.reduce((t, r) => t.replace(r, (m) => "*".repeat(Math.min(m.length, 12))), text);
