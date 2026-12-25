/**
 * The one definition of "verified": may the figures read from this bill support an overcharge claim?
 *   Σ line totals (credits are negative lines, fees are fee lines) + any fee stated only in the summary + tax − discounts − holdback = total
 * No tolerance. A bill that does not meet this exactly, or carries a reading doubt, names the field that is not verified.
 * Pure, so the audit, the price history and every screen ask the same question.
 */
import type { Invoice } from "../types";
import { fromMinor, mulMinor, toMinor } from "../engine/minor";
import { retentionInTotal } from "../engine/retention";
import { parseISO } from "./normalize";
import { detectColumnSwaps } from "./row-verify";

/** Mean word confidence (0-100) under which a photo's figures are not trusted to support a verdict. */
export const OCR_MIN_CONFIDENCE = 70;

export type GateFigures = Pick<Invoice, "currency" | "discounts" | "fees" | "taxAmount" | "total" | "retention"> & { lineItems: readonly { total: string; kind?: string }[] };
export interface Residual {
  expected: string;
  stated: string;
  /** stated − expected */
  difference: string;
  residualMinor: bigint;
  /** Ties a confirmation to these figures: change one and it lapses. */
  stamp: string;
}

/** Null when there is nothing to reconcile (no lines). */
export function residualOf(f: GateFigures): Residual | null {
  if (!f.lineItems.length) return null;
  const c = f.currency, zero = BigInt(0), m = (v: string) => toMinor(v || "0", c);
  const lines = f.lineItems.reduce((a, l) => a + m(l.total), zero);
  const feeLines = f.lineItems.reduce((a, l) => (l.kind === "fee" ? a + m(l.total) : a), zero);
  const summaryFee = m(f.fees) > feeLines ? m(f.fees) - feeLines : zero;
  const base = lines + summaryFee - m(f.discounts) - retentionInTotal(f);
  const tax = m(f.taxAmount), total = m(f.total);
  // Prices that already include the tax reach the total without it. Only an exact match counts.
  const expected = total === base && tax > zero ? base : base + tax;
  return { expected: fromMinor(expected, c), stated: fromMinor(total, c), difference: fromMinor(total - expected, c), residualMinor: total - expected, stamp: `${total}:${expected}` };
}

export type HoldReason = "mismatch" | "low_ocr" | "bad_date" | "line_math" | "column_swap" | "no_lines" | "unconfirmed";
export interface Unverified {
  reason: HoldReason;
  /** "total", "date", "dueDate", "photo", "lines", "line:<id>", or the name of a field that was never confirmed. */
  field: string;
  label: string;
  why: string;
}
export interface Hold {
  reasons: HoldReason[];
  fields: Unverified[];
  /** Null only when the bill has no lines to add up. */
  residual: Residual | null;
  /** True when "I checked this against the bill" can settle at least one field. A date that is not a date has to be corrected instead. */
  confirmable: boolean;
}

const NAMES: Record<string, string> = { vendorName: "Vendor", number: "Invoice number", date: "Invoice date", dueDate: "Due date", currency: "Currency", total: "Total" };

const memo = new WeakMap<Invoice, Hold | null>();
/** Only bills a reader parsed are gated: not demo data, not credit notes, and not figures the person already confirmed. Bills are replaced, never edited, so this is kept per object. */
export function holdOf(inv: Invoice): Hold | null {
  let hit = memo.get(inv);
  if (hit === undefined) memo.set(inv, (hit = compute(inv)));
  return hit;
}

/** Whether another bill's figures may be compared against: a held bill is not a price anyone has verified. */
export const isVerified = (inv: Invoice): boolean => holdOf(inv) === null;

function compute(inv: Invoice): Hold | null {
  if (inv.source !== "upload" || !inv.extraction || inv.extraction === "mock" || inv.isCredit) return null;
  const residual = residualOf(inv);
  const confirmed = !!residual && inv.figuresConfirmed === residual.stamp;
  const fields: Unverified[] = [];
  const add = (reason: HoldReason, field: string, label: string, why: string) => fields.push({ reason, field, label, why });

  // A date is never released by a confirmation: "05/04/2026" is two different days until it is typed as one.
  if (parseISO(inv.date) === null) add("bad_date", "date", "Invoice date", inv.date ? `"${inv.date}" can be read more than one way, or is not a date.` : "No invoice date was read.");
  if (inv.dueDate && parseISO(inv.dueDate) === null) add("bad_date", "dueDate", "Due date", `"${inv.dueDate}" can be read more than one way, or is not a date.`);
  if (!residual && toMinor(inv.total || "0", inv.currency) !== BigInt(0)) add("no_lines", "lines", "Line items", "No lines were read, so the total cannot be checked against anything.");
  if (!confirmed) {
    if (residual && residual.residualMinor !== BigInt(0)) add("mismatch", "total", "Total", `The lines come to ${residual.expected}, the bill reads ${residual.stated}.`);
    if (inv.extraction === "ocr" || inv.extraction === "pdf") {
      if (inv.ocrConfidence !== undefined && inv.ocrConfidence < OCR_MIN_CONFIDENCE) add("low_ocr", "photo", "Photo", `Read with ${inv.ocrConfidence}% confidence.`);
      // A misread unit price (a smudged photo, or columns run together in a PDF) leaves the total intact but would still feed a price comparison.
      for (const [i, l] of inv.lineItems.entries()) {
        if (mulMinor(l.quantity, l.unitPrice, inv.currency) !== toMinor(l.total, inv.currency)) add("line_math", `line:${l.id}`, `Line ${i + 1} "${l.description}"`, `${l.quantity} × ${l.unitPrice} is not ${l.total}.`);
      }
    }
    // A swapped column passes the bill's own total, so it is caught row by row. Only swaps the figures prove hold the bill.
    for (const s of detectColumnSwaps(inv.lineItems, inv.currency)) {
      if (!s.certain) continue;
      for (const i of s.rows) if (!fields.some((f) => f.field === `line:${inv.lineItems[i].id}`)) add("column_swap", `line:${inv.lineItems[i].id}`, `Line ${i + 1} "${inv.lineItems[i].description}"`, s.message);
    }
    for (const k of inv.unconfirmedFields ?? []) if (!fields.some((f) => f.field === k)) add("unconfirmed", k, NAMES[k] ?? k, "The reader was not sure of this and it has not been checked.");
  }
  if (!fields.length) return null;
  return { reasons: [...new Set(fields.map((f) => f.reason))], fields, residual, confirmable: !!residual && fields.some((f) => f.reason !== "bad_date" && f.reason !== "no_lines") };
}
