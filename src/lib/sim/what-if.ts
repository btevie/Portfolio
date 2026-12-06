import { D, Decimal, isValidDecimal, round2, str2, sum } from "../audit/money";
import { isTaxInclusive } from "../audit/rules/util";
import type { Invoice, InvoiceLineItem } from "../types";

export interface LineTry { quantity?: string; unitPrice?: string; /** An exact line total that replaces quantity × unit price, e.g. a tiered tariff charge. */ total?: string; /** A contract ceiling on the unit price. */ cap?: string }
export interface SandboxEdits { lines?: Record<string, LineTry>; taxRate?: string; discounts?: string }

export interface LineImpact {
  id: string; description: string;
  /** Change to the total caused by this line, tax included (cents). */
  deltaCents: number;
  /** ∂Total/∂unitPrice: cents added to the total per extra cent on the unit price. */
  perPriceCent: number;
  /** ∂Total/∂quantity: cents added to the total by one more unit. */
  perUnitCents: number;
}
export interface Change { field: string; from: string; to: string }
export interface SandboxResult { invoice: Invoice; deltaCents: number; discountDeltaCents: number; taxRateDeltaCents: number; lines: LineImpact[]; changes: Change[]; error?: string }

const cents = (d: Decimal) => d.times(100).round().toNumber();
const ok = (v: string) => isValidDecimal(v.trim()) && !v.trim().startsWith("-");

/**
 * Recomputes a bill with trial figures. Totals move from the *stated* figures by exactly the modelled change, so an untouched sandbox
 * reproduces the bill to the cent, including any error already printed on it.
 */
export function simulate(inv: Invoice, edits: SandboxEdits): SandboxResult {
  const none: SandboxResult = { invoice: inv, deltaCents: 0, discountDeltaCents: 0, taxRateDeltaCents: 0, lines: [], changes: [] };
  const given = [edits.taxRate, edits.discounts, ...Object.values(edits.lines ?? {}).flatMap((l) => [l.quantity, l.unitPrice, l.total, l.cap])].filter((v): v is string => !!v?.trim());
  if (!given.every(ok)) return { ...none, error: "Use plain amounts of zero or more." };
  const pick = (v: string | undefined, d: string) => (v?.trim() ? v.trim() : d);
  const lines: InvoiceLineItem[] = inv.lineItems.map((l) => {
    const t = edits.lines?.[l.id];
    const quantity = pick(t?.quantity, l.quantity);
    let unitPrice = pick(t?.unitPrice, l.unitPrice);
    if (t?.cap?.trim() && D(unitPrice).gt(D(t.cap.trim()))) unitPrice = t.cap.trim();
    const exact = t?.total?.trim();
    const touched = !D(quantity).eq(l.quantity) || !D(unitPrice).eq(l.unitPrice) || (!!exact && !D(exact).eq(l.total));
    return touched ? { ...l, quantity, unitPrice, total: exact ? str2(D(exact)) : str2(round2(D(quantity).times(D(unitPrice)))) } : l;
  });
  const discounts = pick(edits.discounts, inv.discounts);
  const newRate = edits.taxRate?.trim() || undefined;
  const impliedBase = sum(inv.lineItems.map((l) => D(l.total))).minus(D(inv.discounts));
  const inclusive = isTaxInclusive(inv, D("0.01"));
  const implied = impliedBase.gt(0) ? D(inv.taxAmount).div(impliedBase).times(100) : D(0);
  const rateOf = (l: InvoiceLineItem, override?: string) => D(override ?? l.taxRate ?? inv.taxRate ?? implied);
  const model = (ls: InvoiceLineItem[], disc: string, override?: string) => {
    const gross = sum(ls.map((l) => D(l.total)));
    const tax = sum(ls.map((l) => D(l.total).times(rateOf(l, override)).div(inclusive ? rateOf(l, override).plus(100) : 100)));
    const share = gross.gt(0) ? Decimal.max(0, gross.minus(D(disc))).div(gross) : D(0);
    return tax.times(share);
  };
  const taxDelta = (ls: InvoiceLineItem[], disc: string, override?: string) => round2(model(ls, disc, override).minus(model(inv.lineItems, inv.discounts)));
  const totalDelta = (ls: InvoiceLineItem[], disc: string, override?: string) => {
    const goods = sum(ls.map((l, i) => D(l.total).minus(D(inv.lineItems[i].total)))).minus(D(disc).minus(D(inv.discounts)));
    return inclusive ? goods : goods.plus(taxDelta(ls, disc, override));
  };
  const kindDelta = (k: "item" | "fee") => sum(lines.map((l, i) => (l.kind === k ? D(l.total).minus(D(inv.lineItems[i].total)) : D(0))));
  if (newRate && D(newRate).gt(100)) return { ...none, error: "A tax rate is at most 100%." };
  const total = D(inv.total).plus(totalDelta(lines, discounts, newRate));
  if (total.isNegative() || (D(discounts).gt(inv.discounts) && D(discounts).gt(sum(lines.map((l) => D(l.total)))))) return { ...none, error: "The discount is larger than the bill." };
  const next: Invoice = {
    ...inv, lineItems: newRate ? lines.map((l) => (l.taxRate !== undefined ? { ...l, taxRate: newRate } : l)) : lines, discounts,
    subtotal: str2(D(inv.subtotal).plus(kindDelta("item"))), fees: str2(D(inv.fees).plus(kindDelta("fee"))),
    taxAmount: str2(Decimal.max(0, D(inv.taxAmount).plus(taxDelta(lines, discounts, newRate)))), total: str2(total),
    ...(newRate ? { taxRate: newRate } : {}),
  };
  // Anything longer than the saved format allows would make the loader drop the whole bill on the next visit.
  if (![next.subtotal, next.fees, next.taxAmount, next.total, ...next.lineItems.map((l) => l.total)].every(ok)) return { ...none, error: "Those figures are too large to save." };
  const changes: Change[] = [];
  const note = (field: string, from: string, to: string) => { if (from !== to) changes.push({ field, from, to }); };
  inv.lineItems.forEach((l, i) => { const n = next.lineItems[i]; for (const k of ["quantity", "unitPrice", "total", "taxRate"] as const) note(`line:${l.id}:${k}`, l[k] ?? "", n[k] ?? ""); });
  for (const k of ["subtotal", "discounts", "fees", "taxRate", "taxAmount", "total"] as const) note(k, inv[k] ?? "", next[k] ?? "");
  const factor = (l: InvoiceLineItem) => (inclusive ? D(1) : rateOf(l, newRate).div(100).plus(1));
  return {
    invoice: next, changes, deltaCents: cents(D(next.total).minus(D(inv.total))),
    discountDeltaCents: cents(totalDelta(inv.lineItems, discounts)), taxRateDeltaCents: newRate ? cents(totalDelta(inv.lineItems, inv.discounts, newRate)) : 0,
    lines: next.lineItems.map((l, i) => ({
      id: l.id, description: l.description,
      deltaCents: cents(totalDelta(inv.lineItems.map((o, k) => (k === i ? lines[i] : o)), inv.discounts)),
      perPriceCent: D(l.quantity).times(factor(l)).toDecimalPlaces(4).toNumber(), perUnitCents: cents(D(l.unitPrice).times(factor(l))),
    })),
  };
}

/** The bill with the trial figures written in, each remembering what was first read. */
export function recordEdits(original: Invoice, r: SandboxResult, at: string): Invoice {
  const edits = { ...original.edits };
  for (const c of r.changes) edits[c.field] = { from: edits[c.field]?.from ?? c.from, to: c.to, at };
  const next: Invoice = { ...r.invoice, edits };
  if (next.paidAmount && D(next.paidAmount).gte(D(next.total))) { delete next.paidAmount; next.paymentStatus = "paid"; }
  return next;
}
