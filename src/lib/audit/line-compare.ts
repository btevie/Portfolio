import type { Invoice } from "../types";
import { fromMinor, toMinor } from "../engine/minor";
import { D, round2, str2 } from "./money";
import { normalizeDescription } from "./normalize";
import { priorInvoices } from "./history";
import { isSummaryOnly } from "./input-detail";
import { classifyStepUp, promoWindows, type StepUp } from "./promo";
import type { AuditContext } from "./types";

export interface LineCompareRow {
  description: string;
  kind: "item" | "fee";
  status: "changed" | "same" | "new" | "gone";
  prevUnit?: string; unit?: string;
  prevQty?: string; qty?: string;
  prevTotal?: string; total?: string;
  /** Line total now minus before, exact, in the currency's minor units (cents) as an integer string. A new or gone line counts against zero. */
  deltaMinor: string;
  /** The same figure as a decimal string. */
  delta: string;
  /** Unit-price change (decimal string, invoice currency); only when the same line exists on both invoices. */
  unitDiff?: string;
  /** Percent change of the unit price, 1 decimal. Null when the earlier price was zero. */
  unitPct?: string | null;
  /** Only on a rise: a higher unit price, or a discount line that fell away. */
  step?: StepUp;
}

export interface LineComparison {
  previous: Invoice;
  rows: LineCompareRow[];
  /** This bill, or every earlier one, gives only a total, so there are no lines to compare. */
  skipped?: "SUMMARY_ONLY";
  /** Set when the invoice-level discount got smaller. */
  discountDrop?: { from: string; to: string; step: StepUp };
}

type Line = Invoice["lineItems"][number];
const key = (l: Line) => `${l.kind}|${normalizeDescription(l.description)}`;

/**
 * Compares lines with the most recent earlier itemised invoice from the same vendor and currency. Lines are matched only by
 * identical normalised description (and kind); anything else is shown as new / no longer billed, never paired by guess.
 * Repeated descriptions pair one to one: identical figures first, then same unit price, then in printed order.
 */
export function compareLines(inv: Invoice, ctx: AuditContext): LineComparison | null {
  const prior = priorInvoices(inv, ctx);
  const latest = prior[prior.length - 1];
  if (!latest) return null;
  const previous = [...prior].reverse().find((p) => !isSummaryOnly(p));
  if (isSummaryOnly(inv) || !previous) return { previous: latest, rows: [], skipped: "SUMMARY_ONLY" };

  const left = new Map<string, Line[]>();
  for (const l of previous.lineItems) left.set(key(l), [...(left.get(key(l)) ?? []), l]);
  const pairs = new Map<Line, Line>();
  const tests: ((a: Line, b: Line) => boolean)[] = [
    (a, b) => D(a.unitPrice).eq(D(b.unitPrice)) && D(a.quantity).eq(D(b.quantity)) && D(a.total).eq(D(b.total)),
    (a, b) => D(a.unitPrice).eq(D(b.unitPrice)),
    () => true,
  ];
  for (const fits of tests) for (const l of inv.lineItems) {
    if (pairs.has(l)) continue;
    const list = left.get(key(l)) ?? [];
    const at = list.findIndex((p) => fits(p, l));
    if (at >= 0) pairs.set(l, list.splice(at, 1)[0]);
  }

  const windows = promoWindows(inv, [...prior, inv], ctx.vendor, ctx.contractRates);
  const minor = (v: string) => toMinor(v, inv.currency);
  const money = (n: bigint) => ({ deltaMinor: n.toString(), delta: fromMinor(n, inv.currency) });
  const step = (description: string, prevUnit?: string, unit?: string) => classifyStepUp(windows, description, previous.date, inv.date, prevUnit, unit);

  const rows: LineCompareRow[] = inv.lineItems.map((l) => {
    const p = pairs.get(l);
    if (!p) return { description: l.description, kind: l.kind, status: "new", unit: l.unitPrice, qty: l.quantity, total: l.total, ...money(minor(l.total)) };
    const diff = D(l.unitPrice).minus(D(p.unitPrice));
    const change = minor(l.total) - minor(p.total);
    const same = diff.isZero() && D(l.quantity).eq(D(p.quantity)) && change === BigInt(0);
    return {
      description: l.description, kind: l.kind, status: same ? "same" : "changed",
      prevUnit: p.unitPrice, unit: l.unitPrice, prevQty: p.quantity, qty: l.quantity, prevTotal: p.total, total: l.total,
      ...money(change),
      unitDiff: str2(round2(diff)),
      unitPct: D(p.unitPrice).isZero() ? null : diff.div(D(p.unitPrice)).times(100).toDecimalPlaces(1).toFixed(1),
      ...(diff.gt(0) ? { step: step(l.description, p.unitPrice, l.unitPrice) } : {}),
    };
  });
  for (const p of previous.lineItems) {
    if (!left.get(key(p))?.includes(p)) continue;
    rows.push({ description: p.description, kind: p.kind, status: "gone", prevUnit: p.unitPrice, prevQty: p.quantity, prevTotal: p.total, ...money(-minor(p.total)),
      ...(D(p.total).lt(0) ? { step: step(p.description) } : {}) });
  }
  const dropped = minor(previous.discounts) > minor(inv.discounts);
  return { previous, rows, ...(dropped ? { discountDrop: { from: previous.discounts, to: inv.discounts, step: step("discount") } } : {}) };
}
