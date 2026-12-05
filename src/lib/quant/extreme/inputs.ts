import { D } from "../../audit/money";
import { normalizeDescription, normalizeVendor, parseISO, daysBetween } from "../../audit/normalize";
import { isEarlier } from "../../audit/history";
import type { Invoice, Tariff } from "../../types";
import { toCents } from "./core";
import type { FeatureRow } from "./copula";
import { IDENTITY_CURVE, type PricingCurve } from "./filters";

const ratioBps = (part: number, whole: number, step = 1) => (whole > 0 ? Math.round((part * 10_000) / whole / step) * step : 0);

export function features(i: Invoice): FeatureRow {
  const items = i.lineItems.filter((l) => l.kind === "item");
  const qty = items.reduce((a, l) => a.plus(D(l.quantity)), D(0));
  const net = items.reduce((a, l) => a.plus(D(l.total)), D(0));
  const base = toCents(i.subtotal) - toCents(i.discounts) + toCents(i.fees);
  return {
    unitPrice: qty.gt(0) ? toCents(net.div(qty).toFixed(2)) : 0,
    quantity: qty.toNumber(),
    taxRate: ratioBps(toCents(i.taxAmount), base, 10),
    feeRatio: ratioBps(toCents(i.fees), toCents(i.total)),
    discountPct: ratioBps(toCents(i.discounts), toCents(i.subtotal)),
  };
}

/** Same vendor and currency, strictly earlier, oldest first. Credit notes are not history. */
export const historyOf = (inv: Invoice, all: Invoice[]) => {
  const key = normalizeVendor(inv.vendorName);
  return all.filter((o) => o.id !== inv.id && !o.isCredit && o.currency === inv.currency && normalizeVendor(o.vendorName) === key && isEarlier(o, inv))
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.createdAt - b.createdAt));
};

export const gapsInDays = (series: Invoice[]) => series.slice(1).flatMap((i, n) => { const a = parseISO(series[n].date), b = parseISO(i.date); return a === null || b === null ? [] : [daysBetween(a, b)]; });

export function curveFromTariff(t: Tariff): PricingCurve {
  const micros = (v: string) => D(v).times(1_000_000).toDecimalPlaces(0).toNumber();
  return { included: D(t.included).toNumber(), tiers: t.tiers.map((x) => ({ ...(x.upTo ? { upTo: D(x.upTo).toNumber() } : {}), priceMicros: micros(x.price) })) };
}

export interface FilterSeries { history: number[]; observed: number; curve: PricingCurve; basis: string }

/** With a saved tariff the filters follow the matching line through its tiers; otherwise they follow the bill total. */
export function filterSeries(inv: Invoice, history: Invoice[], tariffs: Tariff[] = []): FilterSeries {
  for (const t of tariffs) {
    if (t.currency !== inv.currency) continue;
    const key = normalizeDescription(t.match);
    const amount = (i: Invoice) => { const l = i.lineItems.filter((x) => normalizeDescription(x.description).includes(key)); return l.length ? l.reduce((a, x) => a + toCents(x.total), 0) : null; };
    const observed = amount(inv), past = history.map(amount).filter((v): v is number => v !== null);
    if (observed !== null && past.length >= 3) return { history: past, observed, curve: curveFromTariff(t), basis: `lines matching "${t.match}" through your tariff` };
  }
  return { history: history.map((i) => toCents(i.total)), observed: toCents(inv.total), curve: IDENTITY_CURVE, basis: "bill totals" };
}
