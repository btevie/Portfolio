/** How much of what you pay sits outside the headline price, and what a subscription has cost since you last used it. */
import { D } from "../../audit/money";
import type { Invoice } from "../../types";

const SURCHARGE = /\b(admin(istration)?|processing|network|service|handling|booking|convenience|platform|regulatory|environmental|surcharge|transaction|payment)\b.{0,20}\b(fee|charge|cost)s?\b|\bsurcharge\b/i;

export interface Drip { baseCents: number; feeCents: number; ratio: number; lines: string[] }

/** Fee lines, plus item lines worded like a surcharge, as a share of the pre-tax amount. */
export function dripRatio(invoices: Invoice[]): Drip | null {
  let base = D(0), fee = D(0);
  const lines = new Set<string>();
  for (const i of invoices) for (const l of i.lineItems) {
    const v = D(l.total);
    if (v.lte(0)) continue;
    if (l.kind === "fee" || SURCHARGE.test(l.description)) { fee = fee.plus(v); lines.add(l.description); } else base = base.plus(v);
  }
  const all = base.plus(fee);
  if (all.lte(0)) return null;
  const cents = (v: ReturnType<typeof D>) => v.times(100).toDecimalPlaces(0).toNumber();
  return { baseCents: cents(base), feeCents: cents(fee), ratio: fee.div(all).toNumber(), lines: [...lines].slice(0, 6) };
}

export interface Inertia { paidCents: number; months: number; idleCents: number | null; idleDays: number | null }

/** Only bills marked paid count as money paid. Idle figures need a last-used date, which only you can give. */
export function inertia(invoices: Invoice[], lastUsedOn: string | undefined, today: string): Inertia | null {
  const paid = invoices.filter((i) => i.paymentStatus === "paid").sort((a, b) => a.date.localeCompare(b.date));
  if (!paid.length) return null;
  const sum = (rows: Invoice[]) => rows.reduce((a, i) => a.plus(D(i.total)), D(0)).times(100).toDecimalPlaces(0).toNumber();
  const [y1, m1] = paid[0].date.split("-").map(Number), [y2, m2] = today.split("-").map(Number);
  const idleDays = lastUsedOn ? Math.max(0, Math.round((Date.parse(today) - Date.parse(lastUsedOn)) / 86_400_000)) : null;
  return { paidCents: sum(paid), months: Math.max(1, (y2 - y1) * 12 + m2 - m1 + 1), idleDays, idleCents: lastUsedOn ? sum(paid.filter((i) => i.date > lastUsedOn)) : null };
}
