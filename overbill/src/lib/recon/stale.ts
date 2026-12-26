import { D } from "../audit/money";
import { daysBetween, parseISO } from "../audit/normalize";
import { servicePeriod } from "../longitudinal";
import { realBills } from "../parity/bills";
import type { Invoice, InvoiceLineItem, ISODate } from "../types";
import { cents, fromCents, make, money, type ReconFinding } from "./common";

/** A purchase order as the person recorded it. Any of the end signals closes it: `validTo`, `closedOn`, or a `fiscalYear` before the bill's. */
export interface PurchaseOrder { number: string; vendorId?: string; validFrom?: ISODate; validTo?: ISODate; closedOn?: ISODate; fiscalYear?: number }
export interface StaleOptions {
  /** Days after the end of service beyond which a bill is "late". */
  staleDays?: number;
  pos?: PurchaseOrder[];
  /** Explicit PO per invoice id, when the bill itself does not print it. */
  poByInvoice?: Record<string, string>;
  /** Lump-sum lines below this many cents are not worth chasing. */
  minLumpCents?: number;
}
export const STALE_DAYS = 90, MIN_LUMP_CENTS = 10_000;

const ISO_IN = /\b(\d{4}-\d{2}-\d{2})\b/g;
const PO_REF = /\b(?:p\.?o\.?|purchase order)\s*(?:no\.?|number|#)?\s*[:#-]?\s*([A-Z0-9][A-Z0-9-]{2,})/i;
const MONTH = /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(\d{4})\b/i;
const MONTH_IDX = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const LUMP = /\b(consult\w*|professional services?|services? rendered|retainer|advis\w*|management fees?|labou?r|support|various|miscellaneous|misc|hours?|hourly|time and materials|t&m)\b/i;
const HOURS = /\b\d+(?:[.,]\d+)?\s*(?:h|hrs?|hours?)\b/i;
const RATE_WORD = /@|\bper\s*(?:h|hr|hour|day|week|month)\b|\/\s*(?:h|hr|hour|day)\b|\brate\b/i;
const iso = (d: Date) => d.toISOString().slice(0, 10);

/** The last day of service a line states: the end of a written range, the end of a named month, or the latest ISO date in its text. Null when it states none. */
export function serviceEnd(description: string): ISODate | null {
  const p = servicePeriod(description);
  if (p) return p.to;
  const dates = [...description.matchAll(ISO_IN)].map((m) => m[1]).filter((d) => parseISO(d) !== null).sort();
  if (dates.length) return dates[dates.length - 1];
  const m = MONTH.exec(description);
  if (m) { const mi = MONTH_IDX.indexOf(m[1].toLowerCase().slice(0, 3)); return iso(new Date(Date.UTC(Number(m[2]), mi + 1, 0))); }
  return null;
}

/** Bills sent long after the service ended, bills tied to a closed or prior-year PO, and lump-sum labour or retainer lines with no rate or dates. */
export function staleAndVagueChecks(inv: Invoice, o: StaleOptions = {}): ReconFinding[] {
  if (inv.isCredit || inv.voided || inv.extraction === "mock") return [];
  const out: ReconFinding[] = [], limit = o.staleDays ?? STALE_DAYS, billDay = parseISO(inv.date);
  if (billDay === null) return out;

  // Stale service
  const late = inv.lineItems.flatMap((l) => {
    if (l.kind !== "item" || !D(l.total).gt(0)) return [];
    const end = serviceEnd(l.description);
    const lag = end ? daysBetween(parseISO(end)!, billDay) : 0;
    return end && lag > limit ? [{ l, end, lag }] : [];
  });
  if (late.length) {
    const worst = late.reduce((a, b) => (b.lag > a.lag ? b : a)), at = late.reduce((a, x) => a + cents(x.l.total), 0);
    out.push(make(inv, { key: `${inv.id}:stale`, kind: "stale_service", severity: worst.lag > limit * 2 ? "high" : "medium",
      title: `Billed ${worst.lag} days after the service ended`, detail: `${late.length} line${late.length === 1 ? "" : "s"} (${money(fromCents(at), inv.currency)}) cover service that ended up to ${worst.lag} days before this bill dated ${inv.date}. Late bills are easier to get wrong and are sometimes barred by the contract's or the payer's billing window.`,
      expected: `Billed within ${limit} days`, actual: `${worst.lag} days`, amount: "0.00", evidence: late.map((x) => `"${x.l.description}": service ended ${x.end}, ${x.lag} days before ${inv.date}`),
      uncertainty: "Some contracts bill in arrears on purpose (annual true-ups, insurance claims in process). Check the billing window in the contract." }));
  }

  // Expired or prior-year PO
  const ref = (o.poByInvoice?.[inv.id] ?? inv.lineItems.map((l) => PO_REF.exec(l.description)?.[1]).find(Boolean) ?? PO_REF.exec(inv.number)?.[1] ?? "").toUpperCase();
  const po = ref ? (o.pos ?? []).find((p) => p.number.toUpperCase() === ref && (!p.vendorId || p.vendorId === inv.vendorId)) : undefined;
  if (po) {
    const why: string[] = [], year = Number(inv.date.slice(0, 4));
    if (po.validTo && inv.date > po.validTo) why.push(`PO valid to ${po.validTo}; bill dated ${inv.date}`);
    if (po.validFrom && inv.date < po.validFrom) why.push(`PO valid from ${po.validFrom}; bill dated ${inv.date}`);
    if (po.closedOn && inv.date >= po.closedOn) why.push(`PO closed on ${po.closedOn}`);
    if (po.fiscalYear !== undefined && year > po.fiscalYear) why.push(`PO belongs to ${po.fiscalYear}; bill is in ${year}`);
    if (why.length) out.push(make(inv, { key: `${inv.id}:po`, kind: "expired_po", severity: "high",
      title: `Bill uses a PO that is closed or from a prior year: ${po.number}`, detail: `${why.join(". ")}. Charges against a closed PO have no approved budget behind them.`,
      expected: "An open PO for this period", actual: `PO ${po.number}`, amount: "0.00", evidence: why, uncertainty: "The PO may have been extended in a system you did not enter here." }));
  }

  // Vague lump sums
  const min = o.minLumpCents ?? MIN_LUMP_CENTS;
  const vague = inv.lineItems.flatMap((l: InvoiceLineItem) => {
    if (l.kind !== "item" || cents(l.total) < min || !LUMP.test(l.description)) return [];
    const qty = D(l.quantity), noRate = !RATE_WORD.test(l.description) && (qty.lte(1) && (D(l.unitPrice).isZero() || cents(l.unitPrice) === cents(l.total)));
    const dated = serviceEnd(l.description) !== null || /\b\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}\b/.test(l.description);
    const noHours = !HOURS.test(l.description) && qty.eq(1);
    const reasons = [...(noRate ? ["no hourly or unit rate"] : []), ...(!dated ? ["no dates or period"] : []), ...(noHours && noRate ? ["no hours or quantity"] : [])];
    return reasons.length >= (noRate ? 1 : 2) ? [{ l, reasons }] : [];
  });
  if (vague.length) {
    const at = vague.reduce((a, x) => a + cents(x.l.total), 0);
    out.push(make(inv, { key: `${inv.id}:lump`, kind: "vague_lump_sum", severity: at >= 100_000 ? "high" : "medium",
      title: `${vague.length === 1 ? "A lump-sum line has" : `${vague.length} lump-sum lines have`} no breakdown`, detail: `${money(fromCents(at), inv.currency)} is billed as hours, consulting or retainer with ${[...new Set(vague.flatMap((x) => x.reasons))].join(" and ")}. Ask for an itemised statement before paying.`,
      expected: "Hours or units, a rate, and the dates worked", actual: vague.map((x) => `"${x.l.description}" ${money(x.l.total, inv.currency)}`).join("; "), amount: "0.00",
      evidence: vague.map((x) => `"${x.l.description}": ${x.reasons.join(", ")}`), uncertainty: "A fixed-fee retainer agreed in writing needs no hourly breakdown; check the agreement." }));
  }
  return out;
}

/** The checks over every real bill. */
export function staleAndVagueAll(invoices: Invoice[], o: StaleOptions = {}): ReconFinding[] {
  return realBills(invoices).flatMap((i) => staleAndVagueChecks(i, o));
}
