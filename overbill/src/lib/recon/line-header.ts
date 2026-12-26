import { D, type Decimal } from "../audit/money";
import { normalizeDescription } from "../audit/normalize";
import { baseService } from "../domain/tariff-rules";
import type { Invoice } from "../types";
import { billsByVendor, cents, fromCents, make, median, money, powerOfTen, type ReconFinding } from "./common";

/** A header up to this many percent above the vendor's usual total still "looks normal". */
export const HEADER_NEAR_PCT = 3;
/** A unit price this far above the vendor's usual (percent) is a rise worth naming. */
const RISE_PCT = 2;

interface Hit { kind: "mismatch" | "new_fee" | "price"; cents: number; text: string }

/** The usual unit price of each service on the earlier bills, from the aggregate of that bill's lines, so one stray line cannot set the baseline. */
function usualUnits(prior: Invoice[]): Map<string, Decimal> {
  const per = new Map<string, Decimal[]>();
  for (const p of prior) {
    const agg = new Map<string, { q: Decimal; t: Decimal }>();
    for (const l of p.lineItems) { if (l.kind !== "item" || D(l.total).lte(0) || D(l.quantity).lte(0)) continue; const k = baseService(l.description); if (!k) continue; const a = agg.get(k) ?? { q: D(0), t: D(0) }; a.q = a.q.plus(D(l.quantity)); a.t = a.t.plus(D(l.total)); agg.set(k, a); }
    for (const [k, a] of agg) per.set(k, [...(per.get(k) ?? []), a.t.div(a.q)]);
  }
  const out = new Map<string, Decimal>();
  for (const [k, u] of per) if (u.length >= 2) out.set(k, median(u));
  return out;
}

/**
 * Line items that overcharge while the header total looks normal, or is pulled back to normal by a credit, discount or negative line.
 * Three line signals, all in whole cents: quantity x unit price that does not give the line total, a fee not on any of the earlier bills, and a unit price above the usual.
 * Needs two earlier bills. A header that is already off is the main audit's job, and decimal slips by a power of ten belong to the unit-scale check.
 */
export function lineHeaderOffset(invoices: Invoice[]): ReconFinding[] {
  const out: ReconFinding[] = [];
  for (const bills of billsByVendor(invoices).values()) {
    for (let i = 2; i < bills.length; i++) {
      const inv = bills[i], prior = bills.slice(Math.max(0, i - 6), i);
      const base = median(prior.map((p) => D(cents(p.total)))).toNumber(), header = cents(inv.total);
      if (base <= 0) continue;
      const seen = new Set(prior.flatMap((p) => p.lineItems.map((l) => normalizeDescription(l.description)))), usual = usualUnits(prior);
      const hits: Hit[] = [];
      // The usual price is built from every line of a service, so this bill's lines of one service are added up the same way.
      const agg = new Map<string, { total: Decimal; qty: Decimal }>(), reported = new Set<string>();
      for (const l of inv.lineItems) { if (l.kind === "fee" || D(l.total).lte(0) || D(l.quantity).lte(0)) continue; const k = baseService(l.description), a = agg.get(k) ?? { total: D(0), qty: D(0) }; agg.set(k, { total: a.total.plus(D(l.total)), qty: a.qty.plus(D(l.quantity)) }); }
      for (const l of inv.lineItems) {
        const total = D(l.total), qty = D(l.quantity), unit = D(l.unitPrice);
        if (total.lte(0) || qty.lte(0)) continue;
        const stated = cents(total);
        if (unit.gt(0)) {
          const calc = cents(qty.times(unit)), diff = stated - calc;
          if (diff > 1 && powerOfTen(total.div(qty.times(unit)), 0.005) === null) { hits.push({ kind: "mismatch", cents: diff, text: `"${l.description}": ${l.quantity} x ${unit.toString()} is ${money(fromCents(calc), inv.currency)}, line says ${money(l.total, inv.currency)}` }); continue; }
        }
        if (l.kind === "fee") {
          if (!seen.has(normalizeDescription(l.description))) hits.push({ kind: "new_fee", cents: stated, text: `"${l.description}" ${money(l.total, inv.currency)} is on none of the ${prior.length} earlier bills` });
          continue;
        }
        const key = baseService(l.description), u0 = usual.get(key);
        if (!u0 || u0.lte(0)) continue;
        if (reported.has(key)) continue;
        const a = agg.get(key)!, u = a.total.div(a.qty);
        if (u.gt(u0.times(100 + RISE_PCT).div(100)) && powerOfTen(u.div(u0)) === null) {
          reported.add(key);
          const extra = cents(u.minus(u0).times(a.qty));
          if (extra >= 1) hits.push({ kind: "price", cents: extra, text: `"${l.description}": ${u.toDecimalPlaces(4).toString()} a unit against a usual ${u0.toDecimalPlaces(4).toString()}` });
        }
      }
      const excess = hits.reduce((a, h) => a + h.cents, 0);
      if (!excess) continue;
      // What pulls the header down: negative lines or the stated discount, whichever is larger so one credit is not counted twice.
      const negative = inv.lineItems.reduce((a, l) => (D(l.total).lt(0) ? a + cents(D(l.total).abs()) : a), 0), offset = Math.max(negative, cents(inv.discounts));
      // A header above the usual band is the main audit's job. One at or below it, with overcharged lines inside, is what this check is for.
      const above = (v: number) => v * 100 > base * (100 + HEADER_NEAR_PCT);
      const masked = offset > 0 && above(header + offset);
      if (above(header)) continue;
      out.push(make(inv, { key: inv.id, kind: "line_header_offset", severity: masked || excess >= 5000 ? "high" : "medium",
        title: masked ? `A credit hides overcharged lines on ${inv.number}` : `Header looks normal, lines do not: ${inv.number}`,
        detail: `The total ${money(inv.total, inv.currency)} is not above the usual ${money(fromCents(Math.round(base)), inv.currency)}${masked ? `, but only because of ${money(fromCents(offset), inv.currency)} of credit or discount` : ""}. The lines hold ${money(fromCents(excess), inv.currency)} that the earlier bills did not.`,
        expected: `Lines in line with the last ${prior.length} bills`, actual: `${hits.length} line${hits.length === 1 ? "" : "s"}, ${money(fromCents(excess), inv.currency)} above`, amount: fromCents(excess),
        evidence: [...hits.map((h) => h.text), `Header ${money(inv.total, inv.currency)}; usual ${money(fromCents(Math.round(base)), inv.currency)} over the last ${prior.length} bills`, ...(offset ? [`Credit or discount on this bill: ${money(fromCents(offset), inv.currency)}`] : [])],
        uncertainty: "A one-off charge you asked for, or a credit that was meant to cover these lines, would explain it. Check the lines, not just the total." }));
    }
  }
  return out;
}
