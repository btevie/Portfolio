/**
 * IBAN checks (ISO 13616). An account number printed on an invoice is the most valuable thing a fraudster can change, and
 * look-alike characters are how it is hidden: full-width digits, zero-width characters and right-to-left overrides make one
 * account look like another. Everything is normalised (NFKC, invisible and bidi characters removed) before it is compared.
 */
const INVISIBLE = /[\u0000-\u001F\u007F-\u009F­؜᠎​-‏‪-‮⁠-⁤⁦-⁩﻿]/g;

/** Total IBAN length per country (the registry's fixed lengths for the countries Overbill users are most likely to meet). */
const LENGTHS: Record<string, number> = { AD: 24, AT: 20, BE: 16, BG: 22, CH: 21, CY: 28, CZ: 24, DE: 22, DK: 18, EE: 20, ES: 24, FI: 18, FR: 27, GB: 22, GI: 23, GR: 27, HR: 21, HU: 28, IE: 22, IS: 26, IT: 27, LI: 21, LT: 20, LU: 20, LV: 21, MC: 27, MT: 31, NL: 18, NO: 15, PL: 28, PT: 25, RO: 24, SE: 24, SI: 19, SK: 24, SM: 27 };

export function normalizeIban(raw: string): string {
  return raw.normalize("NFKC").replace(INVISIBLE, "").replace(/[\s\-.]/g, "").toUpperCase();
}

/** True only for a well-formed IBAN whose length matches its country and whose mod-97 check digits are right. */
export function isValidIban(raw: string): boolean {
  const clean = normalizeIban(raw);
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(clean)) return false;
  const want = LENGTHS[clean.slice(0, 2)];
  if (want !== undefined && clean.length !== want) return false;
  const rearranged = clean.slice(4) + clean.slice(0, 4);
  let rem = 0;
  for (const ch of rearranged) {
    const code = ch.charCodeAt(0);
    const digits = code >= 65 && code <= 90 ? String(code - 55) : ch;
    for (const d of digits) rem = (rem * 10 + (d.charCodeAt(0) - 48)) % 97;
  }
  return rem === 1;
}

// Bounded groups only: no nested quantifiers, so a hostile line cannot make this backtrack.
const CANDIDATE = /[A-Za-z]{2}[ \d]?\d{2}(?:[ -]?[A-Za-z0-9]{4}){2,7}(?:[ -]?[A-Za-z0-9]{1,4})?/g;

/** Every plausible IBAN in some text, normalised and de-duplicated (valid or not: an invalid one is itself a warning sign). */
export function findIbans(text: string): string[] {
  const found = new Set<string>();
  const t = text.normalize("NFKC").replace(INVISIBLE, "");
  for (const m of t.slice(0, 200_000).matchAll(CANDIDATE)) {
    const clean = normalizeIban(m[0]);
    if (clean.length >= 15 && clean.length <= 34) found.add(clean);
  }
  return [...found];
}

export interface IbanVerdict { changed: string[]; known: string[] }

/** Compares the IBANs on a new invoice with the ones previously verified for the vendor. Only valid, previously seen accounts count as known. */
export function compareIbans(current: string[], verified: string[]): IbanVerdict {
  const known = new Set(verified.map(normalizeIban));
  return { known: [...known], changed: current.map(normalizeIban).filter((i) => isValidIban(i) && known.size > 0 && !known.has(i)) };
}

/**
 * A vendor name that mixes Latin letters with Cyrillic or Greek ones in the same word ("Vattenfаll" with a Cyrillic а) is how a
 * look-alike payee is faked: the two letters are different characters that render the same. Whole-word Cyrillic or Greek names are
 * legitimate and are not flagged; only a mix inside one word is.
 */
export function hasMixedScriptHomograph(name: string): boolean {
  const t = name.normalize("NFKC").replace(INVISIBLE, "");
  for (const word of t.split(/[\s\-_./,]+/)) {
    const latin = /\p{Script=Latin}/u.test(word);
    const confusable = /[\p{Script=Cyrillic}\p{Script=Greek}]/u.test(word);
    if (latin && confusable) return true;
  }
  return false;
}
