/**
 * Works out what each column of a spreadsheet or statement holds, from its header words (English, Dutch, German, French, Spanish) and, when
 * the header is no help, from what is in the column. It only ever picks a column; it never changes a value. When two columns fit equally
 * well it says so, and the person is asked instead of being given a guess.
 */
import { rolesOf, type Role } from "../payments/statement-lexicon";
import { toAmount } from "../payments/match";
import { isCurrency } from "../currencies";
import { detectDelimiter, splitCsv } from "./parsers";

export const normHead = (h: string) => h.trim().toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");

type Key = "description" | "quantity" | "unit_price" | "line_total" | "vendor" | "invoice_number" | "invoice_date" | "due_date" | "currency" | "tax" | "tax_rate" | "invoice_total";
const HEAD_WORDS: Record<Key, RegExp> = {
  due_date: /(^|_)(due|vervaldatum|vervaldag|forfall|faelligkeit|echeance|vencimiento|payment_due|betaal(?:datum|termijn))(_|$)/,
  invoice_date: /(^|_)(date|datum|fecha|data|issued|issue|factuurdatum|rechnungsdatum|date_facture|bill_date|invoice_date|posted)(_|$)/,
  invoice_number: /(^|_)(invoice|inv|factuur|factuurnummer|rechnung|rechnungsnummer|facture|factura|reference|referentie|ref|number|nr|no|doc|document|kenmerk|beleg)(_|$)/,
  vendor: /(^|_)(vendor|supplier|seller|payee|merchant|company|leverancier|lieferant|fournisseur|proveedor|creditor|crediteur|bedrijf|verkoper|counterparty|tegenpartij)(_|$)/,
  currency: /(^|_)(currency|ccy|cur|valuta|waehrung|wahrung|devise|moneda|munt)(_|$)/,
  quantity: /(^|_)(qty|quantity|aantal|menge|quantite|cantidad|units|hours|uren|stuks)(_|$)/,
  unit_price: /(^|_)(unit_price|unit_cost|price|rate|prijs|stukprijs|tarief|preis|einzelpreis|prix|precio|each)(_|$)/,
  tax_rate: /(^|_)(tax_rate|vat_rate|btw_percentage|btw_tarief|mwst_satz|taux_tva|iva_rate)(_|$)/,
  tax: /(^|_)(tax|vat|btw|mwst|ust|tva|iva|gst)(_|$)/,
  invoice_total: /(^|_)(total|totaal|gesamt|summe|grand_total|amount_due|te_betalen|montant_total|importe_total)(_|$)/,
  line_total: /(^|_)(amount|bedrag|betrag|montant|importe|value|sum|waarde|line_total|net)(_|$)/,
  description: /(^|_)(description|item|product|service|omschrijving|beschrijving|bezeichnung|beschreibung|libelle|descripcion|details|memo|narrative|particulars)(_|$)/,
};

const MONTHS = "jan|feb|mar|mrt|apr|may|mei|jun|jul|aug|sep|sept|oct|okt|nov|dec|dez|janv|fevr|avr|juin|juil|aout|sept|ene|abr|dic";
const DATE_RE = new RegExp(`^(\\d{4}[-/.]\\d{1,2}[-/.]\\d{1,2}|\\d{1,2}[-/.]\\d{1,2}[-/.]\\d{2,4}|\\d{1,2}[ -](?:${MONTHS})[a-z]*\\.?[ -,]*\\d{2,4}|(?:${MONTHS})[a-z]*\\.? \\d{1,2},? \\d{4})(?:[ T]\\d{1,2}:\\d{2}.*)?$`, "i");
const looksDate = (v: string) => DATE_RE.test(v.trim());
const looksAmount = (v: string) => { const t = v.trim(); return t !== "" && /\d/.test(t) && !looksDate(t) && !/^\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4}$/.test(t) && toAmount(t.replace(/^[+]/, "")) !== null; };
const looksCurrency = (v: string) => { const t = v.trim().toUpperCase(); return isCurrency(t) || /^[€$£¥]$/.test(v.trim()); };

export interface InferredMap { map: Record<string, number | null>; confident: boolean; reasons: string[]; headerFound: boolean }

/** Columns of a table: which index holds what. `rows[0]` is the header row. */
export function inferColumns(rows: string[][]): InferredMap {
  const heads = (rows[0] ?? []).map(normHead);
  const body = rows.slice(1, 61);
  const map: Record<string, number | null> = {};
  const taken = new Set<number>();
  const reasons: string[] = [];
  const col = (i: number) => body.map((r) => (r[i] ?? "").trim()).filter(Boolean);
  const frac = (i: number, test: (v: string) => boolean) => { const c = col(i); return c.length ? c.filter(test).length / c.length : 0; };
  // 1. Header words, most specific first. A column is used by at most one field.
  const order: Key[] = ["due_date", "invoice_total", "tax_rate", "unit_price", "quantity", "invoice_date", "invoice_number", "currency", "vendor", "tax", "description", "line_total"];
  for (const key of order) {
    const hits = heads.map((h, i) => (!taken.has(i) && h && HEAD_WORDS[key].test(h) ? i : -1)).filter((i) => i >= 0);
    // A header that names a date must hold dates, and one that names an amount must hold amounts: "Reference date", "Invoice amount" and so on.
    const ok = hits.filter((i) => key === "invoice_date" || key === "due_date" ? frac(i, looksDate) >= 0.6 : ["line_total", "invoice_total", "unit_price", "tax", "tax_rate", "quantity"].includes(key) ? frac(i, looksAmount) >= 0.6 : key === "currency" ? frac(i, looksCurrency) >= 0.6 : true);
    if (ok.length >= 1) { map[key] = ok[0]; taken.add(ok[0]); if (ok.length > 1) reasons.push(`${key}: several columns fit (${ok.map((i) => rows[0][i]).join(", ")})`); }
  }
  const headerFound = Object.keys(map).length > 0;
  // 2. Content, for the columns the header words did not settle.
  const free = () => heads.map((_, i) => i).filter((i) => !taken.has(i) && col(i).length > 0);
  const claim = (key: string, i: number) => { map[key] = i; taken.add(i); };
  if (map.invoice_date === undefined) { const c = free().filter((i) => frac(i, looksDate) >= 0.8); if (c.length >= 1) claim("invoice_date", c[0]); if (c.length > 1) reasons.push(`invoice_date: several columns hold dates (${c.map((i) => rows[0][i] || `column ${i + 1}`).join(", ")})`); }
  if (map.currency === undefined) { const c = free().filter((i) => frac(i, looksCurrency) >= 0.9 && new Set(col(i)).size <= 6); if (c.length === 1) claim("currency", c[0]); }
  if (map.line_total === undefined && map.unit_price === undefined) {
    const c = free().filter((i) => frac(i, looksAmount) >= 0.9 && !col(i).every((v) => /^\d{1,2}$/.test(v)));
    if (c.length === 1) claim("line_total", c[0]); else if (c.length > 1) reasons.push(`more than one column of amounts (${c.map((i) => rows[0][i] || `column ${i + 1}`).join(", ")})`);
  }
  if (map.invoice_number === undefined) { const c = free().filter((i) => { const v = col(i); return v.length >= 2 && v.every((x) => /^[A-Za-z0-9][A-Za-z0-9._/#-]{2,30}$/.test(x) && /\d/.test(x) && !looksDate(x) && !looksAmount(x)) && new Set(v).size / v.length > 0.7; }); if (c.length === 1) claim("invoice_number", c[0]); }
  if (map.vendor === undefined && map.description === undefined) {
    const c = free().filter((i) => { const v = col(i); return v.length >= 1 && v.filter((x) => /\p{L}/u.test(x) && !looksAmount(x) && !looksDate(x)).length / v.length >= 0.8; });
    if (c.length === 1) claim("description", c[0]); else if (c.length > 1) reasons.push(`more than one column of text (${c.map((i) => rows[0][i] || `column ${i + 1}`).join(", ")})`);
  }
  for (const k of ["description", "quantity", "unit_price", "line_total", "vendor", "invoice_number", "invoice_date", "due_date", "currency", "tax", "tax_rate", "invoice_total"]) if (map[k] === undefined) map[k] = null;
  // A bare "Total" column could be a line's amount or the whole invoice's: only a person can say which.
  if (map.invoice_total !== null && map.invoice_total !== undefined && /^(total|totaal|gesamt|summe)$/.test(heads[map.invoice_total as number])) reasons.push("a column called Total could be per line or for the whole invoice");
  // With quantity, price and amount all present, the amount is a line's total only if it equals quantity x price. Otherwise it may be the invoice total repeated on every row.
  if (map.quantity != null && map.unit_price != null && map.line_total != null) {
    const dec = (v: string | undefined) => { const a = toAmount(v ?? ""); return a === null ? NaN : Number(a); };
    const checked = body.map((r) => [dec(r[map.quantity as number]), dec(r[map.unit_price as number]), dec(r[map.line_total as number])]).filter((t) => t.every(Number.isFinite));
    const agree = checked.filter(([q, p, t]) => Math.abs(q * p - t) < 0.005).length;
    if (!checked.length || agree / checked.length < 0.9) reasons.push("the amount column does not equal quantity x price, so it may be the invoice total");
  }
  const hasAmount = map.line_total !== null || map.unit_price !== null;
  const hasWho = map.vendor !== null || map.description !== null || map.invoice_number !== null;
  return { map, headerFound, reasons, confident: hasAmount && hasWho && reasons.length === 0 };
}

/**
 * A bank or card statement: a date, a description and either one signed amount or debit/credit columns, with no invoice columns
 * (quantity, unit price, vendor, invoice number) that would make it a list of bills.
 */
export function looksLikeStatement(rows: string[][]): boolean {
  if (rows.length < 2) return false;
  const heads = rows[0].map(normHead);
  const has = (re: RegExp) => heads.some((h) => re.test(h));
  if (has(/(^|_)(qty|quantity|aantal|unit_price|vendor|supplier|leverancier|invoice_number|invoice_no|factuurnummer|invoice)(_|$)/)) return false;
  const date = has(/(^|_)(date|datum|fecha|buchungstag|booking|posted|valutadatum|transaction_date)(_|$)/);
  const money = has(/(^|_)(debit|credit|withdrawal|deposit|paid_out|paid_in|money_out|money_in|amount|bedrag|betrag|soll|haben|af|bij)(_|$)/);
  const text = has(/(^|_)(description|details|memo|narrative|payee|merchant|omschrijving|beschrijving|verwendungszweck|buchungstext|libelle|particulars|name|naam|counterparty|tegenpartij)(_|$)/);
  if (date && money && text) return true;
  // The same columns under their names in other languages (French, Italian, Thai, Burmese, Japanese, Arabic and more).
  const raw = rows[0].map((h) => h.trim().toLowerCase());
  const any = (r: Role) => raw.some((h) => rolesOf(h).includes(r));
  return any("date") && (any("amount") || any("out") || any("in")) && any("desc");
}

export const delimitedRows = (text: string): string[][] => { const c = text.replace(/^﻿/, ""); return splitCsv(c, detectDelimiter(c)).filter((r) => r.some((x) => x.trim() !== "")); };

/** Whether plain text is really a delimited table (CSV, TSV, semicolon-separated): at least 3 lines with the same, repeated delimiter. */
export function looksDelimited(text: string): boolean {
  const lines = text.split(/\r?\n/).filter((l) => l.trim()).slice(0, 12);
  if (lines.length < 3) return false;
  const d = detectDelimiter(text);
  const counts = lines.map((l) => l.split(d).length - 1);
  return counts[0] >= 2 && counts.filter((c) => c === counts[0]).length >= Math.ceil(lines.length * 0.7);
}
