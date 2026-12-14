import { D, Decimal, str2 } from "../audit/money";
import { normalizeDescription } from "../audit/normalize";
import type { Invoice, Tariff } from "../types";

export interface TariffRow { description: string; billed: string; expected: string; difference: string }

/** "100:0.20, :0.15" means the first 100 units at 0.20, everything above at 0.15. */
export function parseTiers(text: string): Tariff["tiers"] | null {
  const tiers: Tariff["tiers"] = [];
  let last = D(0);
  const parts = text.split(",").map((p) => p.trim()).filter(Boolean);
  for (const [n, p] of parts.entries()) {
    const m = /^(\d{1,9}(?:\.\d{1,4})?)?\s*:\s*(\d{1,9}(?:\.\d{1,6})?)$/.exec(p);
    if (!m || (!m[1] && n !== parts.length - 1) || (m[1] && D(m[1]).lte(last))) return null;
    if (m[1]) last = D(m[1]);
    tiers.push({ ...(m[1] ? { upTo: m[1] } : {}), price: m[2] });
  }
  // The last tier must be open-ended, so every quantity has a price.
  return tiers.length && tiers.length <= 20 && !tiers[tiers.length - 1].upTo ? tiers : null;
}

export function expectedCharge(t: Tariff, quantity: string, date: string): Decimal {
  let left = Decimal.max(0, D(quantity).minus(D(t.included)));
  if (t.promoPrice && t.promoEnds && date <= t.promoEnds) return left.times(D(t.promoPrice));
  let floor = D(0), total = D(0);
  for (const tier of t.tiers) {
    const size = tier.upTo ? Decimal.min(left, D(tier.upTo).minus(floor)) : left;
    total = total.plus(size.times(D(tier.price)));
    left = left.minus(size);
    if (tier.upTo) floor = D(tier.upTo);
    if (left.lte(0)) break;
  }
  return total;
}

/** Theoretical charge per matching line, before tax. Lines no rule names are left alone. */
export function checkTariffs(inv: Invoice, tariffs: Tariff[]): TariffRow[] {
  return inv.lineItems.flatMap((l) => {
    const t = tariffs.find((x) => x.currency === inv.currency && normalizeDescription(l.description).includes(normalizeDescription(x.match)));
    if (!t) return [];
    const expected = expectedCharge(t, l.quantity, inv.date).toDecimalPlaces(2);
    return [{ description: l.description, billed: str2(D(l.total)), expected: str2(expected), difference: str2(D(l.total).minus(expected)) }];
  });
}
