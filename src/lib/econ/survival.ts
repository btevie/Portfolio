import { netOf } from "../audit/history";
import { daysBetween, normalizeVendor, parseISO } from "../audit/normalize";
import type { Invoice, ISODate, Vendor } from "../types";

/** Kaplan-Meier on "months a price lasts before it goes up". A spell still running is censored, not counted as an event. */
export interface Spell { months: number; rose: boolean }

export function kaplanMeier(spells: Spell[]): { month: number; survival: number }[] {
  let s = 1;
  return [...new Set(spells.filter((x) => x.rose).map((x) => x.months))].sort((a, b) => a - b).map((month) => {
    const atRisk = spells.filter((x) => x.months >= month).length;
    s *= 1 - spells.filter((x) => x.rose && x.months === month).length / atRisk;
    return { month, survival: s };
  });
}
export const medianMonths = (spells: Spell[]) => kaplanMeier(spells).find((p) => p.survival <= 0.5 + 1e-9)?.month ?? null;

const RISE = 1.01, MONTH_DAYS = 30.44, DAY_MS = 86_400_000;
const addDays = (d: ISODate, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);

function spellsOf(bills: Invoice[]): { spells: Spell[]; currentStart: ISODate } {
  const spells: Spell[] = [];
  let start = bills[0], price = netOf(bills[0]);
  const months = (a: Invoice, b: Invoice) => Math.max(1, Math.round(daysBetween(parseISO(a.date)!, parseISO(b.date)!) / MONTH_DAYS));
  for (const b of bills.slice(1)) {
    const now = netOf(b);
    if (price.gt(0) && now.gt(price.times(RISE))) { spells.push({ months: months(start, b), rose: true }); start = b; price = now; }
    else if (now.lt(price)) price = now;
  }
  const last = bills[bills.length - 1];
  if (last !== start) spells.push({ months: months(start, last), rose: false });
  return { spells, currentStart: start.date };
}

export interface RiseForecast { vendorId: string; vendorName: string; months: number; basis: "this vendor" | "all your vendors"; events: number; expectedOn: ISODate; alertOn: ISODate; due: boolean }

export function riseForecasts(invoices: Invoice[], vendors: Vendor[], today: ISODate): RiseForecast[] {
  const histories = vendors.filter((v) => v.billing !== "variable").flatMap((v) => {
    const key = normalizeVendor(v.name);
    const all = invoices.filter((i) => !i.isCredit && !i.voided && parseISO(i.date) !== null && normalizeVendor(i.vendorName) === key).sort((a, b) => a.date.localeCompare(b.date));
    const bills = all.filter((i) => i.currency === all[all.length - 1]?.currency);
    return bills.length >= 3 ? [{ v, last: bills[bills.length - 1].date, ...spellsOf(bills) }] : [];
  });
  const pooled = histories.flatMap((h) => h.spells);
  return histories.flatMap((h): RiseForecast[] => {
    const own = h.spells.filter((s) => s.rose).length >= 2;
    const spells = own ? h.spells : pooled, events = spells.filter((s) => s.rose).length, months = medianMonths(spells);
    // Three rises are the least that says anything; a vendor not billed for 100 days is treated as ended.
    if (months === null || events < (own ? 2 : 3) || daysBetween(parseISO(h.last)!, parseISO(today)!) > 100) return [];
    const expectedOn = addDays(h.currentStart, Math.round(months * MONTH_DAYS)), alertOn = addDays(expectedOn, -14);
    if (expectedOn < today) return [];
    return [{ vendorId: h.v.id, vendorName: h.v.name, months, basis: own ? "this vendor" : "all your vendors", events, expectedOn, alertOn, due: alertOn <= today }];
  }).sort((a, b) => a.alertOn.localeCompare(b.alertOn));
}
