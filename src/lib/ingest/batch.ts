import { D } from "../audit/money";
import { normalizeInvoiceNumber, normalizeVendor } from "../audit/normalize";
import type { Invoice } from "../types";

/** Pasted text that is a saved email's source: header lines first, including a sender and one more mail header. */
export function looksLikeEml(text: string): boolean {
  const head = text.trimStart().slice(0, 8000).split(/\r?\n\r?\n/)[0];
  return /^[A-Za-z][A-Za-z0-9-]*:/.test(head) && /^from:.*@/im.test(head) && /^(mime-version|content-type|message-id):/im.test(head);
}

const lines = (i: Invoice) => i.lineItems.map((l) => `${l.description.trim().toLowerCase()}=${D(l.quantity).toString()}x${D(l.unitPrice).toString()}=${D(l.total).toString()}`).sort().join("|");
/** The same bill added again: same vendor, number, date, currency, total and lines. Anything that differs goes to the duplicate checks instead. */
export function alreadyOnFile(next: Invoice, saved: Invoice[]): Invoice | undefined {
  return saved.find((i) => !!i.isCredit === !!next.isCredit && i.currency === next.currency && i.date === next.date && normalizeVendor(i.vendorName) === normalizeVendor(next.vendorName)
    && normalizeInvoiceNumber(i.number) === normalizeInvoiceNumber(next.number) && D(i.total).equals(D(next.total)) && lines(i) === lines(next));
}
