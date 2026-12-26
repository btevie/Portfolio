/**
 * IBAN checks (ISO 13616). An account number printed on an invoice is the most valuable thing a fraudster can change, and
 * look-alike characters are how it is hidden: full-width digits, zero-width characters and right-to-left overrides make one
 * account look like another. Everything is normalised (NFKC, invisible and bidi characters removed) before it is compared.
 */
const INVISIBLE = /[\u0000-\u001F\u007F-\u009F­؜᠎​-‏‪-‮⁠-⁤⁦-⁩﻿]/g;

/** Total IBAN length per country (the SWIFT IBAN registry's fixed lengths). */
const LENGTHS: Record<string, number> = { AD: 24, AE: 23, AL: 28, AT: 20, AZ: 28, BA: 20, BE: 16, BG: 22, BH: 22, BI: 27, BR: 29, BY: 28, CH: 21, CR: 22, CY: 28, CZ: 24, DE: 22, DJ: 27, DK: 18, DO: 28, EE: 20, EG: 29, ES: 24, FI: 18, FK: 18, FO: 18, FR: 27, GB: 22, GE: 22, GI: 23, GL: 18, GR: 27, GT: 28, HR: 21, HU: 28, IE: 22, IL: 23, IQ: 23, IS: 26, IT: 27, JO: 30, KW: 30, KZ: 20, LB: 28, LC: 32, LI: 21, LT: 20, LU: 20, LV: 21, LY: 25, MC: 27, MD: 24, ME: 22, MK: 19, MN: 20, MR: 27, MT: 31, MU: 30, NI: 28, NL: 18, NO: 15, OM: 23, PK: 24, PL: 28, PS: 29, PT: 25, QA: 29, RO: 24, RS: 22, RU: 33, SA: 24, SC: 31, SD: 18, SE: 24, SI: 19, SK: 24, SM: 27, SO: 23, ST: 25, SV: 28, TL: 23, TN: 24, TR: 26, UA: 29, VA: 22, VG: 24, XK: 20, YE: 30 };

/** True when the country is in the table, i.e. its length can be verified. */
export const isKnownIbanCountry = (raw: string): boolean => LENGTHS[normalizeIban(raw).slice(0, 2)] !== undefined;

/** Cuts a match at its country's fixed length, so a following "BIC" is not read as part of the account number. */
export const trimIban = (iban: string): string => iban.slice(0, LENGTHS[iban.slice(0, 2)] ?? iban.length);

export function normalizeIban(raw: string): string {
  return raw.normalize("NFKC").replace(INVISIBLE, "").replace(/[\s\-.]/g, "").toUpperCase();
}

/** True only for a well-formed IBAN whose length matches its country and whose mod-97 check digits are right. */
export function isValidIban(raw: string): boolean {
  const clean = normalizeIban(raw);
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(clean)) return false;
  const want = LENGTHS[clean.slice(0, 2)];
  if (want !== undefined && clean.length !== want) return false; // an unknown country still passes mod-97 here: see ibanVerifiability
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

export type IbanVerifiability = "verified" | "unverifiable-country" | "invalid";

/** "unverifiable-country" means the check digits are fine but the country is not in the length table, so the length was NOT checked: treat as a warning. */
export function ibanVerifiability(raw: string): IbanVerifiability {
  if (!isValidIban(raw)) return "invalid";
  return isKnownIbanCountry(raw) ? "verified" : "unverifiable-country";
}

export interface IbanChange {
  /** The new account is not among the prior ones (and there was at least one prior). */
  changed: boolean;
  /** The prior IBAN that is closest to the new one (fewest differing characters), when any. */
  closest: string | null;
  /** 0-based positions where the normalised new and closest prior IBANs differ (length difference counts as extra positions). */
  diffPositions: number[];
  /** True when they differ in 1-3 characters or look identical only before normalisation: a likely look-alike swap, not a different account. */
  lookAlike: boolean;
  /** True when the raw text carries invisible/bidi characters or non-ASCII letters or digits that normalisation had to repair. */
  homoglyphs: boolean;
}

/** Character positions at which two strings differ (the longer tail counts). */
export function ibanDiffPositions(a: string, b: string): number[] {
  const out: number[] = [];
  for (let i = 0; i < Math.max(a.length, b.length); i++) if (a[i] !== b[i]) out.push(i);
  return out;
}

/** Compares a new IBAN with the ones seen before, for the UI to highlight what moved. Pure. */
export function ibanChangedVsHistory(newIban: string, priorIbans: string[]): IbanChange {
  const n = normalizeIban(newIban);
  const priors = [...new Set(priorIbans.map(normalizeIban).filter(Boolean))];
  const homoglyphs = newIban.normalize("NFC") !== newIban.normalize("NFKC") || /[^\x20-\x7E]/.test(newIban.replace(/\s/g, ""));
  if (priors.length === 0) return { changed: false, closest: null, diffPositions: [], lookAlike: false, homoglyphs };
  if (priors.includes(n)) return { changed: false, closest: n, diffPositions: [], lookAlike: false, homoglyphs };
  let closest = priors[0], diff = ibanDiffPositions(n, closest);
  for (const p of priors.slice(1)) { const d = ibanDiffPositions(n, p); if (d.length < diff.length) { closest = p; diff = d; } }
  return { changed: true, closest, diffPositions: diff, lookAlike: diff.length <= 3 && n.length === closest.length, homoglyphs };
}
