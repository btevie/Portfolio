import { amountAppears } from "../grounding/figures";
import { checkMinorMath } from "../grounding/minor-math";
import { toMinor } from "../engine/minor";
import { crossFootInvoice } from "./cross-foot";
import type { ExtractedInvoice } from "./types";

/**
 * Skips the "confirm the total" step when the person would have nothing left to check: the total is written in the source text,
 * and the lines, discount and tax add up to it exactly in minor units. It only ever clears a lone doubt about the total on a plain read:
 * any other doubt, an OCR read, a medical bill, a credit, or any note about what the reader assumed keeps the review step.
 */
export function autoConfirmTotal(e: ExtractedInvoice, text: string | undefined): ExtractedInvoice {
  const low = e.lowConfidence;
  if (low.length !== 1 || low[0] !== "total" || !text || e.medical || e.isCredit || e.method === "ocr" || e.method === "mock-demo") return e;
  if ((e.notes ?? []).length > 0 || e.lines.length === 0 || toMinor(e.total, e.currency) <= BigInt(0)) return e;
  if (!amountAppears(text, e.total)) return e;
  const math = checkMinorMath({ currency: e.currency, lines: e.lines, discounts: e.discounts, taxAmount: e.taxAmount, total: e.total }, BigInt(0));
  if (!math.ok || !crossFootInvoice(e).balanced) return e;
  return { ...e, lowConfidence: [], notes: ["The total was found in the text and the lines, discount and tax add up to it exactly, so it was confirmed automatically."] };
}
