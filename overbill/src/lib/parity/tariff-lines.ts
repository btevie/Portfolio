import { D, Decimal, round2, str2 } from "../audit/money";
import { normalizeDescription } from "../audit/normalize";
import { expectedCharge } from "../quant/tariff";
import type { Invoice, InvoiceLineItem, Tariff } from "../types";
import type { LineTry } from "../sim/what-if";

/**
 * Prices every line a tariff names. Lines under one tariff share its included units and tiers, so the charge is worked out on their
 * combined quantity and then shared out by quantity. The exact line total is kept: an average unit price alone would round it away.
 */
export function tariffLines(
  inv: Invoice, tariffs: Tariff[], date: string,
  opts: { pick?: (t: Tariff) => boolean; qty?: (l: InvoiceLineItem) => Decimal; skip?: (l: InvoiceLineItem) => boolean } = {},
): Record<string, LineTry> {
  const qty = opts.qty ?? ((l: InvoiceLineItem) => D(l.quantity));
  const groups = new Map<Tariff, InvoiceLineItem[]>();
  for (const l of inv.lineItems) {
    if (opts.skip?.(l) || !qty(l).gt(0)) continue;
    const text = normalizeDescription(l.description);
    const t = tariffs.find((x) => x.currency === inv.currency && (opts.pick?.(x) ?? true) && text.includes(normalizeDescription(x.match)));
    if (t) groups.set(t, [...(groups.get(t) ?? []), l]);
  }
  const out: Record<string, LineTry> = {};
  for (const [t, lines] of groups) {
    const all = lines.reduce((a, l) => a.plus(qty(l)), D(0));
    const charge = round2(expectedCharge(t, all.toString(), date));
    let cum = D(0), given = D(0);
    lines.forEach((l, n) => {
      // Shares come from rounded cumulative amounts, so they always add up to the charge and none can go negative.
      const q = qty(l); cum = cum.plus(q);
      const share = n === lines.length - 1 ? charge.minus(given) : round2(charge.times(cum).div(all)).minus(given);
      given = given.plus(share);
      out[l.id] = { quantity: q.toString(), unitPrice: share.div(q).toDecimalPlaces(6).toString(), total: str2(share) };
    });
  }
  return out;
}
