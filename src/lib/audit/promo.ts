/**
 * Tells an expected post-promo step-up apart from an unannounced rise. Uses only what the person recorded: the promo on a
 * bill, a vendor tariff's promo end, or a promo contract rate. Nothing is guessed from the size of a jump.
 */
import { ratesOn } from "../ledger/rates";
import type { ContractRate, Invoice, ISODate, Vendor } from "../types";
import { D } from "./money";
import { normalizeDescription } from "./normalize";

export interface PromoWindow {
  /** Last day of the discounted price. */
  ends: ISODate;
  /** Words the line must contain. Absent: any line on the bill. */
  match?: string;
  promoPrice?: string;
  /** The announced unit price afterwards. */
  standardPrice?: string;
}

/** Every promo recorded for this vendor in this currency. `bills` are this bill and the earlier ones. */
export function promoWindows(inv: Invoice, bills: Invoice[], vendor: Vendor | undefined, rates: ContractRate[]): PromoWindow[] {
  const own = rates.filter((r) => r.vendorId === inv.vendorId && r.currency === inv.currency);
  return [
    ...bills.flatMap((b) => (b.promo ? [b.promo] : [])),
    ...(vendor?.contract?.tariffs ?? []).flatMap((t) => (t.currency === inv.currency && t.promoEnds && t.promoPrice
      ? [{ ends: t.promoEnds, match: t.match, promoPrice: t.promoPrice, ...(t.tiers.length === 1 ? { standardPrice: t.tiers[0].price } : {}) }] : [])),
    ...own.flatMap((r) => {
      if (!r.promo || !r.validTo) return [];
      const after = ratesOn(own.filter((s) => !s.promo && normalizeDescription(s.match) === normalizeDescription(r.match)), inv.date)[0];
      return [{ ends: r.validTo, match: r.match, promoPrice: r.unitPrice, ...(after ? { standardPrice: after.unitPrice } : {}) }];
    }),
  ];
}

export type StepUp =
  /** A recorded promo ended between the two bills and the new price is within what was announced (or none was announced). */
  | { kind: "expected"; ends: ISODate; standardPrice?: string }
  /** The promo ended, but the price went past the announced one. */
  | { kind: "above_announced"; ends: ISODate; standardPrice: string }
  | { kind: "unannounced" };

/** Classifies one price rise on a line. `prevUnit`/`unit` are absent when a discount line or bill discount fell away. */
export function classifyStepUp(windows: PromoWindow[], description: string, previousDate: ISODate, date: ISODate, prevUnit?: string, unit?: string): StepUp {
  const text = normalizeDescription(description);
  const w = windows
    .filter((p) => !p.match || text.includes(normalizeDescription(p.match)))
    // Expired by this bill, and this is the first bill to show it: the one before was still inside the promo, or still at the promo price.
    .filter((p) => p.ends < date && (previousDate <= p.ends || (!!p.promoPrice && !!prevUnit && D(prevUnit).eq(D(p.promoPrice)))))
    // The most specific, then latest, record wins.
    .sort((a, b) => (b.match?.length ?? 0) - (a.match?.length ?? 0) || b.ends.localeCompare(a.ends) || Number(!!b.standardPrice) - Number(!!a.standardPrice))[0];
  if (!w) return { kind: "unannounced" };
  if (w.standardPrice && unit && D(unit).gt(D(w.standardPrice))) return { kind: "above_announced", ends: w.ends, standardPrice: w.standardPrice };
  return { kind: "expected", ends: w.ends, ...(w.standardPrice ? { standardPrice: w.standardPrice } : {}) };
}
