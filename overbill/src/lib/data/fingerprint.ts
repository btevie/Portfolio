import { D } from "../audit/money";
import { normalizeDescription, normalizeInvoiceNumber, normalizeVendor } from "../audit/normalize";
import type { Invoice } from "../types";

const num = (v: string) => D(v || "0").toString();

/** Identity of a bill's content. Case, punctuation, company suffixes, number labels, trailing zeros and line order do not change it. */
export function invoiceFingerprint(i: Invoice): string {
  const lines = i.lineItems.map((l) => [normalizeDescription(l.description), num(l.quantity), num(l.unitPrice), num(l.total), l.taxRate ? num(l.taxRate) : "", l.kind].join("~")).sort();
  return JSON.stringify([normalizeVendor(i.vendorName), normalizeInvoiceNumber(i.number), i.date, i.dueDate, i.currency, num(i.total), num(i.taxAmount), i.taxRate ? num(i.taxRate) : "", !!i.isCredit, lines]);
}

/** The saved bill with identical content, if there is one. */
export function findSameBill(candidate: Invoice, saved: Invoice[]): Invoice | undefined {
  const key = invoiceFingerprint(candidate);
  return saved.find((s) => s.id !== candidate.id && s.extraction !== "mock" && invoiceFingerprint(s) === key);
}
