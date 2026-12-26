/**
 * Two sources for one invoice, compared to the cent. `einvoice-xcheck` covers the headline total, number and bank account of an
 * XML-in-PDF invoice; this adds what it does not look at:
 *   - each XML line's amount against the page, and the VAT amount against the page
 *   - the payment QR (EPC / "GiroCode" and Swiss QR-bill) against the invoice it is printed on: amount, currency and account
 * Pure and deterministic; decoding a QR image is not done here, only reading the text a decoder returns. Amounts are bigint minor units.
 */
import type { EInvoice } from "../audit/domains/einvoice";
import { exact, fromMinor, rescale, currencyDigits } from "../engine/minor";
import { amountsIn } from "./einvoice-xcheck";

export type DualStatus = "match" | "mismatch" | "unverified";
export interface DualItem { field: "line" | "tax" | "qr-amount" | "qr-currency" | "qr-account"; status: DualStatus; a: string; b?: string; /** b − a in minor units, when both are amounts. */ diffMinor?: string; note: string }
export interface DualCheck { status: DualStatus; items: DualItem[]; matched: number }

const ZERO = BigInt(0);
const minorOf = (v: string, cur: string): bigint | null => (/^-?\d+(?:\.\d+)?$/.test(v.trim()) ? rescale(...exact(v), currencyDigits(cur)) : null);
const norm = (s: string) => s.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const roll = (items: DualItem[], matched: number): DualCheck => ({ items, matched, status: items.some((i) => i.status === "mismatch") ? "mismatch" : items.some((i) => i.status === "unverified") ? "unverified" : "match" });

const VAT_LABEL = /\b(?:vat|btw|mwst|mehrwertsteuer|ust|umsatzsteuer|tva|iva|tax)\b/i;
const NET_LABEL = /\b(?:net|netto|excl\w*|exkl\w*|base|basis)\b/i;

/** XML line amounts and the VAT amount against the page text. A line is only judged when the page shows that line's description. */
export function crossCheckLines(e: EInvoice, visibleText: string): DualCheck {
  const cur = e.currency ?? "EUR", rows = visibleText.split(/\r?\n/), items: DualItem[] = [];
  let matched = 0;
  const pageAmounts = (row: string) => amountsIn(row).map((n) => BigInt(n));
  for (const l of e.lines.slice(0, 200)) {
    const net = minorOf(l.lineTotal, cur), adj = minorOf(l.adjust || "0", cur);
    if (net === null || adj === null) continue;
    const want = net + adj, key = norm(l.name).split(" ").filter((w) => w.length >= 4).slice(0, 3);
    if (!key.length) continue;
    const row = rows.find((r) => { const n = norm(r); return key.every((w) => n.includes(w)); });
    const seen = row ? pageAmounts(row) : [];
    if (!row || !seen.length) { items.push({ field: "line", status: "unverified", a: fromMinor(want, cur), note: `Line "${l.name.slice(0, 60)}" (${fromMinor(want, cur)} in the XML) was not found on the page with an amount.` }); continue; }
    // A page row may show quantity, unit price and total; any of them being the XML total is a match, and so is the net before adjustments.
    // The unit-price column shows the same figure as the total when the quantity is 1, so it cannot vouch for the total: the last figure on the row must.
    const unit = minorOf(l.unitPrice, cur), last = seen[seen.length - 1];
    if (last === want || last === net || seen.some((s) => (s === want || s === net) && s !== unit)) { matched++; continue; }
    items.push({ field: "line", status: "mismatch", a: fromMinor(want, cur), b: fromMinor(last, cur), diffMinor: (last - want).toString(), note: `Line "${l.name.slice(0, 60)}": the XML says ${fromMinor(want, cur)}, the page row ends in ${fromMinor(last, cur)}.` });
  }
  const tax = e.totals.tax !== undefined ? minorOf(e.totals.tax, cur) : null;
  if (tax !== null && tax !== ZERO) {
    const labelled = rows.filter((r) => VAT_LABEL.test(r) && !NET_LABEL.test(r)).flatMap(pageAmounts);
    if (!labelled.length) items.push({ field: "tax", status: "unverified", a: fromMinor(tax, cur), note: `The XML VAT of ${fromMinor(tax, cur)} was not found on the page.` });
    else if (labelled.includes(tax) || labelled.reduce((a, b) => a + b, ZERO) === tax) matched++;
    else {
      const near = labelled.reduce((b, s) => ((s > tax ? s - tax : tax - s) < (b > tax ? b - tax : tax - b) ? s : b), labelled[0]);
      items.push({ field: "tax", status: "mismatch", a: fromMinor(tax, cur), b: fromMinor(near, cur), diffMinor: (near - tax).toString(), note: `The XML says VAT is ${fromMinor(tax, cur)}, the page shows ${fromMinor(near, cur)}.` });
    }
  }
  return roll(items, matched);
}

export interface PaymentQr { kind: "epc" | "swiss"; iban: string; payee: string; currency: string; /** Plain decimal, empty when the QR leaves the amount open. */ amount: string }
const IBAN_OK = /^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/;
const strip = (s: string) => s.replace(/\s+/g, "").toUpperCase();

/** EPC "GiroCode" (BCD) and Swiss QR-bill (SPC) text. Null for anything else, or when the account or amount is not well-formed. */
export function parsePaymentQr(text: string): PaymentQr | null {
  const L = text.replace(/\r/g, "").split("\n").map((s) => s.trim());
  if (L[0] === "BCD" && L[3] === "SCT") {
    const m = /^([A-Z]{3})(\d{1,9}(?:\.\d{1,2})?)?$/.exec(L[7] ?? ""), iban = strip(L[6] ?? "");
    return m && IBAN_OK.test(iban) ? { kind: "epc", iban, payee: (L[5] ?? "").slice(0, 70), currency: m[1], amount: m[2] ?? "" } : null;
  }
  if (L[0] === "SPC" && L.length >= 20) {
    const iban = strip(L[3] ?? ""), amount = L[18] ?? "", currency = L[19] ?? "";
    return IBAN_OK.test(iban) && /^(?:\d{1,9}(?:\.\d{1,2})?)?$/.test(amount) && /^[A-Z]{3}$/.test(currency) ? { kind: "swiss", iban, payee: (L[5] ?? "").slice(0, 70), currency, amount } : null;
  }
  return null;
}

/** The payment QR against the invoice it sits on. An open amount is not a mismatch (the payer types it), but it cannot be confirmed either. */
export function crossCheckPaymentQr(qr: PaymentQr, bill: { total: string; currency: string; iban?: string }): DualCheck {
  const items: DualItem[] = []; let matched = 0;
  if (qr.currency !== bill.currency) items.push({ field: "qr-currency", status: "mismatch", a: bill.currency, b: qr.currency, note: `The invoice is in ${bill.currency} but its payment QR asks for ${qr.currency}.` });
  else matched++;
  const want = minorOf(bill.total, bill.currency);
  if (qr.amount === "") items.push({ field: "qr-amount", status: "unverified", a: bill.total, note: "The payment QR leaves the amount open, so it cannot confirm the total." });
  else if (want !== null && qr.currency === bill.currency) {
    const got = minorOf(qr.amount, qr.currency) ?? ZERO;
    if (got === want) matched++;
    else items.push({ field: "qr-amount", status: "mismatch", a: fromMinor(want, bill.currency), b: fromMinor(got, qr.currency), diffMinor: (got - want).toString(), note: `The invoice total is ${fromMinor(want, bill.currency)} but its payment QR asks for ${fromMinor(got, qr.currency)}.` });
  }
  if (bill.iban) {
    if (strip(bill.iban) === qr.iban) matched++;
    else items.push({ field: "qr-account", status: "mismatch", a: `…${strip(bill.iban).slice(-4)}`, b: `…${qr.iban.slice(-4)}`, note: `The invoice names account …${strip(bill.iban).slice(-4)} but its payment QR pays …${qr.iban.slice(-4)}. Confirm the account with the vendor before paying.` });
  }
  return roll(items, matched);
}
