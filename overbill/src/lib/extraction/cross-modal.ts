/**
 * A second reading of a PDF that already has a text layer: the pages are drawn and read by OCR, and the money the text layer
 * gave is looked for in what can be seen. A text layer can differ from the printed page. Nothing here changes a figure:
 * a disagreement only sends the bill to review. Integer minor units.
 */
import { currencyDigits, fromMinor, toMinor } from "../engine/minor";
import type { ExtractedInvoice } from "./types";

/** From this many minor units (1,000.00) a bill is always read twice. */
export const HIGH_VALUE_MINOR = BigInt(100_000);
const AMOUNT = /\d{1,3}(?:[ .,'\u00a0]\d{3})+[.,]\d{2}(?!\d)|\d+[.,]\d{2}(?!\d)/g;
/** A figure the page marks as money taken off: "-5.00", "5.00-", "(5.00)" or "5.00 CR". */
const takenOff = (before: string, after: string) => /(?:^|[\s(€$£¥])[-\u2212][€$£¥]?$/.test(before) || /^(?:-(?!\d)|[ \t]?CR\b)/i.test(after) || (/\([€$£¥]?\s?$/.test(before) && /^\s?\)/.test(after));
const abs = (n: bigint) => (n < BigInt(0) ? -n : n);
const minor = (v: string, cur: string): bigint | null => { try { return abs(toMinor(v, cur)); } catch { return null; } };

export function needsSecondReading(e: ExtractedInvoice, layerRisks: number): boolean {
  if (currencyDigits(e.currency) !== 2) return false;
  if (layerRisks > 0 || e.lowConfidence.includes("total")) return true;
  const total = minor(e.total, e.currency);
  return total !== null && total >= HIGH_VALUE_MINOR;
}

/** Amounts of the text reading that the picture of the page does not show. Null when the picture gave no amounts to compare. */
export function missingFromImage(e: ExtractedInvoice, seenText: string): { total: string | null; lines: string[] } | null {
  const seen = new Set<bigint>(), plain = new Set<bigint>();
  for (const hit of seenText.matchAll(AMOUNT)) {
    const n = BigInt(hit[0].replace(/\D/g, ""));
    seen.add(n);
    if (!takenOff(seenText.slice(Math.max(0, hit.index - 4), hit.index), seenText.slice(hit.index + hit[0].length, hit.index + hit[0].length + 4))) plain.add(n);
  }
  if (!seen.size) return null;
  // A charge the page only shows as taken off is a disagreement. The other way round is not: discounts are often printed without a minus,
  // and a credit note's amounts are stored as positive figures.
  const gone = (v: string) => {
    let n: bigint;
    try { n = toMinor(v, e.currency); } catch { return null; }
    const m = abs(n);
    return m !== BigInt(0) && (!seen.has(m) || (n > BigInt(0) && !e.isCredit && !plain.has(m))) ? fromMinor(m, e.currency) : null;
  };
  return { total: gone(e.total), lines: e.lines.map((l) => gone(l.total)).filter((v): v is string => v !== null) };
}

export function crossChecked(e: ExtractedInvoice, seenText: string): ExtractedInvoice {
  const gap = missingFromImage(e, seenText);
  if (!gap) return { ...e, notes: [...(e.notes ?? []), "A second reading of the page found no amounts, so this bill was read from its text only."] };
  if (!gap.total && !gap.lines.length) return e;
  const what = [...(gap.total ? [`the total ${gap.total}`] : []), ...(gap.lines.length ? [`${gap.lines.length} line amount${gap.lines.length === 1 ? "" : "s"} (${gap.lines.slice(0, 3).join(", ")})`] : [])].join(" and ");
  return { ...e, lowConfidence: [...new Set([...e.lowConfidence, "total" as const])], notes: [`The text inside this PDF and a second reading of the page disagree: ${what} could not be seen on the page as charged. Check against the original.`, ...(e.notes ?? [])] };
}
