import type { EInvoice } from "../audit/domains/einvoice";
import { fromMinor, toMinor } from "../ap/early-discount";
import { headingNumber } from "./pdf-pages";
import { normalizeInvoiceNumber } from "../audit/normalize";

/**
 * A hybrid invoice (Factur-X / ZUGFeRD) shows one thing and carries another: the visible page and the XML inside it. They are
 * supposed to be the same invoice, but nothing forces it, so a changed page or a changed XML would pass unnoticed. This compares
 * the figures that matter for payment: the total, the invoice number and the bank account. Pure and deterministic.
 */
export type XStatus = "match" | "mismatch" | "unverified";
export interface XCheckItem { field: "total" | "number" | "iban"; status: XStatus; xml: string; visible?: string; note: string }
export interface XCheck { status: XStatus | "no-text"; items: XCheckItem[] }

/** Every amount with exactly two decimals in the text, in minor units. Handles 1,234.56 · 1.234,56 · 1 234,56 · 1234.56. */
export function amountsIn(text: string): number[] {
  const out: number[] = [];
  for (const m of text.matchAll(/(?<![\d.,])(\d{1,3}(?:[.,  ' ]\d{3})+|\d+)[.,](\d{2})(?![\d])/g)) {
    const whole = m[1].replace(/[.,  ' ]/g, "");
    const minor = toMinor(`${whole}.${m[2]}`);
    if (minor !== null) out.push(minor);
  }
  return out;
}

const TOTAL_LABEL = /\b(?:total|gesamt\w*|grand\s+total|amount\s+due|balance\s+due|zu\s+zahlen\w*|zahlbetrag|te\s+betalen|totaal|montant|ttc|endbetrag|rechnungsbetrag|brutto\w*|payable|importe\s+total)\b/i;
const NOT_GROSS = /\b(?:sub\s*-?\s*total|zwischensumme|subtotaa?l|net|netto|excl\w*|exkl\w*|ex\.?\s*vat|vat|tax|btw|mwst|ust|tva|iva|ht)\b/i;

const IBAN = /\b[A-Z]{2}\d{2}(?:[  ]?[A-Z0-9]{2,4}){3,8}\b/g;
/** One account per match, cut at a real IBAN length so a following "BIC" label is not swallowed. */
const IBAN_LEN: Record<string, number> = { DE: 22, NL: 18, FR: 27, ES: 24, IT: 27, BE: 16, GB: 22, AT: 20, CH: 21, IE: 22, PT: 25, LU: 20, DK: 18, SE: 24, NO: 15, FI: 18, PL: 28 };
const trimIban = (x: string) => { const n = IBAN_LEN[x.slice(0, 2)]; return n && x.length > n ? x.slice(0, n) : x; };
const ibansIn = (text: string): string[] => [...new Set([...text.toUpperCase().matchAll(IBAN)].map((m) => trimIban(m[0].replace(/[\s ]/g, ""))).filter((s) => s.length >= 15 && s.length <= 34))];
const mask = (s: string) => `…${s.slice(-4)}`;

export function crossCheckEInvoice(e: EInvoice, visibleText: string): XCheck {
  const text = visibleText.trim();
  if (text.replace(/\s/g, "").length < 20) return { status: "no-text", items: [] };
  const items: XCheckItem[] = [];

  // Total: the gross amount or the amount due, whichever the labelled lines of the page agree with.
  const gross = e.totals.taxInclusive !== undefined ? toMinor(e.totals.taxInclusive) : null, due = e.totals.payable !== undefined ? toMinor(e.totals.payable) : null;
  const wanted = [gross, due].filter((x): x is number => x !== null);
  if (wanted.length) {
    const shown = fromMinor(due ?? gross ?? 0);
    const labelled = text.split(/\r?\n/).filter((l) => TOTAL_LABEL.test(l) && !NOT_GROSS.test(l)).flatMap(amountsIn);
    const everywhere = amountsIn(text);
    const dueLabelled = text.split(/\r?\n/).filter((l) => /\b(?:amount\s+due|balance\s+due|zu\s+zahlen\w*|zahlbetrag|te\s+betalen|payable)\b/i.test(l) && !NOT_GROSS.test(l)).flatMap(amountsIn);
    if (due !== null && gross !== null && due !== gross && dueLabelled.length && !dueLabelled.includes(due)) {
      const seenDue = Math.max(...dueLabelled);
      items.push({ field: "total", status: "mismatch", xml: fromMinor(due), visible: fromMinor(seenDue), note: `The XML inside this PDF says ${fromMinor(due)} is payable, but the page says the amount due is ${fromMinor(seenDue)}. Ask the vendor which one is right before paying.` });
    } else if (labelled.some((a) => wanted.includes(a))) items.push({ field: "total", status: "match", xml: shown, note: "The total in the XML is the total on the page." });
    else if (labelled.length) {
      const seen = Math.max(...labelled);
      items.push({ field: "total", status: "mismatch", xml: shown, visible: fromMinor(seen), note: `The XML inside this PDF says the total is ${shown}, but the page shows ${fromMinor(seen)}. They should be the same invoice: ask the vendor which one is right before paying.` });
    } else if (everywhere.some((a) => wanted.includes(a))) items.push({ field: "total", status: "match", xml: shown, note: "The total in the XML appears on the page." });
    else items.push({ field: "total", status: "unverified", xml: shown, note: `The XML total ${shown} was not found on the page, so the two could not be compared.` });
  }

  if (e.number) {
    const seen = headingNumber(text);
    const same = normalizeInvoiceNumber(e.number);
    if (seen && normalizeInvoiceNumber(seen) !== same) items.push({ field: "number", status: "mismatch", xml: e.number, visible: seen, note: `The XML says invoice ${e.number}, the page says ${seen}.` });
    else if (seen || text.toLowerCase().includes(e.number.toLowerCase())) items.push({ field: "number", status: "match", xml: e.number, note: "The invoice number matches." });
    else items.push({ field: "number", status: "unverified", xml: e.number, note: `The XML invoice number ${e.number} was not found on the page.` });
  }

  // Bank account: a page that names a different account than the XML is the classic payment redirect.
  const xmlIban = e.payment?.iban;
  const pageIbans = ibansIn(text);
  if (xmlIban && pageIbans.length) {
    if (pageIbans.includes(xmlIban)) items.push({ field: "iban", status: "match", xml: mask(xmlIban), note: "The bank account matches." });
    else items.push({ field: "iban", status: "mismatch", xml: mask(xmlIban), visible: pageIbans.map(mask).join(", "), note: `The XML pays ${mask(xmlIban)} but the page names ${pageIbans.map(mask).join(", ")}. Confirm the account with the vendor before paying.` });
  }

  else if (xmlIban) items.push({ field: "iban", status: "unverified", xml: mask(xmlIban), note: `The XML pays ${mask(xmlIban)}; no bank account was found on the page to compare it with.` });

  const status: XCheck["status"] = items.some((i) => i.status === "mismatch") ? "mismatch" : items.some((i) => i.status === "unverified") ? "unverified" : "match";
  return { status, items };
}

/** The reader's notes for a hybrid invoice: one line when everything agrees, every difference spelled out when it does not. */
export function xcheckNotes(c: XCheck): string[] {
  if (c.status === "no-text") return ["This PDF has no readable page text, so the XML inside it could not be compared with what the page shows."];
  if (c.status === "match") return [`The XML inside this PDF agrees with the page: same ${c.items.map((i) => (i.field === "iban" ? "bank account" : i.field === "number" ? "invoice number" : "total")).join(", ") || "figures"}.`];
  const bad = c.items.filter((i) => i.status === "mismatch"), weak = c.items.filter((i) => i.status === "unverified");
  return [...bad.map((i) => `Check this first: ${i.note}`), ...(bad.length ? [] : weak.map((i) => i.note))];
}
