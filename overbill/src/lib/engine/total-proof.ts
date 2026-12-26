/**
 * Splits "stated total − recomputed total" into named causes that add up to the whole difference, to the minor unit:
 *   total = Σ(qty × price) − discounts + tax at the stated rates + line slips + subtotal + fee + tax + footing residuals.
 */
import { isTaxInclusive, roundingAllowance } from "../audit/rules/util";
import type { Invoice } from "../types";
import { exact, fromMinor, mulMinor, toMinor } from "./minor";
import { retentionInTotal, retentionView, type RetentionView } from "./retention";

export interface ProofStep { key: "lines" | "subtotal" | "fees" | "tax" | "footing"; label: string; amount: string }
export interface TotalProof {
  expected: string; stated: string; gap: string; steps: ProofStep[]; taxChecked: boolean; taxInclusive: boolean;
  /** Holdback taken out of the printed total on purpose. It is already allowed for in `expected`, so it never shows up as a gap. */
  retention?: RetentionView & { inTotal: boolean };
}

export function totalProof(inv: Invoice): TotalProof | null {
  const cur = inv.currency, zero = BigInt(0);
  if (!inv.lineItems.length) return null;
  const m = (v: string) => toMinor(v, cur);
  const sum = (xs: bigint[]) => xs.reduce((a, b) => a + b, zero);
  const abs = (n: bigint) => (n < 0 ? -n : n);
  const items = inv.lineItems.filter((l) => l.kind === "item"), fees = inv.lineItems.filter((l) => l.kind === "fee");
  const itemSum = sum(items.map((l) => m(l.total))), feeSum = sum(fees.map((l) => m(l.total)));
  const ext = sum(inv.lineItems.map((l) => mulMinor(l.quantity, l.unitPrice, cur)));
  const discounts = m(inv.discounts), tax = m(inv.taxAmount), total = m(inv.total), held = retentionInTotal(inv);
  const inclusive = isTaxInclusive(inv, roundingAllowance("0.02", cur)); // the same reading the audit rules use
  const subtotal = m(inv.subtotal) === zero && itemSum > 0 ? itemSum : m(inv.subtotal);
  const netSubtotal = inclusive && abs(subtotal - (itemSum - tax)) <= BigInt(2);

  // Tax: group the bases by rate, spread the discount over them in proportion, round once per rate (half up).
  const bases = new Map<string, bigint>();
  let taxChecked = !inclusive;
  for (const l of inv.lineItems) {
    const rate = l.taxRate ?? inv.taxRate;
    if (rate === undefined || rate === "") { taxChecked = false; break; }
    bases.set(rate, (bases.get(rate) ?? zero) + mulMinor(l.quantity, l.unitPrice, cur));
  }
  let expectedTax = tax;
  if (taxChecked) {
    const gross = ext;
    expectedTax = sum([...bases].map(([rate, base]) => {
      const [r, places] = exact(rate);
      // base × (gross − discounts) / gross × rate / 100, as one integer division.
      // Credit lines can make the gross zero or negative, so the sign of numerator and denominator are taken apart and the rounding is half away from zero on the magnitude.
      const num = base * (gross !== zero ? gross - discounts : BigInt(1)) * r, den = (gross !== zero ? gross : BigInt(1)) * BigInt(100) * BigInt(10) ** BigInt(places);
      const neg = (num < zero) !== (den < zero) && num !== zero;
      const q = (abs(num) * BigInt(2) + abs(den)) / (abs(den) * BigInt(2));
      return neg ? -q : q;
    }));
  }

  const taxInTotal = inclusive ? zero : tax;
  const lineSlips = itemSum + feeSum - ext;
  const subResidual = netSubtotal ? zero : subtotal - itemSum;
  const feeResidual = inclusive ? zero : m(inv.fees) - feeSum;
  const taxResidual = taxChecked ? tax - expectedTax : zero;
  // Inclusive prices: a fee stated only in the summary is real money the lines do not carry. Fee lines are already in the line sums.
  const summaryFee = inclusive && m(inv.fees) > feeSum ? m(inv.fees) - feeSum : zero;
  const footing = inclusive ? total - (itemSum + feeSum + summaryFee - discounts - held) : total - (subtotal - discounts + m(inv.fees) + taxInTotal - held);
  const expected = ext - discounts + (inclusive ? summaryFee : expectedTax) - held;
  // Inclusive prices: the total is the lines less discounts, so subtotal presentation is not part of the money.
  const parts: [ProofStep["key"], string, bigint][] = [
    ["lines", "Line totals that are not quantity × price", lineSlips],
    ["subtotal", "Subtotal that is not the sum of the lines", inclusive ? zero : subResidual],
    ["fees", "Stated fees that are not the fee lines", feeResidual],
    ["tax", "Tax that does not match the rates", taxResidual],
    ["footing", "Total that does not add up from its own parts", footing],
  ];
  const f = (n: bigint) => fromMinor(n, cur);
  return {
    expected: f(expected), stated: f(total), gap: f(total - expected), taxChecked, taxInclusive: inclusive,
    ...(inv.retention ? { retention: { ...retentionView(inv)!, inTotal: inv.retention.inTotal } } : {}),
    steps: parts.filter(([, , n]) => n !== zero).map(([key, label, n]) => ({ key, label, amount: f(n) })),
  };
}

