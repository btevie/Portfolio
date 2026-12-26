/**
 * Level 11: splits the change between two bills into price, usage, new or removed lines, and tax and surcharges. For a line on
 * both bills, price and usage are the two-factor Shapley values of quantity × price, computed exactly in integers. Anything
 * the printed figures do not explain (discounts, rounding, sums that do not add up) is kept apart as `other`, never spread
 * over the causes. rate + usage + newLines + taxSurcharge + other always equals the difference in totals, to the cent.
 */
import { assertCents, roundRatio, scaled } from "./cents";

export interface SplitLine { key: string; quantity: string; unitPrice: string; totalCents: number; surcharge?: boolean }
export interface SplitBill { totalCents: number; /** Tax and any charge added on top of the lines. 0 when prices include tax. */ addedCents: number; lines: SplitLine[] }
export interface Split { deltaCents: number; rateCents: number; usageCents: number; newLinesCents: number; taxSurchargeCents: number; otherCents: number }

const TWICE = BigInt(20_000_000_000), ONCE = BigInt(10_000_000_000); // quantity and price carry 6 decimals each; cents carry 2

export function splitChange(prev: SplitBill, cur: SplitBill): Split {
  assertCents([prev.totalCents, prev.addedCents, cur.totalCents, cur.addedCents, ...prev.lines.map((l) => l.totalCents), ...cur.lines.map((l) => l.totalCents)]);
  const before = new Map<string, SplitLine[]>();
  for (const l of prev.lines) before.set(l.key, [...(before.get(l.key) ?? []), l]);
  let rate = 0, usage = 0, fresh = 0, extra = cur.addedCents - prev.addedCents;
  for (const l of cur.lines) {
    const p = before.get(l.key)?.shift();
    if (!p) { fresh += l.totalCents; continue; }
    if (l.surcharge) { extra += l.totalCents - p.totalCents; continue; }
    const q0 = scaled(p.quantity, 6), p0 = scaled(p.unitPrice, 6), q1 = scaled(l.quantity, 6), p1 = scaled(l.unitPrice, 6);
    if (q0 === null || p0 === null || q1 === null || p1 === null) continue; // unreadable: the change stays in `other`
    const use = Number(roundRatio((q1 - q0) * (p0 + p1), TWICE, "half-even"));
    const both = Number(roundRatio(q1 * p1, ONCE, "half-up") - roundRatio(q0 * p0, ONCE, "half-up"));
    usage += use; rate += both - use;
  }
  for (const gone of before.values()) for (const p of gone) fresh -= p.totalCents;
  const deltaCents = cur.totalCents - prev.totalCents;
  return { deltaCents, rateCents: rate, usageCents: usage, newLinesCents: fresh, taxSurchargeCents: extra, otherCents: deltaCents - rate - usage - fresh - extra };
}
