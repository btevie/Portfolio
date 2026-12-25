const COMPANY_SUFFIX = /\b(inc|ltd|llc|bv|gmbh|co|corp|corporation|limited|plc|sa|ag)\b/g;
const NON_ALNUM = /[^\p{L}\p{N}]+/gu;

/**
 * Identity keys must never collapse to an empty string: two unrelated vendors (or invoice numbers)
 * written in a non-Latin script would otherwise share a key and be merged or flagged as duplicates.
 * Unicode letters and digits are kept; if nothing survives, the trimmed, case-folded original is used.
 */
const keyOr = (key: string, original: string) => key || original.normalize("NFKC").trim().toLowerCase().replace(/\s+/g, " ");

const vendorCache = new Map<string, string>();
export function normalizeVendor(name: string): string {
  const cached = vendorCache.get(name);
  if (cached !== undefined) return cached;
  const out = computeVendor(name);
  if (vendorCache.size > 5000) vendorCache.clear();
  vendorCache.set(name, out);
  return out;
}
/** A processor prefix such as "SQ *" or "PAYPAL *" is not part of the merchant's name ("Square Inc" has no "*"). */
const PROCESSOR_PREFIX = /^\s*(?:(?:sq|square|pp|paypal|stripe|sp|tst|gg|zettle|izettle|sumup|mollie|paddle|pos|ach)\s*\*\s*)+/i;
function computeVendor(name: string): string {
  const key = name
    .normalize("NFKC")
    .replace(PROCESSOR_PREFIX, "")
    .toLowerCase()
    .replace(/\./g, "")
    .replace(/,/g, " ")
    .replace(COMPANY_SUFFIX, " ")
    .replace(NON_ALNUM, " ")
    .trim()
    .replace(/\s+/g, " ");
  return keyOr(key, name);
}

/** "INV-0042", "inv 42", "#0042" and "Invoice No. 42" all normalise to "42". */
const numberCache = new Map<string, string>();
export function normalizeInvoiceNumber(n: string): string {
  const cached = numberCache.get(n);
  if (cached !== undefined) return cached;
  const out = computeNumber(n);
  if (numberCache.size > 5000) numberCache.clear();
  numberCache.set(n, out);
  return out;
}
function computeNumber(n: string): string {
  const source = n.normalize("NFKC").trim().toLowerCase();
  if (/^(?:[-–—]+|n\s*\/\s*a|none|null|unknown|not\s+available|not\s+applicable)$/i.test(source)) return "";
  // Strip common printed labels only at the start. Removing these strings
  // globally could collapse real identifiers such as "INVEST-42" and "EST-42".
  const withoutLabel = source.replace(/^(?:(?:invoice|inv)(?=\b|\d|[:#.-])(?:\s*(?:no\.?|number))?|no\.?(?=\s|\d|[:#.-])|number(?=\s|\d|[:#.-]))\s*[:#.-]?\s*/, "");
  const s = withoutLabel.replace(/^#+/, "").replace(NON_ALNUM, "");
  return keyOr(s.replace(/^0+(?=\d)/, ""), n);
}

/**
 * The invoice number with revision decorations removed, for spotting a bill re-issued under a changed number:
 * "INV-500-A", "INV-500 rev1", "500 (2)", "500_v2", "500 copy" and "500/R2" all give "500".
 * Only a trailing marker is dropped, never digits that belong to the number, and a number with nothing left returns "".
 */
const REVISION_TAIL = /(?:[\s._/-]*\((?:\d{1,2}|[a-z])\)|[\s._/-]+(?:rev(?:ision|ised)?|re-?issue[d]?|copy|dup(?:licate)?|corrected|amended|v|r)[\s._-]*\d{0,2}|[\s._/-]+[a-z](?![a-z0-9])|[\s._/-]+(?:rev(?:ision|ised)?|copy|dup(?:licate)?|corrected|amended|reissued?)|(?<=\d)(?:rev|r|v)\d{1,2})\s*$/i;
const baseCache = new Map<string, string>();
export function invoiceNumberBase(n: string): string {
  const hit = baseCache.get(n);
  if (hit !== undefined) return hit;
  let s = n.normalize("NFKC").trim();
  for (let k = 0; k < 2; k++) { const next = s.replace(REVISION_TAIL, ""); if (next === s) break; s = next; }
  const out = /\d/.test(s) ? normalizeInvoiceNumber(s) : "";
  if (baseCache.size > 5000) baseCache.clear();
  baseCache.set(n, out);
  return out;
}

// The same descriptions are normalised over and over (every earlier invoice, for every later one), so results are remembered.
const DESC_CACHE = new Map<string, string>();
/** A table's own row numbers, "1. Hosting", "2) Support". "1.5 TB" has no space after the dot and is left alone. */
export const ROW_NUMBER = /^(\d{1,3})[.)]\s+(?=\S)/;
/** "1. Quartal", "2. Etage": there the number is part of the name. */
export const ORDINAL_NOUN = /^\d{1,3}\.\s+(?:quart[ae]l|quarter|halbjahr|kwartaal|half|rate|termijn|etage|stock|verdieping|mahnung)\b/i;
/** A column heading that came along with the name: "Compute Cluster — Qty". The dash is required, so "Minimum qty" stays. */
export const COLUMN_LABEL = /\s+[—–-]\s*(?:qty|quantity|aantal)\s*:?\s*$/i;

/** The key two lines are compared by. Neither a row number nor a stray column heading makes it a different service. */
export function normalizeDescription(d: string): string {
  const hit = DESC_CACHE.get(d);
  if (hit !== undefined) return hit;
  const t = d.normalize("NFKC").trim().replace(COLUMN_LABEL, "");
  const key = (ORDINAL_NOUN.test(t) ? t : t.replace(ROW_NUMBER, "")).toLowerCase().replace(NON_ALNUM, " ").replace(/\s+/g, " ").trim();
  const out = keyOr(key, d);
  if (DESC_CACHE.size >= 20_000) DESC_CACHE.clear();
  DESC_CACHE.set(d, out);
  return out;
}

// ---- dates (UTC, ISO only) ----
/** Every check reads the same few thousand dates over and over, so each string is worked out once. */
const DATE_CACHE = new Map<string, number | null>();
export function parseISO(s: string): number | null {
  let out = DATE_CACHE.get(s);
  if (out === undefined) {
    out = readISO(s);
    if (s.length <= 10) { if (DATE_CACHE.size >= 20_000) DATE_CACHE.clear(); DATE_CACHE.set(s, out); }
  }
  return out;
}
function readISO(s: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const t = Date.UTC(y, mo - 1, d);
  const back = new Date(t);
  if (back.getUTCFullYear() !== y || back.getUTCMonth() !== mo - 1 || back.getUTCDate() !== d) return null;
  return t;
}

export const DAY = 86_400_000;
export const daysBetween = (a: number, b: number): number => Math.round((b - a) / DAY);

export function subtractMonths(t: number, months: number): number {
  const d = new Date(t);
  const target = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - months, 1));
  const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  return Date.UTC(target.getUTCFullYear(), target.getUTCMonth(), Math.min(d.getUTCDate(), lastDay));
}
