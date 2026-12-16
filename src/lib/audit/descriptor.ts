import { normalizeVendor } from "./normalize";

/**
 * Card and processor prefixes that sit in front of the merchant on a statement line: "SQ *BLUE BOTTLE", "PAYPAL *ACME", "STRIPE*ACME".
 * A prefix counts only when it is followed by "*" (or the processor name is spelled out before one), so a real vendor called "Square Dance Ltd" is untouched.
 */
const PROCESSOR = String.raw`(?:sq|square|pp|paypal|stripe|str|sp|tst|gg|google|apl|apple|amzn\s*mktp|amazon\s*mktp|pos|ach|dd|dbt|debit|visa|mc|mastercard|zettle|izettle|sumup|mollie|adyen|checkout\.?com|ck|paddle|fastspring|lemonsqueezy|gumroad|shopify|toast|clover|wpy|bt|ebay|etsy)`;
const PREFIX = new RegExp(String.raw`^\s*(?:${PROCESSOR}\s*\*\s*)+`, "i");
/** "-" form some banks use: "PAYPAL - ACME", only for the spelled-out processors. */
const DASH_PREFIX = /^\s*(?:paypal|stripe|square)\s+-\s+/i;
/** Trailing reference noise: store numbers, phone numbers, city and state, "#1234", long digit runs. */
const TAIL = /(?:\s+(?:#\s*\d+|\d{3,}|\d{3}[-.\s]\d{3,4}[-.\s]?\d{0,4}|[a-z]{2}\s+\d{5}))+\s*$/i;
const DBA = /\b(?:d\/b\/a|dba|doing business as|t\/a|trading as|handelend onder de naam|h\/o\/d\/n)\b/i;

/** The merchant text of a statement line with processor prefixes and reference noise removed (original case kept). */
export function stripDescriptor(raw: string): string {
  let s = raw.normalize("NFKC").trim();
  s = s.replace(PREFIX, "").replace(DASH_PREFIX, "").trim();
  const noTail = s.replace(TAIL, "").trim();
  return noTail || s;
}

/** Legal name and trading name of "Acme Holdings LLC DBA Acme Coffee", each as written. A name with no DBA gives itself alone. */
export function entityNames(name: string): string[] {
  const parts = name.split(DBA).map((p) => p.trim()).filter(Boolean);
  return parts.length ? parts : [name.trim()];
}

/** Every key a vendor can appear under on a statement: legal entity and DBA, each normalised once, deduplicated, none empty. */
export function vendorAliasKeys(name: string): string[] {
  return [...new Set(entityNames(name).map((n) => normalizeVendor(stripDescriptor(n))).filter(Boolean))];
}

/** True when a statement line names the vendor under any of its keys (whole-word match, so "acme" is not found inside "acmeco"). */
export function descriptorMatchesVendor(descriptor: string, vendor: string): boolean {
  const memo = ` ${normalizeVendor(stripDescriptor(descriptor))} `;
  return vendorAliasKeys(vendor).some((k) => memo.includes(` ${k} `));
}
