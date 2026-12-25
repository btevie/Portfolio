/**
 * Stricter abstention for the figures a wrong verdict would rest on: total, tax, currency, sign and invoice number. Each must be
 * borne out by the text that was read, or the person is asked. It only adds doubts: no figure is ever changed. Whole cents throughout.
 */
import { toMinor } from "../engine/minor";
import { amountAppears } from "../grounding/figures";
import { currenciesIn } from "./quarantine";
import { readRows } from "./two-pass";
import type { ExtractedInvoice, FieldKey } from "./types";

export interface AnchorDoubt { anchor: "total" | "tax" | "currency" | "sign" | "number" | "subtotal"; field: FieldKey; note: string }

const ZERO = BigInt(0);
const squash = (s: string) => s.replace(/\s+/g, "").toUpperCase();

export function anchorDoubts(e: ExtractedInvoice, text: string): AnchorDoubt[] {
  const c = e.currency, m = (v: string | undefined) => toMinor(v || "0", c), abs = (v: bigint) => (v < ZERO ? -v : v);
  const out: AnchorDoubt[] = [];
  const doubt = (anchor: AnchorDoubt["anchor"], field: FieldKey, note: string) => out.push({ anchor, field, note });
  const rows = readRows(text);

  if (!e.lowConfidence.includes("total") && !amountAppears(text, e.total)) doubt("total", "total", `The total ${e.total} is not written on the bill as read.`);

  const tax = m(e.taxAmount), /* "Tax invoice total 121.00" starts like a tax row but is the total. */ taxRows = rows.filter((r) => r.role === "tax" && !/total|totaal|amount due/i.test(r.text));
  const printed = taxRows.flatMap((r) => r.anchored ?? r.columns ?? []);
  // Several rates print several rows: either their sum or (where one row is a recap) a single one must be the figure used.
  const borne = printed.some((v) => abs(m(v)) === abs(tax)) || abs(printed.reduce((a, v) => a + m(v), ZERO)) === abs(tax);
  if (printed.length && !borne) doubt("tax", "total", `The tax rows read ${printed.join(" and ")}, but ${e.taxAmount} was used.`);
  else if (!printed.length && tax !== ZERO && e.taxRate === undefined && !e.lines.some((l) => l.taxRate !== undefined) && !amountAppears(text, e.taxAmount)) doubt("tax", "total", `The tax ${e.taxAmount} is not written on the bill and no rate is stated.`);

  const seen = currenciesIn(text).filter((x) => x !== "$");
  if (seen.length && !seen.includes(c)) doubt("currency", "currency", `The bill's amounts are written in ${seen.join(" and ")}, not ${c}.`);

  // A figure printed with a minus sign that ended up as a charge of the same size has lost its sign.
  if (!e.isCredit) {
    for (const r of rows) {
      const v = r.role === "credit" ? r.anchored ?? r.columns : undefined;
      if (!v?.startsWith("-")) continue;
      const size = abs(m(v));
      if (e.lines.some((l) => m(l.total) === size) && !e.lines.some((l) => m(l.total) === -size) && abs(m(e.discounts)) !== size) doubt("sign", "total", `"${r.text}" is printed as money off but was read as a charge.`);
    }
  }

  if (e.number && !squash(text).includes(squash(e.number))) doubt("number", "number", `The invoice number ${e.number} is not written that way on the bill.`);

  if (!e.subtotalCalculated && e.subtotal && m(e.subtotal) !== ZERO) {
    const sub = m(e.subtotal) - abs(m(e.discounts)), fees = m(e.fees), prior = m(e.priorBalance) - abs(m(e.priorPayments));
    const fits = [sub, sub + tax, sub + fees, sub + tax + fees].some((v) => v === m(e.total) || v + prior === m(e.total));
    if (!fits) doubt("subtotal", "total", `Subtotal ${e.subtotal}, discount ${e.discounts}, tax ${e.taxAmount} and fees ${e.fees} do not make the total ${e.total}.`);
  }
  return out;
}

export function holdOnAnchors(e: ExtractedInvoice, text: string): ExtractedInvoice {
  if (!text.trim()) return e; // nothing was read as text (an e-invoice), so there is nothing to bear figures out against
  const found = anchorDoubts(e, text);
  if (!found.length) return e;
  return { ...e, held: [...new Set([...(e.held ?? []), ...found.map((d) => d.field)])], lowConfidence: [...new Set([...e.lowConfidence, ...found.map((d) => d.field)])], notes: [...new Set([...(e.notes ?? []), ...found.map((d) => `Held for review: ${d.note}`)])] };
}
