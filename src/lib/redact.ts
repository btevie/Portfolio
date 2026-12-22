import type { AppState } from "./types";

/** Screen-sharing and export masking. Pattern-based: it hides what it recognises, and is not a guarantee that nothing personal remains. */
const PATTERNS: RegExp[] = [
  /\b[A-Z]{2}\d{2}(?: ?[A-Z0-9]{4}){2,7}(?: ?[A-Z0-9]{1,4})?\b/g, // IBAN
  /[\p{L}\p{N}._%+-]+@[\p{L}\p{N}.-]+\.\p{L}{2,}/gu, // email
  /\+\d[\d ()-]{7,}\d/g, // international phone
  // Card tails and full card numbers. The IBAN mask ("NL•• •••• 4300") is left as it is.
  /(?<![•*])(?<![A-Z]{2})(?<![A-Z]{2}•• )(?:(?:\*{2,}|•{2,}|[xX]{4})[ -]?){1,4}\d{3,4}(?!\d)/g,
  /(?<=\b(?:ending in|ends in|last (?:4|four)(?: digits)?|eindigend op|card(?: no\.?| number)?|visa|mastercard|maestro|amex|pasnummer|kaartnummer)[ \t]{0,3}[:#]?[ \t]{0,3})\d{4}(?![\d]|[.,-]\d)/gi,
  /(?<!\d)(?:(?:\d{4}[ -]){3}\d{1,4}|\d{4}[ -]\d{6}[ -]\d{5})(?!\d)/g,
  // Domestic phone numbers: North American, trunk-zero European, and any number printed after "Tel" or "Phone".
  /(?<![\p{L}\p{N}.,-])(?:\(\d{3}\) ?|\d{3}[-. ])\d{3}[-. ]\d{4}(?![\p{L}\p{N}-]|[.,]\d)/gu,
  /(?<![\p{L}\p{N}.,/-])(?:\(0\d{1,4}\)|0(?:6(?=[ -]?\d{8})|[1-9]\d{1,3}(?=[ -])))[ -]?\d{3,4}[ -]?\d{3,4}(?![\p{L}\p{N}-]|[.,]\d)/gu,
  /(?<=\b(?:tel|telephone|telefoon|phone|mobile|fax)\b\.?[ \t]{0,3}[:#]?[ \t]{0,3})[\d(][\d ().-]{5,18}\d/gi,
  // Account numbers printed in groups after their label.
  /(?<=\b(?:account|acct|a\/c|customer|member|policy|klantnummer|rekeningnummer|sort code)(?:[ \t]{0,3}(?:no\.?|number|nummer|id|#))?[ \t]{0,3}[:#]?[ \t]{0,3})\d[\d -]{2,30}\d(?![\d]|[.,]\d)/gi,
  /\b(?:account|acct|customer|member|policy|patient|klant|iban)(?:\s*(?:no\.?|number|nummer|id|#))?\s*[:#]?\s*(?=[A-Z-]*\d)[A-Z0-9-]{5,}/gi,
  /\b\d{8,}\b/g, // long account-like numbers
  /\b\d{4} ?[A-Z]{2}\b(?=[ ,]+[A-Z][a-z])/g, // Dutch postcode before a town
  /\b[A-Z]{1,2}\d[A-Z\d]? \d[A-Z]{2}\b/g, // UK postcode
  /\b\d{1,5} (?:[A-Z][\p{L}'-]* ){1,3}(?:Street|St|Road|Rd|Avenue|Ave|Lane|Drive|Boulevard|Way|Court|Close|Place|Square|Terrace|Crescent|Parkway)\b\.?/gu,
  /\b\p{Lu}[\p{L}'-]*(?:straat|straße|strasse|laan|weg|plein|gracht|kade|dreef) \d+[a-zA-Z]?\b/gu,
  /\b\d{1,4},? (?:rue|avenue|boulevard) (?:(?:de|du|des|la|le) ){0,3}\p{Lu}[\p{L}'-]*/gu, // French street
  /\b(?:P\.? ?O\.? ?Box|Postbus|Postfach) ?\d+\b/gi,
  /\b\p{Lu}\p{Ll}+(?: \p{Lu}\p{Ll}+)?, [A-Z]{2} \d{5}(?:-\d{4})?\b/gu, // US town, state and ZIP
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

const KEEP_KEY = /^(?:id|.*Ids?|.*sha256|.*Sha256|.*[Dd]igest|head|links)$/;
/** A privacy-scrubbed copy of plain data: every text value is masked; ids and hashes are kept so records still line up. */
export const scrubData = <T>(value: T, res: RegExp[]): T =>
  JSON.parse(JSON.stringify(value), (k, v) => (typeof v === "string" && (!KEEP_KEY.test(k) || k === "taxId") ? maskText(v, res) : v)) as T;
