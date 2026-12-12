import { normalizeInvoiceNumber } from "../audit/normalize";

const MAX_BILLS = 20;
const SEPARATOR = /^\s*([-=*_~#])\1{2,}\s*$/;
const HEADER = /^\s*(vendor|from|supplier)\s*[:=]/i;

/**
 * Splits one paste holding several bills into one text per bill. Conservative on purpose:
 * it splits only on a divider line (---, ===, ***) or when "Vendor:" / "From:" / "Supplier:" starts a new block twice or more.
 * Anything else stays as one bill, so a single bill is never cut in half.
 */
/**
 * A line that opens an invoice: the label comes first on the line ("Invoice No: A-17", "Factuur nr. 2026-9"), so a reference inside a sentence
 * ("Credit for invoice A-17", "Please quote invoice A-17") never counts. "Invoice date" and "Invoice total" are not numbers.
 */
const INV_HEAD = /^\s*(?:tax\s+)?(?:invoice|factuur|rechnung)\s*(?:no\.?|number|nr\.?|nummer|#)\s*[:#.]?\s*([A-Z0-9][A-Z0-9\-/._]{1,30})\b/i;
const VENDOR_LINE = /^\s*(?:vendor|from|supplier|seller|leverancier|van)\s*[:=]/i;
const HAS_AMOUNT = /\d[\d.,]*[.,]\d{2}\b/;

/**
 * Splits where a different invoice number heads a new block, keeping the vendor line just above it with that block. Splits only when two or more
 * different numbers head blocks, and only into blocks that each hold an amount, so a stray label never cuts a bill in half. One piece back means "not several bills".
 */
export function splitByInvoiceNumber(text: string): string[] {
  const lines = text.split(/\r?\n/);
  const heads: { at: number; key: string }[] = [];
  lines.forEach((l, i) => { const m = INV_HEAD.exec(l); const key = m ? normalizeInvoiceNumber(m[1]) : ""; if (key && /\d/.test(key) && heads[heads.length - 1]?.key !== key) heads.push({ at: i, key }); });
  if (new Set(heads.map((h) => h.key)).size < 2) return [text.trim()].filter(Boolean);
  const cuts = heads.slice(1).map((h) => { let at = h.at; while (at > 0 && h.at - at < 3 && VENDOR_LINE.test(lines[at - 1])) at--; return at; });
  const blocks: string[] = [];
  let from = 0;
  for (const c of [...cuts, lines.length]) { blocks.push(lines.slice(from, c).join("\n").trim()); from = c; }
  // A block with no amount is a heading or a footer, not a bill: it stays with its neighbour.
  const merged: string[] = [];
  for (const b of blocks) { if (!b) continue; if (!HAS_AMOUNT.test(b) && merged.length) merged[merged.length - 1] += `\n${b}`; else merged.push(b); }
  return merged.length >= 2 && merged.length <= MAX_BILLS && merged.every((b) => HAS_AMOUNT.test(b)) ? merged : [text.trim()].filter(Boolean);
}

export function splitBills(text: string): string[] {
  const lines = text.split(/\r?\n/);
  let blocks: string[][] = [[]];
  if (lines.some((l) => SEPARATOR.test(l))) {
    for (const l of lines) { if (SEPARATOR.test(l)) blocks.push([]); else blocks[blocks.length - 1].push(l); }
  } else if (lines.filter((l) => HEADER.test(l)).length >= 2) {
    blocks = [[]];
    for (const l of lines) { if (HEADER.test(l) && blocks[blocks.length - 1].some((x) => HEADER.test(x))) blocks.push([]); blocks[blocks.length - 1].push(l); }
  } else return splitByInvoiceNumber(text);
  const out = blocks.map((b) => b.join("\n").trim()).filter(Boolean);
  return out.length > 0 && out.length <= MAX_BILLS ? out : [text.trim()].filter(Boolean);
}
