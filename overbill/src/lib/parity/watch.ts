import { D, Decimal, round2, str2 } from "../audit/money";
import { daysBetween, normalizeDescription, parseISO } from "../audit/normalize";
import { isCurrency } from "../currencies";
import { recurringSignals } from "../recurring-watch";
import { simulate, type LineTry } from "../sim/what-if";
import type { AppState, Invoice, ISODate, Tariff, Vendor } from "../types";
import { tariffLines } from "./tariff-lines";
import { billCategory, realBills, serviceKey, type BillCategory } from "./bills";

export interface PriceCreep {
  vendorId: string; vendorName: string; currency: string; category: BillCategory; invoiceId: string;
  service: string; description: string; from: string; fromDate: ISODate; to: string; toDate: ISODate; pct: string;
  /** Extra per bill at the latest quantity, before tax. */
  extraPerBill: string; steps: number;
}
export interface PlanOverlap { vendorName: string; currency: string; headline: string; detail: string; vendorId: string; invoiceId?: string }
export interface PromoCliff {
  vendorId: string; vendorName: string; currency: string; category: BillCategory; match: string; ends: ISODate; daysLeft: number; invoiceId?: string;
  promoPrice: string; standardPrice: string;
  nextBillDate?: ISODate; currentTotal?: string; projectedTotal?: string; shock?: string;
}
export interface PromoHint { vendorId: string; vendorName: string; invoiceId: string; description: string }
export interface BillWatch { creep: PriceCreep[]; overlaps: PlanOverlap[]; cliffs: PromoCliff[]; hints: PromoHint[] }

const DAY = 86_400_000;
const PROMO_WORDS = /\b(promo(tion(al)?)?|introductory|intro (price|rate|offer)|actie(prijs|korting)?|welkomstkorting|first[- ]year|temporary discount)\b/i;
const PLAN_WORDS = /\b(plan|subscription|abonnement|bundle|pakket|membership)\b/i;
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** The next bill date from the vendor's own rhythm; 30 days when there is only one bill. */
export function nextBillDate(bills: Invoice[]): ISODate | undefined {
  const last = bills[bills.length - 1];
  if (!last) return undefined;
  const gaps = bills.slice(1).map((b, n) => daysBetween(parseISO(bills[n].date)!, parseISO(b.date)!)).filter((g) => g >= 20 && g <= 400).sort((a, b) => a - b);
  return iso(parseISO(last.date)! + (gaps.length ? gaps[gaps.length >> 1] : 30) * DAY);
}

const matches = (description: string, t: Tariff) => normalizeDescription(description).includes(normalizeDescription(t.match));

/** The latest bill repriced for `date`: every line under an expired promo moves to the standard tariff. An estimate at unchanged usage. */
export function projectBill(inv: Invoice, tariffs: Tariff[], date: ISODate): { total: string; shock: string } | null {
  const lines: Record<string, LineTry> = tariffLines(inv, tariffs, date, { pick: (x) => !!x.promoPrice && !!x.promoEnds && x.promoEnds >= inv.date && x.promoEnds < date });
  const r = simulate(inv, { lines });
  return r.error ? null : { total: str2(D(r.invoice.total)), shock: str2(D(r.invoice.total).minus(D(inv.total))) };
}

export function billWatch(state: Pick<AppState, "invoices" | "vendors">, asOf: ISODate, horizonDays = 120): BillWatch {
  const now = parseISO(asOf) ?? 0;
  const vendorOf = new Map<string, Vendor>(state.vendors.map((v) => [v.id, v]));
  const bills = realBills(state.invoices);
  const groups = new Map<string, Invoice[]>();
  for (const b of bills) {
    const k = `${b.vendorId}|${b.currency}`;
    groups.set(k, [...(groups.get(k) ?? []), b]);
  }
  const creep: PriceCreep[] = [], overlaps: PlanOverlap[] = [], hints: PromoHint[] = [], cliffs: PromoCliff[] = [];

  for (const list of groups.values()) {
    const last = list[list.length - 1];
    if (last.medical) continue;
    const category = billCategory(last, vendorOf.get(last.vendorId));
    const who = { vendorId: last.vendorId, vendorName: last.vendorName, currency: last.currency };
    // First matching line per bill, indexed once so long histories stay quick.
    const byService = new Map<string, { price: Decimal; date: ISODate }[]>();
    for (const b of list) {
      const onBill = new Set<string>();
      for (const x of b.lineItems) {
        const k = serviceKey(x.description);
        if (onBill.has(k)) continue;
        onBill.add(k);
        const h = byService.get(k);
        if (h) h.push({ price: D(x.unitPrice), date: b.date }); else byService.set(k, [{ price: D(x.unitPrice), date: b.date }]);
      }
    }
    const seen = new Set<string>();
    for (const l of last.lineItems) {
      const service = serviceKey(l.description);
      if (!service || seen.has(service)) continue;
      seen.add(service);
      const history = byService.get(service)!;
      const first = history[0], latest = history[history.length - 1];
      if (history.length < 2 || !first.price.gt(0)) continue;
      const pct = latest.price.minus(first.price).div(first.price).times(100);
      if (pct.lt(1)) continue;
      creep.push({
        ...who, category, invoiceId: last.id, service, description: l.description, from: first.price.toString(), fromDate: first.date, to: latest.price.toString(), toDate: latest.date,
        pct: pct.toFixed(1), extraPerBill: str2(round2(latest.price.minus(first.price).times(D(l.quantity)))),
        steps: history.slice(1).filter((h, n) => h.price.gt(history[n].price)).length,
      });
    }
    const plans = last.lineItems.filter((l) => l.kind === "item" && PLAN_WORDS.test(l.description) && D(l.total).gt(0));
    if (plans.length >= 2) overlaps.push({ ...who, invoiceId: last.id, headline: `${plans.length} plans on one bill`, detail: `${plans.map((l) => `“${l.description}”`).join(" and ")} are billed together. Check that you need each one.` });
    const promo = last.lineItems.find((l) => PROMO_WORDS.test(l.description));
    const tariffs = vendorOf.get(last.vendorId)?.contract?.tariffs ?? [];
    if (promo && !tariffs.some((t) => t.promoEnds && t.currency === last.currency && matches(promo.description, t))) hints.push({ vendorId: last.vendorId, vendorName: last.vendorName, invoiceId: last.id, description: promo.description });
  }

  for (const v of state.vendors) {
    for (const t of v.contract?.tariffs ?? []) {
      const end = t.promoEnds ? parseISO(t.promoEnds) : null;
      if (end === null || !t.promoEnds || !t.promoPrice) continue;
      const list = groups.get(`${v.id}|${t.currency}`) ?? [];
      const last = list[list.length - 1];
      const daysLeft = Math.round((end - now) / DAY);
      // Past promos stay listed only while the newest bill still predates the end: the shock has not arrived yet.
      if (daysLeft > horizonDays || (daysLeft < 0 && !(last && last.date <= t.promoEnds))) continue;
      const cliff: PromoCliff = {
        vendorId: v.id, vendorName: v.name, currency: t.currency, category: last ? billCategory(last, v) : "general", match: t.match, ends: t.promoEnds, daysLeft,
        promoPrice: t.promoPrice, standardPrice: t.tiers[0].price,
      };
      if (last && last.lineItems.some((l) => matches(l.description, t))) {
        // The first bill on the vendor's rhythm that falls after the promo ends.
        let date = nextBillDate(list)!;
        const step = Math.max(1, daysBetween(parseISO(last.date)!, parseISO(date)!));
        while (date <= t.promoEnds) date = iso(parseISO(date)! + step * DAY);
        const p = projectBill(last, v.contract!.tariffs!, date);
        if (p) Object.assign(cliff, { invoiceId: last.id, nextBillDate: date, currentTotal: str2(D(last.total)), projectedTotal: p.total, shock: p.shock });
      }
      cliffs.push(cliff);
    }
  }

  for (const s of recurringSignals(state.invoices, asOf)) if (s.kind === "overlap") overlaps.push({ vendorId: s.vendorId, vendorName: s.vendorName, currency: s.currency, headline: s.headline, detail: s.detail });
  creep.sort((a, b) => Number(b.pct) - Number(a.pct));
  cliffs.sort((a, b) => a.daysLeft - b.daysLeft);
  return { creep, overlaps, cliffs, hints };
}

/** A promo the person entered, stored as an ordinary vendor tariff so the audit engine uses it too. */
export function promoTariff(input: { match: string; currency: string; promoPrice: string; standardPrice: string; ends: string }): Tariff | string {
  const amt = (v: string) => /^\d{1,9}(\.\d{1,6})?$/.test(v);
  const match = input.match.trim().slice(0, 120);
  const promoPrice = input.promoPrice.trim().replace(",", "."), standard = input.standardPrice.trim().replace(",", ".");
  if (!match) return "Enter a word that appears on the bill line.";
  const currency = input.currency.trim().toUpperCase();
  // An unknown code would make the loader reject the whole vendor on the next visit.
  if (!isCurrency(currency)) return "Enter a currency code such as EUR.";
  if (!amt(promoPrice) || !amt(standard)) return "Enter both prices as plain amounts, such as 39.50.";
  if (parseISO(input.ends) === null) return "Enter the date the promo ends.";
  return { match, currency, tiers: [{ price: standard }], promoPrice, promoEnds: input.ends };
}
