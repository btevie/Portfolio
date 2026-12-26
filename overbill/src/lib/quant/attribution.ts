/**
 * Why a bill differs from the previous one. Each matched line is quantity × price × (1 + tax), and the change is shared between
 * the three by Shapley value (averaged over all six orders), so no order is favoured. Everything else lands in a named bucket,
 * and the buckets always add up to the change in the total, to the cent. This is accounting, not a causal claim.
 */
import { D, Decimal, str2 } from "../audit/money";
import { normalizeDescription } from "../audit/normalize";
import { isTaxInclusive } from "../audit/rules/util";
import type { Invoice, InvoiceLineItem } from "../types";

export interface Attribution { from: string; to: string; delta: string; parts: { key: "usage" | "price" | "tax" | "lines" | "other"; label: string; amount: string }[] }

const ORDERS = [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]];
export function shapley3(before: Decimal[], after: Decimal[]): Decimal[] {
  const product = (x: Decimal[]) => x[0].times(x[1]).times(x[2]);
  const out = [D(0), D(0), D(0)];
  for (const order of ORDERS) {
    const now = [...before];
    for (const i of order) { const was = product(now); now[i] = after[i]; out[i] = out[i].plus(product(now).minus(was)); }
  }
  return out.map((v) => v.div(6));
}

/** Tax multiplier for a line: none when prices include tax, else the stated rate, else the bill's own overall share. */
function factor(inv: Invoice, inclusive: boolean, l: InvoiceLineItem): Decimal {
  if (inclusive) return D(1);
  const rate = l.taxRate ?? inv.taxRate;
  if (rate) return D(1).plus(D(rate).div(100));
  const net = D(inv.total).minus(inv.taxAmount);
  return net.gt(0) ? D(1).plus(D(inv.taxAmount).div(net)) : D(1);
}

export function attributeChange(prev: Invoice, cur: Invoice): Attribution | null {
  if (prev.currency !== cur.currency) return null;
  const incP = isTaxInclusive(prev, D("0.02")), incC = isTaxInclusive(cur, D("0.02"));
  const key = (l: InvoiceLineItem) => `${l.kind}|${normalizeDescription(l.description)}`;
  const before = new Map<string, InvoiceLineItem[]>();
  for (const l of prev.lineItems) before.set(key(l), [...(before.get(key(l)) ?? []), l]);
  let usage = D(0), price = D(0), tax = D(0), lines = D(0);
  for (const l of cur.lineItems) {
    const p = before.get(key(l))?.shift();
    if (!p) { lines = lines.plus(D(l.quantity).times(l.unitPrice).times(factor(cur, incC, l))); continue; }
    const [q, u, t] = shapley3([D(p.quantity), D(p.unitPrice), factor(prev, incP, p)], [D(l.quantity), D(l.unitPrice), factor(cur, incC, l)]);
    usage = usage.plus(q); price = price.plus(u); tax = tax.plus(t);
  }
  for (const gone of before.values()) for (const p of gone) lines = lines.minus(D(p.quantity).times(p.unitPrice).times(factor(prev, incP, p)));
  const delta = D(cur.total).minus(prev.total);
  const named = [
    { key: "usage" as const, label: "How much you used", amount: str2(usage) },
    { key: "price" as const, label: "Price per unit", amount: str2(price) },
    { key: "tax" as const, label: "Tax rate", amount: str2(tax) },
    { key: "lines" as const, label: "New or removed charges", amount: str2(lines) },
  ];
  const rest = named.reduce((s, p) => s.minus(p.amount), delta);
  return { from: str2(D(prev.total)), to: str2(D(cur.total)), delta: str2(delta), parts: [...named, { key: "other", label: "Discounts, rounding and sums that do not add up", amount: str2(rest) }] };
}
