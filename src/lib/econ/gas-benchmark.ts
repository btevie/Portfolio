import { D } from "../audit/money";
import { normalizeVendor } from "../audit/normalize";
import { GAS_PRICE_DATA } from "../rules-data";
import type { Invoice } from "../types";

/** The vendor's yearly average gas price per unit against the EU wholesale and household averages for the same two years. */
const GAS = /\b(gas|aardgas|natural gas)\b/i, NOT_USE = /vast|standing|netbeheer|network|transport|tax|belasting|heffing/i;
export interface GasCompare { from: number; to: number; vendorPct: number; wholesalePct: number; householdPct: number; sourceUrl: string }

export function gasCompare(invoices: Invoice[], vendorName: string): GasCompare | null {
  const key = normalizeVendor(vendorName);
  const years = new Map<number, { q: number; v: number }>();
  for (const i of invoices) {
    if (i.isCredit || i.voided || i.currency !== "EUR" || normalizeVendor(i.vendorName) !== key) continue;
    for (const l of i.lineItems) {
      if (l.kind !== "item" || !GAS.test(l.description) || NOT_USE.test(l.description) || !D(l.quantity).gt(0) || !D(l.total).gt(0)) continue;
      const y = Number(i.date.slice(0, 4)), t = years.get(y) ?? { q: 0, v: 0 };
      years.set(y, { q: t.q + Number(l.quantity), v: t.v + Number(l.total) });
    }
  }
  const to = Math.max(...[...years.keys()].filter((y) => years.has(y - 1) && GAS_PRICE_DATA.some((e) => e.year === y) && GAS_PRICE_DATA.some((e) => e.year === y - 1)));
  if (!Number.isFinite(to)) return null;
  const unit = (y: number) => years.get(y)!.v / years.get(y)!.q, at = (y: number) => GAS_PRICE_DATA.find((e) => e.year === y)!;
  const pct = (a: number, b: number) => Math.round((b / a - 1) * 1000) / 10;
  return { from: to - 1, to, vendorPct: pct(unit(to - 1), unit(to)), wholesalePct: pct(at(to - 1).wholesaleEur, at(to).wholesaleEur), householdPct: pct(at(to - 1).householdEur, at(to).householdEur), sourceUrl: at(to).sourceUrl };
}
