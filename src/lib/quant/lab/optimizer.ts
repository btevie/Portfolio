/**
 * Choosing one contract from a list is a binary programme with a single "exactly one plan" constraint, so pricing every plan
 * over the real usage and taking the cheapest is the exact optimum. Tiers are priced per billing period.
 */
import { D, Decimal } from "../../audit/money";
import { normalizeDescription, parseISO, daysBetween } from "../../audit/normalize";
import type { Invoice, RatePlan } from "../../types";
import { expectedCharge, parseTiers } from "../tariff";

export interface Usage { periods: { date: string; quantity: string }[]; perYear: number; spanDays: number; billedCents: number }

const STANDING = /standing charge|vastrecht|vaste (leverings)?kosten/i;

/** Quantities from the lines matching `match`, with what those lines were billed (before tax). */
export function usageOf(invoices: Invoice[], match: string): Usage | null {
  const key = normalizeDescription(match);
  if (!key) return null;
  let billed = D(0);
  const periods = [...invoices].sort((a, b) => a.date.localeCompare(b.date)).flatMap((i) => {
    const lines = i.lineItems.filter((l) => l.kind === "item" && normalizeDescription(l.description).includes(key));
    if (!lines.length) return [];
    // Every plan below is priced with its standing charge, so what is paid now counts its standing charge too.
    const standing = i.lineItems.filter((l) => !lines.includes(l) && STANDING.test(l.description));
    billed = billed.plus([...lines, ...standing].reduce((a, l) => a.plus(D(l.total)), D(0)));
    return [{ date: i.date, quantity: lines.reduce((a, l) => a.plus(D(l.quantity)), D(0)).toString() }];
  });
  if (periods.length < 3) return null;
  const spanDays = daysBetween(parseISO(periods[0].date)!, parseISO(periods[periods.length - 1].date)!);
  if (spanDays < 56) return null;
  const perYear = ((periods.length - 1) / spanDays) * 365.25;
  return { periods, perYear, spanDays, billedCents: billed.div(periods.length).times(perYear).times(100).toDecimalPlaces(0).toNumber() };
}

export interface PlanCost { name: string; yearCents: number; firstYearCents: number; savingCents: number }

export function rankPlans(usage: Usage, plans: RatePlan[], currency: string): PlanCost[] {
  return plans.flatMap((p) => {
    const tiers = parseTiers(p.tiers);
    if (!tiers) return [];
    const perPeriod = usage.periods.reduce((a, u) => a.plus(expectedCharge({ match: "", currency, included: p.included || "0", tiers }, u.quantity, u.date)), D(0)).div(usage.periods.length);
    const year = perPeriod.times(usage.perYear).plus(D(p.standingPerMonth || "0").times(12));
    const cents = (v: Decimal) => v.times(100).toDecimalPlaces(0).toNumber();
    return [{ name: p.name, yearCents: cents(year), firstYearCents: cents(year.minus(D(p.cashback || "0"))), savingCents: usage.billedCents - cents(year) }];
  }).sort((a, b) => a.yearCents - b.yearCents);
}
