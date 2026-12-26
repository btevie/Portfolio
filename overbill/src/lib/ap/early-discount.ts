import { balanceDue } from "../bill-ops";
import { parseISO } from "../audit/normalize";
import type { Invoice, ISODate } from "../types";
import { addDays, planTiming, type TimingOptions } from "./discount-timing";

/**
 * Early-payment discount tracker ("2/10 net 30"). Every amount here is a whole number of minor units (cents) and every rate a whole
 * number of basis points, so a saving is exact, never a float. Rounding is half up, once, on the final figure.
 */

/** "12.34" -> 1234, without ever going through a float. Null for anything that is not a plain non-negative amount. */
export function toMinor(amount: string): number | null {
  const m = /^(\d{1,12})(?:\.(\d{1,6}))?$/.exec(amount.trim());
  if (!m) return null;
  const frac = (m[2] ?? "").padEnd(3, "0");
  const cents = BigInt(m[1]) * BigInt(100) + BigInt(frac.slice(0, 2)) + BigInt(frac[2] >= "5" ? 1 : 0);
  return cents <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(cents) : null;
}
export const fromMinor = (minor: number): string => `${minor < 0 ? "-" : ""}${Math.floor(Math.abs(minor) / 100)}.${String(Math.abs(minor) % 100).padStart(2, "0")}`;

/** "2" -> 200, "1.5" -> 150, "0.25" -> 25. Null when it is not a percentage with at most two decimals. */
export function basisPoints(pct: string): number | null {
  const m = /^(\d{1,3})(?:\.(\d{1,2}))?$/.exec(pct.trim());
  return m ? Number(m[1]) * 100 + Number((m[2] ?? "").padEnd(2, "0")) : null;
}

/** `minor` × `bp` / 10 000, rounded half up, in integers. */
export function shareOf(minor: number, bp: number): number {
  return Number((BigInt(minor) * BigInt(bp) + BigInt(5000)) / BigInt(10000));
}

const DAY_MS = 86_400_000;
const daysBetween = (a: ISODate, b: ISODate) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY_MS);

export interface DiscountOpportunity {
  invoiceId: string; vendorName: string; number: string; currency: string;
  /** The percentage as printed ("2"), and in basis points (200). */
  pct: string; basisPoints: number;
  /** What the discount is taken on: the balance left to pay, less any disputed part. */
  baseMinor: number;
  /** The exact saving, and what to pay to claim it. */
  savingsMinor: number; payMinor: number;
  /** The last day the discount applies, inclusive: the invoice date plus the discount days. */
  cutoff: ISODate;
  /** Days from today to the cutoff (0 = today, negative = ended). */
  daysLeft: number;
  /** The date the full amount falls due, when the bill says. */
  netDue: ISODate | null;
  status: "open" | "expired";
  /** Part of the bill held or disputed: the discount is quoted on the undisputed rest only. */
  disputedMinor: number;
  source: string;
}

export interface OpportunityOptions extends TimingOptions {
  /** Keep only discounts ending within this many days (and not yet ended). Without it every open one is kept. */
  withinDays?: number;
  /** Also return discounts that ended in the last this-many days (to show what was just missed). Default 0. */
  missedDays?: number;
}

/** The early-payment discount on one unpaid bill, or null: paid, a credit, no stated terms, or a "discount" that leaves no early window. */
export function discountOpportunity(inv: Invoice, today: ISODate, opts: OpportunityOptions = {}): DiscountOpportunity | null {
  const plan = planTiming(inv, today, opts);
  const t = plan?.terms.discount;
  if (!plan || !t || !plan.discountEnds) return null;
  const bp = basisPoints(t.pct);
  if (bp === null || bp <= 0 || bp > 2500) return null;
  const balance = toMinor(balanceDue(inv)), disputed = toMinor(plan.disputed);
  if (balance === null || disputed === null || balance - disputed <= 0) return null;
  const due = parseISO(inv.dueDate) !== null ? inv.dueDate : null;
  const netDays = t.netDays ?? (due ? daysBetween(inv.date, due) : null);
  if (netDays !== null && netDays <= t.days) return null; // pays no earlier than the full amount is due: not an early-payment discount
  const base = balance - disputed, savings = shareOf(base, bp), cutoff = plan.discountEnds, daysLeft = daysBetween(today, cutoff);
  return {
    invoiceId: inv.id, vendorName: inv.vendorName, number: inv.number, currency: inv.currency, pct: t.pct, basisPoints: bp,
    baseMinor: base, savingsMinor: savings, payMinor: base - savings, cutoff, daysLeft,
    netDue: netDays !== null ? addDays(inv.date, netDays) : due, status: daysLeft >= 0 ? "open" : "expired", disputedMinor: disputed, source: t.source,
  };
}

/** Discounts still open (or just missed), soonest cutoff first, then largest saving. Credits, paid bills and bills without stated terms are left out. */
export function discountOpportunities(invoices: readonly Invoice[], today: ISODate, opts: OpportunityOptions = {}): DiscountOpportunity[] {
  const out: DiscountOpportunity[] = [];
  for (const inv of invoices) {
    const o = discountOpportunity(inv, today, opts);
    if (!o || o.savingsMinor <= 0) continue;
    if (o.status === "expired" ? -o.daysLeft > (opts.missedDays ?? 0) : opts.withinDays !== undefined && o.daysLeft > opts.withinDays) continue;
    out.push(o);
  }
  return out.sort((a, b) => a.cutoff.localeCompare(b.cutoff) || b.savingsMinor - a.savingsMinor || a.invoiceId.localeCompare(b.invoiceId));
}

/** Saving at stake per currency, in minor units. Currencies are never added together. */
export function savingsByCurrency(rows: readonly DiscountOpportunity[]): Record<string, number> {
  const m: Record<string, number> = {};
  for (const r of rows) if (r.status === "open") m[r.currency] = (m[r.currency] ?? 0) + r.savingsMinor;
  return m;
}

export function daysLeftText(daysLeft: number): string {
  return daysLeft < 0 ? `ended ${-daysLeft} day${daysLeft === -1 ? "" : "s"} ago` : daysLeft === 0 ? "ends today" : daysLeft === 1 ? "ends tomorrow" : `${daysLeft} days left`;
}
