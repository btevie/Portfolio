import { D, str2, sum } from "../audit/money";
import type { Invoice } from "../types";

/** The same bill with every line taxed at `rate` percent (discounts reduce the taxable base proportionally). */
export function atTaxRate(inv: Invoice, rate: string): { tax: string; total: string; change: string } {
  const gross = sum(inv.lineItems.map((l) => D(l.total)));
  const net = gross.minus(D(inv.discounts));
  const tax = net.times(D(rate)).div(100);
  const total = net.plus(D(str2(tax)));
  return { tax: str2(tax), total: str2(total), change: str2(total.minus(D(inv.total))) };
}

/** If the deductible were already met you would owe only your co-insurance share. */
export function deductibleMet(total: string, coinsurancePct: string): { owed: string; saved: string } {
  const owed = D(str2(D(total).times(D(coinsurancePct)).div(100)));
  return { owed: str2(owed), saved: str2(D(total).minus(owed)) };
}

/** Cost over `years` of an annual price escalator, compared with a flat price. */
export function escalator(perBill: string, billsPerYear: number, pct: string, years: number): { flat: string; escalated: string; extra: string } {
  const year = D(perBill).times(billsPerYear);
  let total = D(0);
  for (let k = 0; k < years; k++) total = total.plus(year.times(D(1).plus(D(pct).div(100)).pow(k)));
  const flat = year.times(years);
  return { flat: str2(flat), escalated: str2(total), extra: str2(total.minus(flat)) };
}
