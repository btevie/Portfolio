/**
 * Whether a bill carries real line items. A bank alert or card receipt gives one total: checking it line by line would
 * only compare the total with itself, so it is tagged SUMMARY_ONLY and the line-level checks are skipped.
 * Derived from the bill each time, never stored, so older saved bills are tagged the same way.
 */
import type { Invoice } from "../types";
import { D } from "./money";
import { normalizeDescription, normalizeVendor } from "./normalize";

export type InputDetail = "ITEMIZED" | "SUMMARY_ONLY";

/** Descriptions that name the payment or the total, not anything that was bought. The whole description must be one of these. */
const GENERIC = /^(?:(?:invoice |bill |order |grand )?total(?: amount)?(?: due| paid)?(?: no line items found)?|(?:total )?amount(?: due| paid)?|balance due|(?:card |pos |contactless |online )?(?:payment|purchase|transaction)|(?:direct )?debit|totaal(?:bedrag)?|te betalen|bedrag|(?:pin)?betaling)$/;

type Detail = Pick<Invoice, "lineItems" | "total" | "subtotal" | "vendorName" | "recordKind">;

export function inputDetail(inv: Detail): InputDetail {
  if (inv.lineItems.length === 0) return "SUMMARY_ONLY";
  if (inv.lineItems.length > 1) return "ITEMIZED";
  const line = inv.lineItems[0];
  // One line is only a summary when it is just the bill's own figure; "Hosting, 1 × 10.00" is a real line.
  if (!D(line.quantity).eq(1) || !(D(line.total).eq(D(inv.total)) || D(line.total).eq(D(inv.subtotal)))) return "ITEMIZED";
  if (inv.recordKind === "card" || inv.recordKind === "statement") return "SUMMARY_ONLY";
  const text = normalizeDescription(line.description);
  return GENERIC.test(text) || normalizeVendor(line.description) === normalizeVendor(inv.vendorName) ? "SUMMARY_ONLY" : "ITEMIZED";
}

export const isSummaryOnly = (inv: Detail) => inputDetail(inv) === "SUMMARY_ONLY";
