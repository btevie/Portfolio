import { parseISO } from "../audit/normalize";
import type { Invoice, ISODate } from "../types";

const DISCOUNT = /(\d{1,2}(?:[.,]\d{1,2})?)\s*%\s*(?:betalingskorting|korting|skonto|early[- ]payment\s+discount|discount)\D{0,30}?(\d{1,2})\s*(?:dag|dagen|day|days|tage|tagen)/i;
const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

export interface Timing { invoiceId: string; payOn: ISODate; reason: string }

/** When to pay bills already cleared. Never schedules past the due date: grace periods are not assumed. */
export function payTiming(invoices: Invoice[], asOf: ISODate): Timing[] {
  return invoices.map((i) => {
    for (const l of i.lineItems) {
      const m = DISCOUNT.exec(l.description);
      if (!m) continue;
      const last = addDays(i.date, Number(m[2])), by = parseISO(i.dueDate) !== null && i.dueDate < last ? i.dueDate : last;
      if (by >= asOf) return { invoiceId: i.id, payOn: by, reason: by === last ? `last day for the ${m[1]}% early-payment discount` : `due date, within the ${m[1]}% discount period` };
    }
    if (parseISO(i.dueDate) === null) return { invoiceId: i.id, payOn: asOf, reason: "no due date: check the bill" };
    return i.dueDate <= asOf ? { invoiceId: i.id, payOn: asOf, reason: "due or overdue" } : { invoiceId: i.id, payOn: i.dueDate, reason: "due date" };
  }).sort((a, b) => a.payOn.localeCompare(b.payOn));
}
