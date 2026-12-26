import { D, str2 } from "../audit/money";
import { normalizeDescription } from "../audit/normalize";
import type { Invoice, InvoiceLineItem } from "../types";

/** What moves the total: your own usage, or fixed charges. */
const FIXED = /\b(standing|vastrecht|abonnement|subscription|base|network|netbeheer|netbeheerkosten|connection|aansluiting|line rental|monthly fee|service fee)\b/i;
export const isFixed = (l: InvoiceLineItem) => l.kind === "fee" || FIXED.test(l.description);

export interface Elasticity {
  /** % change in the lines' total for a 1% change in all usage quantities. */
  usage: number;
  /** The same for a 1% change in fixed charges. */
  fixed: number;
  /** Against the previous bill, lines matched by description: more or less use, a changed price, fixed charges, and lines that came or went. */
  change: { usage: string; price: string; fixed: string; other: string } | null;
}

export function elasticity(inv: Invoice, previous?: Invoice): Elasticity | null {
  const total = inv.lineItems.reduce((s, l) => s.plus(l.total), D(0));
  if (total.lte(0)) return null;
  const fixedSum = inv.lineItems.filter(isFixed).reduce((s, l) => s.plus(l.total), D(0));
  const share = fixedSum.div(total).toNumber();
  let change: Elasticity["change"] = null;
  if (previous && previous.currency === inv.currency) {
    const key = (l: InvoiceLineItem) => normalizeDescription(l.description);
    const before = new Map(previous.lineItems.map((l) => [key(l), l]));
    let usage = D(0), price = D(0), fixed = D(0), other = D(0);
    for (const l of inv.lineItems) {
      const p = before.get(key(l));
      if (!p) { other = other.plus(l.total); continue; }
      before.delete(key(l));
      const diff = D(l.total).minus(p.total);
      if (isFixed(l)) { fixed = fixed.plus(diff); continue; }
      const u = D(l.quantity).minus(p.quantity).times(p.unitPrice);
      usage = usage.plus(u); price = price.plus(diff.minus(u));
    }
    for (const p of before.values()) other = other.minus(p.total);
    change = { usage: str2(usage), price: str2(price), fixed: str2(fixed), other: str2(other) };
  }
  return { usage: 1 - share, fixed: share, change };
}
