/**
 * Stops a text that looks like several documents run together from becoming one bill: its lines would be added up and
 * compared as if one vendor had charged them. Runs on the text before anything is audited. It only refuses; it never edits.
 */

// Letters that OCR writes for digits are allowed in the cents, so "18.5O" still counts as an amount.
const AMOUNT = String.raw`\d[\d ,.]*[.,][\dOolSB]{2}(?![\dOolSB])`;
const CODES = ["HKD", "EUR", "USD", "INR", "GBP", "CHF", "SEK", "NOK", "DKK", "PLN", "CZK", "AUD", "CAD", "NZD", "SGD", "JPY", "CNY", "ZAR", "AED", "THB", "MYR", "MMK"];
const SYMBOLS: [RegExp, string][] = [
  [/HK\$\s?\d/, "HKD"], [/US\$\s?\d/, "USD"], [/NZ\$\s?\d/, "NZD"], [/S\$\s?\d/, "SGD"], [/(?<![A-Z])A\$\s?\d/, "AUD"], [/(?<![A-Z])C\$\s?\d/, "CAD"],
  [/(?<![A-Z])\$\s?\d|\d[.,]\d{2}\s?\$/, "$"], [/€\s?\d|\d\s?€/, "EUR"], [/£\s?\d|\d\s?£/, "GBP"], [/₹\s?\d|\bRs\.?\s?\d/, "INR"],
];
const DOLLARS = new Set(["HKD", "USD", "AUD", "CAD", "NZD", "SGD"]);
/** A bill that converts between two currencies says so. */
const CONVERSION = /\b(exchange\s+rate|rate\s+of\s+exchange|fx\s+rate|conversion|converted|wisselkoers|omrekenkoers|wechselkurs)\b|\b1\s?[A-Z]{3}\s?=\s?\d/i;

/** Currencies that amounts in this text are written in. A bare "$" counts only when no dollar is named. */
export function currenciesIn(text: string): string[] {
  const found = new Set<string>();
  for (const code of CODES) if (new RegExp(String.raw`\b${code}\b\s*:?\s*-?${AMOUNT}|${AMOUNT}\s?${code}\b|\bcurrency\s*[:#]\s*${code}\b`, "i").test(text)) found.add(code);
  for (const [rx, code] of SYMBOLS) if (rx.test(text)) found.add(code);
  if ([...found].some((c) => DOLLARS.has(c))) found.delete("$");
  return [...found].sort();
}

const DATE = String.raw`(\d{4}-\d{2}-\d{2}|\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4}|\d{1,2}\s+[A-Za-z]{3,9}\.?\s+\d{4}|[A-Za-z]{3,9}\.?\s+\d{1,2},?\s+\d{4})`;
/** Only labelled values are compared, and each label only with itself ("Provider" is often a doctor, "Vendor" the hospital). */
const LABELLED: [string, RegExp][] = [
  ["vendor", /^[ \t]*(vendor|provider|hospital|clinic|supplier|billed by)[ \t]*[:#][ \t]*(\S[^\n]*?)[ \t]*$/gim],
  ["invoice number", /^[ \t]*((?:invoice|bill|statement)[ \t]*(?:no\.?|number|#))[ \t]*[:#]?[ \t]*([A-Z0-9][A-Z0-9/-]*\d[A-Z0-9/-]*)/gim],
  ["invoice date", new RegExp(String.raw`\b((?:invoice|bill|statement)[ \t]+date)[ \t]*[:#]?[ \t]*${DATE}`, "gi")],
  ["due date", new RegExp(String.raw`\b(due[ \t]+date|payment[ \t]+due|pay[ \t]+by)[ \t]*[:#]?[ \t]*${DATE}`, "gi")],
  ["currency", /\b(currency)[ \t]*[:#][ \t]*([A-Z]{3})\b/gi],
];

/** Fields this text gives two different values for. */
export function conflictingFields(text: string): string[] {
  return LABELLED.filter(([, rx]) => {
    const seen = new Map<string, string>();
    for (const m of text.matchAll(rx)) {
      // "Invoice Number" and "Invoice No." are one label; different vendor roles stay apart.
      const label = m[1].toLowerCase().replace(/\s+/g, " ").replace(/ ?(no\.?|number|#)$/, ""), value = m[2].toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
      if (seen.has(label) && seen.get(label) !== value) return true;
      seen.set(label, value);
    }
    return false;
  }).map(([field]) => field);
}

/** Why this text must not be checked as one bill, or null. */
export function quarantineReason(text: string, medical: boolean): string | null {
  const currencies = currenciesIn(text);
  if (currencies.length > 2 || (currencies.length === 2 && !CONVERSION.test(text)))
    return `This looks like more than one bill in one: it has amounts in ${currencies.map((c) => (c === "$" ? "dollars ($)" : c)).join(", ")}. Nothing was checked or saved. Add each bill on its own.`;
  const conflicts = medical ? conflictingFields(text) : [];
  return conflicts.length
    ? `This medical bill gives two different values for the ${conflicts.join(" and the ")}, so it may be two documents run together. Nothing was checked or saved. Add each one on its own.`
    : null;
}
