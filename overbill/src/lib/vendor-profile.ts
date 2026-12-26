/** How one vendor bills, worked out from the bills on record. Every item names the bills it came from. Exact decimals, no guessing. */
import { D, formatMoney } from "./audit/money";
import { daysBetween, normalizeDescription, parseISO } from "./audit/normalize";
import { median } from "./audit/tactics/util";
import type { Invoice, ISODate, Vendor } from "./types";

export interface DriftItem { id: string; kind: "cadence" | "terms" | "price" | "fee" | "duplicate" | "after_cancel"; text: string; invoiceIds: string[] }
export interface BillingProfile { currency: string; bills: number; cadenceDays: number | null; termsDays: number | null; items: DriftItem[] }

const gap = (a: ISODate, b: ISODate) => daysBetween(parseISO(a)!, parseISO(b)!);

export function billingProfiles(vendor: Vendor, invoices: Invoice[]): BillingProfile[] {
  const own = invoices.filter((i) => i.vendorId === vendor.id && !i.isCredit && i.extraction !== "mock" && parseISO(i.date) !== null);
  return [...new Set(own.map((i) => i.currency))].map((currency) => {
    const bills = own.filter((i) => i.currency === currency).sort((a, b) => a.date.localeCompare(b.date) || a.createdAt - b.createdAt);
    const items: DriftItem[] = [];
    const m = (v: string) => formatMoney(v, currency);

    const gaps = bills.slice(1).map((b, i) => gap(bills[i].date, b.date)).filter((d) => d > 0);
    const cadenceDays = gaps.length >= 2 ? Math.round(median(gaps)) : null;
    const terms = bills.filter((b) => parseISO(b.dueDate) !== null).map((b) => ({ b, days: gap(b.date, b.dueDate) })).filter((t) => t.days >= 0);
    const termsDays = terms.length ? Math.round(median(terms.map((t) => t.days))) : null;
    terms.slice(1).forEach((t, i) => {
      if (t.days !== terms[i].days) items.push({ id: `terms:${t.b.id}`, kind: "terms", text: `Payment terms went from ${terms[i].days} to ${t.days} days on ${t.b.date}.`, invoiceIds: [terms[i].b.id, t.b.id] });
    });

    bills.slice(1).forEach((b, i) => {
      const prev = bills[i], days = gap(prev.date, b.date);
      if (D(b.total).eq(prev.total) && D(b.total).gt(0) && days <= (cadenceDays ? cadenceDays / 2 : 7))
        items.push({ id: `dup:${b.id}`, kind: "duplicate", text: `${m(b.total)} billed twice within ${days} day${days === 1 ? "" : "s"} (${prev.number}, ${b.number}).`, invoiceIds: [prev.id, b.id] });
      else if (cadenceDays && cadenceDays >= 20 && days < cadenceDays / 2)
        items.push({ id: `early:${b.id}`, kind: "cadence", text: `${b.number} came ${days} days after ${prev.number}; this vendor usually bills every ${cadenceDays} days.`, invoiceIds: [prev.id, b.id] });
    });

    const cancelled = vendor.contract?.cancelledOn;
    for (const b of cancelled ? bills.filter((x) => x.date > cancelled) : [])
      items.push({ id: `cancel:${b.id}`, kind: "after_cancel", text: `${b.number} (${m(b.total)}) is dated after you cancelled on ${cancelled}.`, invoiceIds: [b.id] });

    const series = new Map<string, { b: Invoice; price: string; name: string; fee: boolean }[]>();
    for (const b of bills) {
      const seen = new Set<string>();
      for (const l of b.lineItems) {
        const key = `${l.kind}|${normalizeDescription(l.description)}`;
        if (seen.has(key) || D(l.unitPrice).lte(0)) continue;
        seen.add(key);
        series.set(key, [...(series.get(key) ?? []), { b, price: l.unitPrice, name: l.description, fee: l.kind === "fee" }]);
      }
    }
    for (const [key, points] of series) {
      const first = points[0], last = points[points.length - 1];
      if (points.length < 2 || D(last.price).lte(first.price)) continue;
      const rises = points.slice(1).filter((p, i) => D(p.price).gt(points[i].price));
      const pct = D(last.price).minus(first.price).div(first.price).times(100).toDecimalPlaces(1).toString();
      items.push({ id: `price:${key}`, kind: first.fee ? "fee" : "price", text: `“${last.name}” went from ${m(first.price)} to ${m(last.price)} (+${pct}%) in ${rises.length} step${rises.length === 1 ? "" : "s"} since ${first.b.date}.`, invoiceIds: [...new Set([first.b.id, ...rises.map((p) => p.b.id), last.b.id])] });
    }
    return { currency, bills: bills.length, cadenceDays, termsDays, items };
  });
}
