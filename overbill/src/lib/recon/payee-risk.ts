/**
 * Dormant-vendor and new-payee risk flags. A bill is raised for human review only when the vendor is long quiet or brand new AND at least one
 * further signal is present: an unusual amount, no purchase-order reference, or a round-number total. All amounts are integer minor units
 * (BigInt); dates are compared as calendar days. Nothing here says a bill is wrong or fraudulent: it asks a person to look before paying.
 */
import { toMinor, currencyDigits, fromMinor } from "../engine/minor";
import { daysBetween, parseISO } from "../audit/normalize";
import { earlierBills, realBills } from "../parity/bills";
import type { Invoice, ISODate } from "../types";
import { make, type ReconFinding } from "./common";

export const DORMANT_DAYS = 365;
/** A new payee's first bill is "unusual" at this many times the typical bill from your other vendors. */
export const NEW_PAYEE_AMOUNT_FACTOR = 3;
/** A dormant vendor's bill is "unusual" at this many times (or under 1/this of) its own earlier median. */
export const DORMANT_AMOUNT_FACTOR = 2;
/** The portfolio needs this many earlier bills from other vendors before "new payee" means anything. */
export const MIN_BOOK_BILLS = 5;
/** A first bill is only "new" while it is this recent. */
export const NEW_PAYEE_WINDOW_DAYS = 90;
export const ROUND_MIN_UNITS = 500, ROUND_STEP_UNITS = 100;

const PO = /\b(?:p\.?o\.?|purchase\s+order|inkooporder|bestelbon)\b\s*(?:no\.?|number|nr\.?|ref(?:erence)?)?\s*[:#-]?\s*[A-Z0-9-]*\d[A-Z0-9-]*/i;

const text = (i: Invoice) => [i.number, ...i.lineItems.map((l) => l.description), ...(i.readNotes ?? []), ...(i.origin?.snippets.map((s) => s.text) ?? [])].join("\n");
/** A purchase-order number printed on the bill, or a PO document the person attached. */
export const hasPoReference = (i: Invoice): boolean => !!i.approved?.some((a) => a.kind === "po") || PO.test(text(i));

/** Whole currency units, at least `ROUND_MIN_UNITS`, a multiple of `ROUND_STEP_UNITS`, with no minor part. */
export function isRoundTotal(total: string, currency: string): boolean {
  const minor = toMinor(total, currency), unit = BigInt(10) ** BigInt(currencyDigits(currency));
  return minor > BigInt(0) && minor % unit === BigInt(0) && minor / unit >= BigInt(ROUND_MIN_UNITS) && (minor / unit) % BigInt(ROUND_STEP_UNITS) === BigInt(0);
}

/** Median of integer minor amounts; the mean of the two middle values is rounded half up, so it stays an integer. */
export function medianMinor(v: bigint[]): bigint {
  if (!v.length) return BigInt(0);
  const s = [...v].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)), m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m] + BigInt(1)) / BigInt(2);
}

const days = (a: ISODate, b: ISODate) => { const x = parseISO(a), y = parseISO(b); return x === null || y === null ? 0 : daysBetween(x, y); };

export function payeeRisk(invoices: Invoice[], today: ISODate): ReconFinding[] {
  const out: ReconFinding[] = [], bills = realBills(invoices);
  for (const b of bills) {
    if (b.paymentStatus === "paid" || b.extraction === "mock") continue; // only a bill still to be paid can be held for review
    const mine = earlierBills(b, invoices), cur = b.currency, total = toMinor(b.total, cur), m = (n: bigint) => fromMinor(n, cur);
    const prev = mine.at(-1);
    const gap = prev ? days(prev.date, b.date) : 0;
    const dormant = !!prev && gap >= DORMANT_DAYS;
    const otherEarlier = bills.filter((x) => x.vendorId !== b.vendorId && x.currency === cur && x.id !== b.id && x.date <= b.date);
    const firstEver = !bills.some((x) => x.vendorId === b.vendorId && x.id !== b.id && (x.date < b.date || (x.date === b.date && x.createdAt < b.createdAt)));
    const fresh = firstEver && otherEarlier.length >= MIN_BOOK_BILLS && days(b.date, today) <= NEW_PAYEE_WINDOW_DAYS;
    if (!dormant && !fresh) continue;

    const signals: string[] = [];
    if (dormant) {
      const typical = medianMinor(mine.map((x) => toMinor(x.total, cur)));
      if (typical > BigInt(0) && (total >= typical * BigInt(DORMANT_AMOUNT_FACTOR) || total * BigInt(DORMANT_AMOUNT_FACTOR) <= typical)) signals.push(`the total ${m(total)} is far from this vendor's usual ${m(typical)}`);
    } else {
      const typical = medianMinor(otherEarlier.map((x) => toMinor(x.total, cur)));
      if (typical > BigInt(0) && total >= typical * BigInt(NEW_PAYEE_AMOUNT_FACTOR)) signals.push(`the total ${m(total)} is at least ${NEW_PAYEE_AMOUNT_FACTOR} times your typical bill of ${m(typical)}`);
    }
    if (!hasPoReference(b)) signals.push("no purchase-order reference is on it");
    if (isRoundTotal(b.total, cur)) signals.push(`the total ${m(total)} is a round number`);
    if (!signals.length) continue;

    const why = dormant ? `${b.vendorName} sent nothing for ${gap} days (last bill ${prev!.date}).` : `${b.vendorName} is a new payee: this is the first bill on record.`;
    out.push(make(b, { key: `${b.id}:${dormant ? "dormant" : "new"}`, kind: dormant ? "dormant_vendor" : "new_payee_risk", severity: signals.length >= 3 ? "high" : signals.length === 2 ? "medium" : "low",
      title: `${dormant ? "Vendor back after a long gap" : "New payee"}: check ${b.number} before paying`,
      detail: `${why} Also: ${signals.join("; ")}.`,
      expected: dormant ? "A bill in line with the vendor's history" : "A bill from a vendor you have confirmed", actual: `${b.number}, ${m(total)}`, amount: "0.00",
      evidence: [dormant ? `Last earlier bill ${prev!.number} on ${prev!.date}` : `${otherEarlier.length} earlier bills from other vendors on record`, ...signals.map((s) => `Signal: ${s}`)],
      uncertainty: "A genuine seasonal supplier, a one-off purchase or a new contract would look the same. Confirm with a person who knows the vendor, using contact details you already hold." }));
  }
  return out;
}
