import { D, isValidDecimal } from "../audit/money";

/** Punctuation noise that OCR and copy-paste add around figures. Only ever removes or normalises punctuation, never digits. */
export function denoiseLine(line: string): string {
  return line
    .replace(/(?:\s*[.·•…_]){4,}\s*/g, "  ") // dotted leaders
    .replace(/(\d)\s?([.,])[.,]+\s?(\d{2})(?!\d)/g, "$1$2$3") // 12,,50 or 12.,50
    .replace(/(\d) ([.,])(\d{2})(?!\d)/g, "$1$2$3") // 12 ,50
    .replace(/((?:[€$£]|\bEUR|\bUSD|\bGBP)\s?\d+)([.,]) (\d{2})(?![\d.,%-])/g, "$1$2$3") // € 12, 50: only after a currency, since "Unit 4, 25" is two numbers
    .replace(/^\s*[|¦~•·*]+\s*/, "")
    .replace(/\s*[|¦~]+\s*$/, "")
    .replace(/\s*[|¦]\s*/g, "  "); // table borders become column gaps
}

const AMOUNT = /\d[.,]\d{2}(?!\d)/;
const FIGURES_ONLY = /^(?:(?:EUR|USD|GBP)\b|[€$£\d\s.,x×=@%()-])+$/i;
const PRICED = /[€$£]\s?\d|\d\s?[€$£]|\d\s?(?:EUR|USD|GBP)\b|\b(?:EUR|USD|GBP)\s?\d/i;
const HEADER = /\b(?:description|omschrijving|qty|quantity|aantal|price|prijs|amount|bedrag|total|totaal)\b/gi;
const DATEISH = /\d{1,4}[-/.]\d{1,2}[-/.]\d{1,4}\s*$/;

/**
 * A description that wrapped onto its own line, with the figures on the next one. The first line of a document is usually the
 * vendor, so it is never joined. Returns the new lines and how many were joined.
 */
export function joinWrappedLines(lines: string[]): { lines: string[]; joined: number } {
  const out: string[] = [];
  let joined = 0;
  for (let n = 0; n < lines.length; n++) {
    const cur = lines[n], next = lines[n + 1];
    if (n > 0 && next !== undefined && /\p{L}{3}/u.test(cur) && !AMOUNT.test(cur) && !PRICED.test(cur) && (cur.match(HEADER)?.length ?? 0) < 2 && !/[:?!]\s*$/.test(cur) && !DATEISH.test(cur)
      && FIGURES_ONLY.test(next) && AMOUNT.test(next) && !DATEISH.test(next)) {
      out.push(`${cur}  ${next}`); joined++; n++;
    } else out.push(cur);
  }
  return { lines: out, joined };
}

export interface LineCheck {
  confidence: "high" | "medium" | "low";
  reason: string;
  /** One-tap corrections that make the line add up. The person picks; nothing is applied on its own. */
  fixes: { field: "total" | "unitPrice" | "quantity"; value: string }[];
}

type Row = { description: string; quantity: string; unitPrice: string; total: string };
const clean = (v: string) => v.trim().replace(",", ".");

export function checkLine(row: Row): LineCheck {
  const [q, u, t] = [row.quantity, row.unitPrice, row.total].map(clean);
  if (![q, u, t].every((v) => isValidDecimal(v) && !v.startsWith("-"))) return { confidence: "low", reason: "A figure is missing or is not a number", fixes: [] };
  const diff = D(q).times(D(u)).minus(D(t)).abs();
  if (diff.gt("0.02")) {
    const fixes: LineCheck["fixes"] = [{ field: "total", value: D(q).times(D(u)).toFixed(2) }];
    if (D(q).gt(0)) {
      const unit = D(t).div(D(q));
      if (unit.decimalPlaces() <= 4) fixes.push({ field: "unitPrice", value: unit.toFixed(Math.max(2, unit.decimalPlaces())) });
    }
    if (D(u).gt(0)) {
      const qty = D(t).div(D(u));
      if (qty.gt(0) && qty.isInteger() && !qty.eq(D(q))) fixes.push({ field: "quantity", value: qty.toFixed(0) });
    }
    return { confidence: "low", reason: `Quantity × price is ${D(q).times(D(u)).toFixed(2)}, the line says ${D(t).toFixed(2)}`, fixes };
  }
  if (!/\p{L}{2}/u.test(row.description) || /^(?:item|invoice total \(no line items found\))$/i.test(row.description.trim())) return { confidence: "medium", reason: "The description was not read clearly", fixes: [] };
  return { confidence: "high", reason: "The figures add up", fixes: [] };
}
