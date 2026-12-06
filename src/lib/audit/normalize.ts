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
function computeVendor(name: string): string {
  const key = name
    .normalize("NFKC")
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

// The same descriptions are normalised over and over (every earlier invoice, for every later one), so results are remembered.
const DESC_CACHE = new Map<string, string>();
export function normalizeDescription(d: string): string {
  const hit = DESC_CACHE.get(d);
  if (hit !== undefined) return hit;
  const key = d.normalize("NFKC").toLowerCase().replace(NON_ALNUM, " ").replace(/\s+/g, " ").trim();
  const out = keyOr(key, d);
  if (DESC_CACHE.size >= 20_000) DESC_CACHE.clear();
  DESC_CACHE.set(d, out);
  return out;
}

// ---- dates (UTC, ISO only) ----
/** One audit compares the same dates millions of times on a large history, so each string is read once. */
const dateCache = new Map<string, number | null>();
export function parseISO(s: string): number | null {
  let t = dateCache.get(s);
  if (t === undefined) {
    t = readISO(s);
    if (dateCache.size >= 20_000) dateCache.clear();
    dateCache.set(s, t);
  }
  return t;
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
