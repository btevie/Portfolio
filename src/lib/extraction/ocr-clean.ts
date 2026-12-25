/**
 * Pure helpers that make OCR output usable: repair the classic digit/letter confusions inside amounts, and score a read
 * so the best of several attempts wins. Deterministic and DOM-free, so they are unit-tested.
 */
import { canonicalizeText } from "./sanitize";

const LOOKALIKE: Record<string, string> = { O: "0", o: "0", D: "0", Q: "0", l: "1", I: "1", "|": "1", i: "1", S: "5", s: "5", B: "8", Z: "2", z: "2", G: "6", g: "9" };
// An amount-shaped token: optional symbol, digits and look-alikes, a separator, then exactly two decimals.
const AMOUNT_TOKEN = /(?<![\p{L}\d])([€$£]?)([\dOoDQlI|iSsBZzG]{1,9}(?:[.,\s]?[\dOoDQlI|iSsBZzG]{3})*)([.,])([\dOoDQlI|iSsBZzG]{2})(?![\p{L}\d])/gu;

const LOOK = "[\\dOoDQlI|iSsBZzG]";
/**
 * "12 .50", "12. 50", "12 ,50" and "12, 7O" are one amount split by OCR spacing. The two decimals may themselves be look-alikes
 * ("7O"), but at least one must be a real digit and the figure before the separator must end in a real digit, so a word pair such
 * as "Item 5, Ok" or an invoice code is never turned into money.
 */
const closeDecimalGaps = (s: string) => s
  .replace(new RegExp(`(\\d)\\s+([.,])\\s*(${LOOK}{2})(?![\\p{L}\\d])`, "gu"), (w, a: string, sep: string, d: string) => (/\d/.test(d) ? `${a}${sep}${d}` : w))
  .replace(new RegExp(`(\\d[.,])\\s+(${LOOK}{2})(?![\\p{L}\\d])`, "gu"), (w, a: string, d: string) => (/\d/.test(d) ? `${a}${d}` : w));

/** One amount the cleaner changed: kept so the reader can say exactly which figure was repaired and ask for it to be confirmed. */
export interface OcrRepair { before: string; after: string }

export function fixAmountDigits(line: string, repairs?: OcrRepair[]): string {
  const spaced = closeDecimalGaps(line);
  return spaced.replace(AMOUNT_TOKEN, (whole, sym: string, int: string, sep: string, dec: string, _at: number, full: string) => {
    const digits = (int + dec).replace(/[^\d]/g, "").length;
    // Words like "SOLID" or "BOSS" never reach here (they need a decimal separator), but demand real digits as an anchor:
    // two of them, or one when the line is clearly a price line (a currency sign or a price word).
    if (digits < 2 && !(digits >= 1 && /btw|vat|tax|total|totaal|amount|bedrag|prijs|price|[€$£]/i.test(full))) return whole;
    const fix = (t: string) => t.replace(/[OoDQlI|iSsBZzG]/g, (c) => LOOKALIKE[c] ?? c);
    const fixed = `${sym}${fix(int)}${sep}${fix(dec)}`;
    if (repairs && fixed !== whole) repairs.push({ before: whole, after: fixed });
    return fixed;
  });
}

/** A currency symbol OCR read as a letter: "C12.50" / "E12,50" before an amount. Only touched when it is clearly followed by an amount. */
export function fixCurrencySymbol(line: string): string {
  return line.replace(/(^|\s)[CEc](?=\d{1,3}(?:[.,]\d{3})*[.,]\d{2}(?!\d))/g, (_m, pre: string) => `${pre}€`);
}

/** Every amount the last `cleanOcrLines` call had to repair (a guess about a smudged digit), for the confirm screen. */
export let lastOcrRepairs: OcrRepair[] = [];

const DIGITISE: Record<string, string> = { O: "0", o: "0", D: "0", Q: "0", l: "1", I: "1", "|": "1", i: "1", S: "5", s: "5", B: "8", Z: "2", z: "2", G: "6" };
const digitise = (t: string) => t.replace(/[OoDQlI|iSsBZzG]/g, (c) => DIGITISE[c] ?? c);

/** "€12 70" or "Totaal 45 00" (decimal separator lost) -> "12.70". Only after a currency symbol or a price word, so "3 20" in a description is left alone. */
export function fixSplitDecimals(line: string): string {
  return line
    .replace(/([€$£]\s?)(\d{1,5})\s(\d{2})(?!\d)/g, "$1$2.$3")
    .replace(/\b((?:totaal|total|subtotal|subtotaal|amount|bedrag|prijs|price|btw|vat|tax|te betalen|balance)\b[^\d\n]{0,24})(\d{1,5})\s(\d{2})\s*$/i, "$1$2.$3");
}

/** Letters read for digits inside an IBAN (NL91ABNA0417164300) and inside dates (1O-O5-2O26): fixed only where only digits can be. */
export function fixStructuredTokens(line: string): string {
  return line
    .replace(/\b([A-Z]{2})([\dOIlSBZG]{2})([A-Z]{4})([\dOIlSBZG]{10})\b/g, (_m, c: string, k: string, bank: string, acct: string) => `${c}${digitise(k)}${bank}${digitise(acct)}`)
    .replace(/\b([\dOIlS]{1,2})([-./])([\dOIlS]{1,2})\2((?:[\dOIlS]{4})|(?:[\dOIlS]{2}))\b/g, (m, d: string, sep: string, mo: string, y: string) => (/\d/.test(m) ? `${digitise(d)}${sep}${digitise(mo)}${sep}${digitise(y)}` : m));
}

export function cleanOcrLines(lines: string[]): string[] {
  const repairs: OcrRepair[] = [];
  const cleaned = lines
    // Full-width digits and look-alike forms first, or the digit repairs below do not see them.
    .map((l) => canonicalizeText(l))
    .map((l) => l.replace(/[   ]/g, " ").replace(/[‘’´`]/g, "'").replace(/[“”]/g, '"').replace(/[—–]/g, "-").replace(/\t/g, "  ").trim())
    .filter(Boolean)
    .map((l) => fixCurrencySymbol(fixAmountDigits(l, repairs)))
    // A speck read as a letter or two in the margin must not turn a tax row ("J BTW 21% over ...") into a charge.
    .map((l) => l.replace(/^[^\s\d]{1,2}\s+(?=(?:btw|vat|mwst|tax)\s+\d{1,2}(?:[.,]\d+)?\s?%)/i, ""));
  lastOcrRepairs = repairs;
  return cleaned;
}

const KEYWORDS = /\b(invoice|factuur|rechnung|total|totaal|subtotal|amount|due|balance|vat|btw|tax|date|datum|patient|insurance|payment|statement|account|receipt|qty|quantity|price|description|bill)\b/gi;
const AMOUNT = /\d[\d.,]*[.,]\d{2}(?!\d)/g;

/** Higher is better. Rewards recognisable amounts and invoice words, punishes symbol soup. */
export function scoreOcr(text: string): number {
  const t = text.trim();
  if (!t) return 0;
  const amounts = (t.match(AMOUNT) ?? []).length;
  const words = (t.match(KEYWORDS) ?? []).length;
  const letters = (t.match(/\p{L}/gu) ?? []).length, digits = (t.match(/\d/g) ?? []).length;
  const junk = (t.match(/[^\p{L}\d\s.,:;%€$£()\-/#@&'"+*=|]/gu) ?? []).length;
  const good = letters + digits;
  const junkRatio = junk / Math.max(1, good + junk);
  return amounts * 3 + words * 4 + Math.min(good, 1500) / 30 - junkRatio * 40;
}

export type OcrDiagnosis = { ok: boolean; message: string };

/** Says *why* a read failed, in plain words with a concrete next step, instead of a generic "couldn't read". */
export function diagnoseOcr(text: string, image?: { width: number; height: number; contrast?: number }): OcrDiagnosis {
  const amounts = (text.match(AMOUNT) ?? []).length;
  if (amounts > 0) return { ok: true, message: "" };
  const words = (text.match(/\p{L}{3,}/gu) ?? []).length;
  if (image && Math.max(image.width, image.height) < 900) return { ok: false, message: `That image is small (${image.width}×${image.height}px), so the digits are too blurry to read. Take the photo closer, or use the original PDF.` };
  if (image?.contrast !== undefined && image.contrast < 40) return { ok: false, message: "That photo is too dark or too washed out to read. Retake it in good light with the page flat, or paste the text." };
  if (words < 4) return { ok: false, message: "No text could be found in that image. Check it is the right way up, in focus and fills the frame, or paste the text instead." };
  return { ok: false, message: "Text was found but no amounts. This can happen on pages with only a cover note, so try the page with the figures on it, or paste the text. Nothing was saved." };
}
