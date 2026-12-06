import { D, Decimal, formatMoney, round2, str2, sum } from "../audit/money";
import { RULE_META } from "../audit/engine";
import { isTaxInclusive, roundingAllowance } from "../audit/rules/util";
import { findingsForLine } from "../engagement";
import type { AuditFinding, Invoice } from "../types";
import { CATEGORY_LABEL, type BillCategory } from "./bills";

export interface MathCheck { label: string; formula: string; expected: string; stated: string; difference: string; ok: boolean }
export interface LineProof { id: string; line: number; description: string; check: MathCheck; findings: AuditFinding[] }
export interface Proof { lines: LineProof[]; totals: MathCheck[]; other: AuditFinding[]; failed: number; checked: number }

const check = (label: string, formula: string, expected: Decimal, stated: string, tol: Decimal): MathCheck => {
  const diff = D(stated).minus(round2(expected));
  return { label, formula, expected: str2(round2(expected)), stated: str2(D(stated)), difference: str2(diff), ok: diff.abs().lte(tol) };
};

/** Recomputes every figure on the bill from the figures printed on it, and pins each finding to its line. */
export function buildProof(inv: Invoice, findings: AuditFinding[]): Proof {
  const real = findings.filter((f) => !f.informational);
  const tol = roundingAllowance("0.01", inv.currency); // whole-yen currencies round to 1, not 0.01
  const pinned = new Set<string>();
  const lines = inv.lineItems.map((l, i) => {
    const hits = findingsForLine(l, real);
    hits.forEach((f) => pinned.add(f.id));
    return { id: l.id, line: i + 1, description: l.description, findings: hits, check: check(`Line ${i + 1}`, `${l.quantity} × ${l.unitPrice}`, D(l.quantity).times(D(l.unitPrice)), l.total, tol) };
  });
  const of = (k: "item" | "fee") => sum(inv.lineItems.filter((l) => l.kind === k).map((l) => D(l.total)));
  const itemSum = of("item");
  const inclusive = isTaxInclusive(inv, tol);
  // A subtotal that was never listed reads as 0.00: that is a missing figure, not a stated zero, so it is not compared.
  const subtotalMissing = D(inv.subtotal).eq(0) && D(inv.total).gt(0) && (inv.lineItems.length === 0 || itemSum.gt(0));
  // Lines that already contain the tax next to a subtotal printed ex-tax are one document read two ways, not an error.
  const subtotalIsNet = inclusive && !subtotalMissing && D(inv.subtotal).minus(itemSum.minus(D(inv.taxAmount))).abs().lte(tol.times(3));
  const hasBreakdown = inv.lineItems.length > 0;
  const subtotal = subtotalMissing ? itemSum : D(inv.subtotal);
  const base = (subtotalIsNet ? itemSum : subtotal).plus(D(inv.fees)).minus(D(inv.discounts));
  const totals: MathCheck[] = [];
  const hasItems = inv.lineItems.some((l) => l.kind === "item"), hasFees = inv.lineItems.some((l) => l.kind === "fee");
  if (!subtotalMissing && hasItems) totals.push(subtotalIsNet ? check("Subtotal", "item lines − tax included (printed before tax)", itemSum.minus(D(inv.taxAmount)), inv.subtotal, tol.times(3)) : check("Subtotal", "sum of item lines", itemSum, inv.subtotal, tol));
  if (hasFees || D(inv.fees).eq(0)) totals.push(check("Fees", "sum of fee lines", of("fee"), inv.fees, tol)); // fees stated without fee lines have nothing to be added up from
  // With neither a subtotal nor lines there is nothing to add up: the total check is unavailable, not failed.
  if (hasBreakdown || !subtotalMissing) totals.push(check("Total", inclusive ? "subtotal + fees − discounts (tax included)" : "subtotal + fees − discounts + tax", inclusive ? base : base.plus(D(inv.taxAmount)), inv.total, tol));
  const all = [...lines.map((l) => l.check), ...totals];
  return { lines, totals, other: real.filter((f) => !pinned.has(f.id)), failed: all.filter((c) => !c.ok).length, checked: all.length };
}

const whole = (v: Decimal.Value, currency: string) => `about ${formatMoney(D(v).toDecimalPlaces(0).toFixed(2), currency)}`;

/**
 * A summary safe to show others. Built only from category, currency, rounded amounts, counts and fixed check names:
 * no vendor, person, invoice number, date, line text or finding wording can reach it.
 */
export function shareSummary(input: { category: BillCategory; currency: string; total: string; questioned: string; recovered: string; proof: Proof; ruleNames: string[] }): string | null {
  if (input.category === "medical") return null; // health information stays private
  const counts = new Map<string, number>();
  // Only short plain labels pass: a finding title or an editable name with digits or punctuation cannot reach the shared text.
  const fixed = new Set(RULE_META.map((r) => r.name)); // only the app's own check names: nothing a person typed or a finding wrote
  for (const raw of input.ruleNames) { const n = fixed.has(raw) ? raw : "Other check"; counts.set(n, (counts.get(n) ?? 0) + 1); }
  return [
    `Bill proof summary (${CATEGORY_LABEL[input.category]})`,
    `Billed: ${whole(input.total, input.currency)}`,
    D(input.questioned).gt(0) ? `Questioned, not yet confirmed: ${whole(input.questioned, input.currency)}` : "No money currently questioned",
    ...(D(input.recovered).gt(0) ? [`Recovered (self-reported): ${whole(input.recovered, input.currency)}`] : []),
    `Arithmetic: ${input.proof.checked - input.proof.failed} of ${input.proof.checked} sums reproduce`,
    ...[...counts].map(([n, c]) => `- ${n}: ${c}`),
    "Checked with Overbill, on this device. Names, numbers and dates left out.",
  ].join("\n");
}
