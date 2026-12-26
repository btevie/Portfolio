import type { AuditFinding, Invoice, InvoiceLineItem } from "../types";
import { toMinor } from "../engine/minor";
import { D, formatMoney, sum } from "./money";
import { makeFinding, taxFactor, withTax } from "./rules/util";
import { canReach } from "./escalation";

export interface SubsetMatch {
  items: InvoiceLineItem[];
  matchedCents: number;
  residualCents: number;
}

const MAX_DP_CENTS = 500_000; // 5,000.00: above this the table stops being instantaneous, so no match is attempted
const MAX_CANDIDATES = 25; // the largest 25 non-trivial lines; a 200-line superbill is reduced to what can explain a total
const MIN_LINE_CENTS = 100; // lines under 1.00 cannot explain a meaningful gap

/**
 * Bounded 0/1 subset-sum in exact integer cents, as a bit-parallel DP: one bit per reachable sum, a whole 32 sums per
 * operation (`Uint32Array`), one layer per line so the chosen lines can be read back. At most 25 lines and 500,000 cents,
 * so the work is bounded (about 25 x 15,600 words) however large the invoice is.
 * Finds the subset of line items whose sum is closest to `targetCents` (within `toleranceCents`).
 */
export function solveLineSubsetSum(
  lines: InvoiceLineItem[],
  targetCents: number,
  toleranceCents = 2
): SubsetMatch | null {
  if (targetCents <= 0 || targetCents > MAX_DP_CENTS || lines.length === 0) return null;
  const limit = targetCents + toleranceCents;

  const all = lines
    .map((line, order) => ({ line, order, cents: Number(toMinor(line.total, "EUR")) }))
    .filter((x) => x.cents >= MIN_LINE_CENTS && x.cents <= limit);
  if (all.length === 0) return null;
  const candidates = (all.length > MAX_CANDIDATES ? [...all].sort((a, b) => b.cents - a.cents || a.order - b.order).slice(0, MAX_CANDIDATES) : all).sort((a, b) => a.order - b.order);

  const words = (limit >>> 5) + 1;
  const layers: Uint32Array[] = [new Uint32Array(words)];
  layers[0][0] = 1; // sum 0 is reachable
  for (const { cents: w } of candidates) {
    const prev = layers[layers.length - 1];
    const next = new Uint32Array(prev); // copy: not taking the line keeps every earlier sum
    const ws = w >>> 5, bs = w & 31;
    for (let i = words - 1; i >= ws; i--) {
      const lo = prev[i - ws], carry = bs !== 0 && i - ws - 1 >= 0 ? prev[i - ws - 1] >>> (32 - bs) : 0;
      next[i] |= (lo << bs) | carry;
    }
    layers.push(next);
  }
  const last = layers[layers.length - 1];
  const has = (layer: Uint32Array, s: number) => (layer[s >>> 5] >>> (s & 31)) & 1;

  let bestSum = -1, bestDiff = Infinity;
  for (let s = Math.max(1, targetCents - toleranceCents); s <= limit; s++) {
    if (has(last, s)) { const diff = Math.abs(s - targetCents); if (diff < bestDiff) { bestDiff = diff; bestSum = s; } }
  }
  if (bestSum === -1) return null;

  const chosen: InvoiceLineItem[] = [];
  let cur = bestSum;
  for (let i = candidates.length; i >= 1 && cur > 0; i--) {
    if (has(layers[i - 1], cur)) continue; // reachable without this line
    chosen.push(candidates[i - 1].line);
    cur -= candidates[i - 1].cents;
  }

  return {
    items: chosen.reverse(),
    matchedCents: bestSum,
    residualCents: targetCents - bestSum,
  };
}

/**
 * A line that restates other lines ("Totaal stroom", "Subtotaal gas", "Samenvatting", "Summary of charges") is a rollup header,
 * not something the vendor bills. Multi-page utility and telecom bills print the category summary on page 1 and the itemised
 * sub-lines on pages 2-3; the two are the same money shown twice.
 */
export const ROLLUP_LABEL = /^\s*(?:(?:sub|tussen)?totaa?l(?:en)?|samenvatting|overzicht|summary|overview|subtotal)(?![\p{L}\d])/iu;

export function reconcileMathFindings(inv: Invoice): AuditFinding[] {
  const out: AuditFinding[] = [];
  const positiveLines = inv.lineItems.filter((l) => D(l.total).gt(0));
  if (positiveLines.length < 3) return out;

  const m = (v: string) => formatMoney(v, inv.currency);

  // Detect hidden rolled-up sub-bundle duplication:
  // A single large line equals the exact subset sum of 2+ other lines on the same invoice.
  const sorted = [...positiveLines].sort((a, b) => D(b.total).cmp(D(a.total)));
  // When the lines already add up to the subtotal, only a line worded as a summary is suspect.
  const balanced = sum(inv.lineItems.map((l) => D(l.total))).eq(D(inv.subtotal));
  for (const candidate of sorted.slice(0, 4)) {
    if (balanced && !/\b(total|totaal|subtotaal|subtotal|bundle|pakket|package|summary)\b/i.test(candidate.description)) continue;
    const targetCents = Number(toMinor(candidate.total, "EUR"));
    if (targetCents < 1000) continue; // ignore trivial amounts under 10.00
    // A rollup header already excluded from the arithmetic is not a billed line: the document balances without it.
    if (ROLLUP_LABEL.test(candidate.description)) {
      const rest = sum(inv.lineItems.map((l) => D(l.total))).minus(D(candidate.total)).minus(D(inv.discounts));
      if (rest.minus(D(inv.total)).abs().lte("0.02") || rest.plus(D(inv.taxAmount)).minus(D(inv.total)).abs().lte("0.02")) continue;
    }
    const others = positiveLines.filter((l) => l.id !== candidate.id);
    const labelled = ROLLUP_LABEL.test(candidate.description) || /\b(totaa?l|package|bundle|pakket|all[- ]in|combined|consolidated|subtotal)\b/i.test(candidate.description);
    // The solver is skipped only when no two or more lines could possibly make this amount.
    if (!canReach(others.map((l) => Number(toMinor(l.total, "EUR"))).filter((c) => c >= MIN_LINE_CENTS), targetCents, 1)) continue;
    const match = solveLineSubsetSum(others, targetCents, 1);
    if (match && match.items.length >= 2) {
      // Without a word that says "this sums the others", an equal sum is often a coincidence: a 100 plan beside two 50 add-ons.
      const strong = labelled;
      const componentNames = match.items.map((x) => `"${x.description}" (${m(x.total)})`).join(" + ");
      out.push(
        makeFinding(inv, {
          ruleId: "duplicate_line",
          key: `dp-subbundle-${candidate.id}`,
          classification: "REVIEW_NEEDED",
          severity: strong ? "high" : "low",
          title: `Possible double-counted sub-bundle: "${candidate.description}" equals ${match.items.length} other lines`,
          explanation: `Line "${candidate.description}" (${m(candidate.total)}) equals the exact mathematical sum of ${componentNames}. Vendors sometimes bill both itemized components and a rolled-up summary line on the same invoice.`,
          expected: `Either the summary line or the ${match.items.length} itemized lines`,
          actual: `Both billed (${m(candidate.total)} duplicated)`,
          difference: formatMoney(candidate.total, inv.currency, { signed: true }),
          evidence: [
            `Summary candidate: "${candidate.description}" = ${m(candidate.total)}`,
            `Exact subset sum (${match.items.length} lines): ${componentNames}`,
          ],
          confidence: strong ? "high" : "low",
          confidenceReason: "Exact integer-cents dynamic programming subset-sum match across multiple distinct line items.",
          uncertainty: "Two independent sets of charges can occasionally sum to the exact same euro/cent amount by coincidence.",
          recommendedAction: "Verify whether the summary line duplicates the itemized lines above/below it and request a credit if double-billed.",
          amountAtRisk: strong ? withTax(D(candidate.total), taxFactor(inv, candidate.taxRate)) : "0.00",
        })
      );
      break;
    }
  }

  return out;
}
