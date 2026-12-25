/**
 * A second look at the rows of a pasted or scanned bill, independent of the reader that assembles the lines. Two passes read every row:
 *   columns:  the last cell that holds only an amount, where cells are split by tabs, bars or two or more spaces
 *   anchored: the last amount with cents at the end of the row, classed by the words on it
 * Where the passes disagree, or the assembled bill does not add up to the cent, the report names the rows to look at.
 * Nothing here changes a figure: it only points. All arithmetic is in integer minor units.
 */
import { toMinor, fromMinor } from "../engine/minor";
import { signFlipSets } from "../engine/sign-flip";
import { normalizeSignMarkers } from "../engine/signed";
import { EARLIER, PAGE_CARRY, PAID } from "./carry-forward";
import { parseLocaleAmount, type NumberLocale } from "./locale";

export type RowRole = "item" | "credit" | "payment" | "carry" | "subtotal" | "total" | "tax" | "period";
export interface Row {
  /** 1-based line number in the text that was read. */
  row: number;
  text: string;
  role: RowRole;
  /** Signed amounts as plain decimals. */
  columns?: string;
  anchored?: string;
}
export type ConflictKind = "passes_disagree" | "not_in_lines" | "sign_hint" | "line_math";
export interface RowConflict { row: number; text: string; kind: ConflictKind; message: string }
export interface ConflictReport {
  /** Stated total minus what the lines come to, when they differ. */
  residual?: string;
  rows: RowConflict[];
  /** Single changes that would close the gap, best first. Suggestions only. */
  repairs?: import("./repairs").RepairCandidate[];
}

/** Words that name a credit or an adjustment: the only lines a sign is ever suggested for. */
export const CREDIT_OR_ADJUSTMENT = /\b(credit(?!\s*card)|adj(?:ustment)?s?|discount|rebate|refund|reversal|waiver|goodwill|write[\s-]?off|courtesy|korting|creditering|tegoed|vermindering)\b|\bCR\b/i;

const SERVICE_HEADER = /\b(?:(?:billing|service|usage)\s+(?:period|dates?)|statement\s+period|dates?\s+of\s+service|period\s+of\s+service|factuurperiode|verbruiksperiode|leveringsperiode|abrechnungszeitraum)\b/i;
const SUBTOTAL_ROW = /\b(sub[\s-]?total|subtotaal|zwischensumme)\b/i;
const TOTAL_ROW = /\b(total|totaal|amount\s+due|balance\s+due|te\s+betalen|pay\s+this\s+amount|you\s+owe|gesamtbetrag)\b/i;
const TAX_ROW = /^\W*(?:vat|btw|tax|mwst|gst|sales\s+tax)\b/i;
const DATES = /\b\d{4}-\d{2}-\d{2}\b|\b\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4}\b/g;
const PREFIX_CR = /(^|\s)CR\s*(?=[€$£]?\d[\d,.]*[.,]\d{2}(?!\d))/g;
/** An amount with cents at the very end of a row, signed or not. A space never groups thousands here. */
const END_AMOUNT = /(?:^|[\s:=|])([-−]?\s?(?:HK\$|[€$£¥])?\s?[-−]?\d{1,3}(?:(?:[.,']\d{3})+|\d*)[.,]\d{2})\s?(?:[€$£]|EUR|USD|GBP|HKD)?\s*$/;
const CELL_AMOUNT = /^[-−]?\s?(?:HK\$|[€$£¥])?\s?[-−]?\d[\d.,' ]*[.,]\d{2}\s?(?:[€$£]|EUR|USD|GBP|HKD)?$/;

const value = (raw: string, locale: NumberLocale | undefined): string | undefined => {
  const negative = /[-−]/.test(raw);
  const v = parseLocaleAmount(raw.replace(/HK\$|EUR|USD|GBP|HKD|[€$£¥\-−]/g, "").trim(), locale);
  if (v === null || !/^\d{1,12}(\.\d{1,2})?$/.test(v)) return undefined;
  return negative && /[1-9]/.test(v) ? `-${v}` : v;
};

const roleOf = (label: string, amount: string | undefined): RowRole =>
  EARLIER.test(label) || PAGE_CARRY.test(label) ? "carry"
    : PAID.test(label) ? "payment"
      : SERVICE_HEADER.test(label) ? "period"
        : SUBTOTAL_ROW.test(label) ? "subtotal"
          : TAX_ROW.test(label) ? "tax"
            : TOTAL_ROW.test(label) ? "total"
              : amount?.startsWith("-") ? "credit" : "item";

/** Every row that carries an amount, or heads a service period, with what each pass read on it. */
export function readRows(text: string, locale?: NumberLocale): Row[] {
  const out: Row[] = [];
  text.split(/\r?\n/).slice(0, 600).forEach((source, i) => {
    const trimmed = source.trim();
    if (!trimmed || trimmed.length > 500) return;
    const bare = trimmed.replace(DATES, " ").replace(/\s+$/, "");
    const marked = normalizeSignMarkers(bare.replace(PREFIX_CR, "$1-"));
    const cells = marked.split(/\t+|\s{2,}|\s*\|\s*/).map((c) => c.trim()).filter(Boolean);
    const cell = cells.length > 1 ? [...cells].reverse().find((c) => CELL_AMOUNT.test(c)) : undefined;
    const end = END_AMOUNT.exec(marked);
    const columns = cell ? value(cell, locale) : undefined;
    const anchored = end ? value(end[1], locale) : undefined;
    const role = roleOf(trimmed, anchored ?? columns);
    if (columns === undefined && anchored === undefined && role !== "period") return;
    out.push({ row: i + 1, text: trimmed.replace(/\s+/g, " ").slice(0, 120), role, columns, anchored });
  });
  return out;
}

export interface SignCandidate { label: string; /** Signed amount as it was read: a discount is negative. */ amount: string; row?: number }

/** The credit or adjustment figures whose sign, flipped on its own, closes the gap to the cent. */
export function signCandidates(candidates: readonly SignCandidate[], residual: string, currency: string): SignCandidate[] {
  const gap = toMinor(residual, currency), zero = BigInt(0), two = BigInt(2);
  if (gap === zero) return [];
  // Flipping an amount `a` moves the lines by -2a, and the gap (total - lines) by +2a.
  return candidates.filter((c) => CREDIT_OR_ADJUSTMENT.test(c.label) && toMinor(c.amount, currency) * two === -gap);
}

export const signHintText = (c: SignCandidate, currency: string): string => {
  const flipped = fromMinor(-toMinor(c.amount, currency), currency);
  return `Needs Review: if "${c.label.slice(0, 80)}" is ${flipped} and not ${c.amount}, the bill adds up to the cent. Nothing was changed: check the sign on the original.`;
};

export interface Assembled {
  lines: { description: string; quantity: string; unitPrice: string; total: string }[];
  discounts: string;
  currency: string;
  /** Stated total minus what the assembled bill comes to, or undefined when it adds up or cannot be checked. */
  residual?: string;
}

/** The structured report: null when the passes agree and the bill adds up. */
export function conflictReport(rows: readonly Row[], bill: Assembled): ConflictReport | null {
  const cur = bill.currency, zero = BigInt(0);
  const abs = (n: bigint) => (n < zero ? -n : n);
  const found: RowConflict[] = [];
  const push = (r: Row, kind: ConflictKind, message: string) => found.push({ row: r.row, text: r.text, kind, message });

  for (const r of rows) {
    if (r.columns !== undefined && r.anchored !== undefined && r.role !== "period" && toMinor(r.columns, cur) !== toMinor(r.anchored, cur)) {
      push(r, "passes_disagree", `Row ${r.row} "${r.text}" reads as ${r.columns} by column and ${r.anchored} by the end of the row.`);
    }
  }

  if (bill.residual !== undefined) {
    // Each assembled line can account for one row, compared without the sign so a discount row matches a credit line.
    const unused = bill.lines.map((l) => abs(toMinor(l.total, cur)));
    let discount = abs(toMinor(bill.discounts || "0", cur));
    for (const r of rows) {
      const read = r.anchored ?? r.columns;
      if (read === undefined || (r.role !== "item" && r.role !== "credit")) continue;
      const n = abs(toMinor(read, cur));
      const at = unused.indexOf(n);
      if (at >= 0) { unused.splice(at, 1); continue; }
      if (r.role === "credit" && n <= discount) { discount -= n; continue; }
      push(r, "not_in_lines", `Row ${r.row} "${r.text}" shows ${read}, which no line of the bill carries.`);
    }
    const candidates: SignCandidate[] = [
      ...bill.lines.map((l) => ({ label: l.description, amount: l.total, row: rows.find((r) => r.text.includes(l.description))?.row })),
      // A credit row that went into the discounts was taken off; flipping it would add it back.
      ...rows.filter((r) => r.role === "credit" && r.anchored !== undefined && !bill.lines.some((l) => toMinor(l.total, cur) === toMinor(r.anchored!, cur))).map((r) => ({ label: r.text, amount: r.anchored!, row: r.row })),
    ];
    const singles = signCandidates(candidates, bill.residual, cur);
    for (const c of singles) found.push({ row: c.row ?? 0, text: c.label.slice(0, 120), kind: "sign_hint", message: signHintText(c, cur) });
    // No single figure explains it: the smallest group of credit or adjustment figures that does.
    if (!singles.length) {
      const worded = candidates.filter((c) => CREDIT_OR_ADJUSTMENT.test(c.label));
      for (const set of signFlipSets(worded.map((c) => toMinor(c.amount, cur)), toMinor(bill.residual, cur)).sets.slice(0, 3)) {
        const rowsIn = set.map((i) => worded[i]);
        found.push({ row: rowsIn[0].row ?? 0, text: rowsIn.map((c) => c.label).join(" + ").slice(0, 120), kind: "sign_hint", message: `Needs Review: if ${rowsIn.map((c) => `"${c.label.slice(0, 60)}" is ${fromMinor(-toMinor(c.amount, cur), cur)}`).join(" and ")}, the bill adds up to the cent. Nothing was changed: check the signs on the original.` });
      }
    }
    for (const l of bill.lines) {
      const q = Number(l.quantity);
      if (q === 1 || !Number.isInteger(q) || toMinor(l.unitPrice, cur) * BigInt(q) === toMinor(l.total, cur)) continue;
      const r = rows.find((x) => x.text.includes(l.description));
      found.push({ row: r?.row ?? 0, text: r?.text ?? l.description, kind: "line_math", message: `${r ? `Row ${r.row} ` : ""}"${l.description}": ${l.quantity} × ${l.unitPrice} is not ${l.total}.` });
    }
  }

  if (!found.length && bill.residual === undefined) return null;
  return { ...(bill.residual !== undefined ? { residual: bill.residual } : {}), rows: found.slice(0, 20) };
}

/** The report in the words the review screen shows. */
export function conflictNotes(report: ConflictReport, currency: string): string[] {
  const notes = report.rows.slice(0, 6).map((r) => r.message);
  if (report.rows.length > 6) notes.push(`${report.rows.length - 6} more rows need a look.`);
  if (report.residual !== undefined && !report.rows.length) notes.push(`The bill is off by ${currency} ${report.residual.replace(/^-/, "")} and no single row explains it. A line may be missing from what was read.`);
  return notes;
}

const AMOUNT_FIRST = /^[€$£]?\s?\d[\d.,]*[.,]\d{2}\s+\p{L}{2}/u;
const HAS_END_AMOUNT = /\d[.,]\d{2}\s?(?:[€$£]|EUR|USD|GBP)?\s*$/;

/**
 * A photo read where the figures slid one row off their names: two or more rows open with an amount and carry none at the end, and a name
 * with no figure sits just above the first. Such a read can still add up, so arithmetic alone never catches it. A receipt that simply
 * prints amounts first has no orphan name above it.
 */
export const OUT_OF_STEP_MESSAGE = "The names and amounts in this photo are out of step, so the lines could not be matched to their figures. Retake it flat and straight, or paste the text.";

export function figuresOutOfStep(text: string): boolean {
  const rows = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const shifted = rows.flatMap((l, i) => (AMOUNT_FIRST.test(l) && !HAS_END_AMOUNT.test(l) ? [i] : []));
  if (shifted.length < 2) return false;
  const above = rows[shifted[0] - 1];
  return Boolean(above) && !/\d[.,]\d{2}|[:#]|\d{4}/.test(above) && /\p{L}{3}/u.test(above) && shifted[0] > 1;
}
