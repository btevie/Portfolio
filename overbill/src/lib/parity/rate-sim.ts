import { ratesOn } from "../ledger/rates";
import { D, Decimal, isValidDecimal, str2 } from "../audit/money";
import { normalizeDescription } from "../audit/normalize";
import { tariffLines } from "./tariff-lines";
import { simulate, type LineTry, type SandboxResult } from "../sim/what-if";
import type { ContractRate, Invoice, Vendor } from "../types";
import { earlierBills, serviceKey } from "./bills";

export type RateSource = "billed" | "previous" | "typical" | "contract" | "tariff";
export const SOURCE_LABEL: Record<RateSource, string> = { billed: "As billed", previous: "Previous bill", typical: "Typical (median)", contract: "Agreed rate", tariff: "Your tariff" };
export type LineRates = Record<string, Partial<Record<RateSource, string>>>;

/** Every comparison price each line has evidence for. Nothing is invented: a missing source stays missing. */
export function lineRates(inv: Invoice, invoices: Invoice[], contractRates: ContractRate[], vendor?: Vendor): LineRates {
  const past = earlierBills(inv, invoices);
  const tariffPriced = tariffLines(inv, vendor?.contract?.tariffs ?? [], inv.date) as Record<string, { unitPrice: string }>;
  return Object.fromEntries(inv.lineItems.map((l) => {
    const key = serviceKey(l.description), text = normalizeDescription(l.description);
    const prices = past.flatMap((b) => { const x = b.lineItems.find((y) => serviceKey(y.description) === key); return x ? [D(x.unitPrice)] : []; });
    const sorted = [...prices].sort((a, b) => a.cmp(b)), mid = sorted.length >> 1;
    const contract = ratesOn(contractRates, inv.date).find((r) => r.vendorId === inv.vendorId && r.currency === inv.currency && text.includes(normalizeDescription(r.match)));
    const tariff = vendor?.contract?.tariffs?.find((t) => t.currency === inv.currency && text.includes(normalizeDescription(t.match)));
    const rates: LineRates[string] = { billed: l.unitPrice };
    if (prices.length) {
      rates.previous = prices[prices.length - 1].toString();
      rates.typical = (sorted.length % 2 ? sorted[mid] : sorted[mid - 1].plus(sorted[mid]).div(2)).toDecimalPlaces(6).toString();
    }
    if (contract) rates.contract = contract.unitPrice;
    if (tariff && tariffPriced[l.id]) rates.tariff = tariffPriced[l.id].unitPrice;
    return [l.id, rates];
  }));
}

export interface Scenario { source: RateSource; /** Usage change in percent, e.g. "-20". Applied to item lines only. */ usagePct: string; custom: Record<string, string> }

export function runScenario(inv: Invoice, rates: LineRates, vendor: Vendor | undefined, s: Scenario): SandboxResult & { difference: string; covered: number } {
  const pct = s.usagePct.trim() || "0";
  const fail = (error: string) => ({ ...simulate(inv, {}), error, difference: "0.00", covered: 0 });
  if (!/^-?\d{1,4}(\.\d{1,2})?$/.test(pct) || D(pct).lt(-100)) return fail("Usage change is a percentage of -100 or more.");
  const factor = D(pct).div(100).plus(1);
  const lines: Record<string, LineTry> = {};
  const trialQty = (l: Invoice["lineItems"][number]) => (l.kind === "item" && !factor.eq(1) ? D(l.quantity).times(factor).toDecimalPlaces(6) : D(l.quantity));
  // Tiered tariffs depend on how much is used, so they are priced again on the combined trial quantity of the lines they name.
  const tariffed = s.source === "tariff" ? tariffLines(inv, vendor?.contract?.tariffs ?? [], inv.date, { qty: trialQty, skip: (l) => !!s.custom[l.id]?.trim() }) : {};
  let covered = 0;
  for (const l of inv.lineItems) {
    const own = s.custom[l.id]?.trim().replace(",", ".");
    if (own && (!isValidDecimal(own) || own.startsWith("-"))) return fail("Use plain amounts of zero or more.");
    let quantity: string | undefined;
    if (l.kind === "item" && !factor.eq(1)) quantity = D(l.quantity).times(factor).toDecimalPlaces(6).toString();
    let unitPrice = own || (s.source === "billed" ? undefined : rates[l.id]?.[s.source]);
    if (unitPrice) covered++;
    const exact = tariffed[l.id];
    if (exact) { unitPrice = exact.unitPrice; lines[l.id] = { quantity, unitPrice, total: exact.total }; continue; }
    if (quantity !== undefined || unitPrice !== undefined) lines[l.id] = { quantity, unitPrice };
  }
  const r = simulate(inv, { lines });
  return { ...r, covered, difference: str2(r.error ? new Decimal(0) : D(inv.total).minus(D(r.invoice.total))) };
}
