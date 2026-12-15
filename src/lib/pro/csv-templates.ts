/**
 * Saved column mappings for bank, card and vendor CSV exports. A template remembers which column holds the Date, Amount, Reference,
 * Vendor and Currency, plus how dates and numbers are written, and is kept per source (a bank) or per vendor. Applying one gives exact
 * minor-unit rows; a row that cannot be read exactly is reported, never guessed.
 */
import { toMinor, fromMinor } from "../engine/minor";
import { splitCsv } from "../extraction/parsers";
import type { ISODate } from "../types";

export type TxnField = "date" | "amount" | "reference" | "vendor" | "currency";
export const TXN_FIELDS: { key: TxnField; label: string; required?: boolean; aliases: string[] }[] = [
  { key: "date", label: "Date", required: true, aliases: ["date", "booking_date", "transaction_date", "posted", "datum", "boekdatum", "value_date"] },
  { key: "amount", label: "Amount", required: true, aliases: ["amount", "amt", "value", "bedrag", "debit", "transaction_amount", "total"] },
  { key: "reference", label: "Reference", aliases: ["reference", "ref", "description", "memo", "details", "omschrijving", "narrative", "invoice"] },
  { key: "vendor", label: "Vendor", aliases: ["vendor", "payee", "merchant", "name", "counterparty", "naam", "supplier", "beneficiary"] },
  { key: "currency", label: "Currency", aliases: ["currency", "ccy", "cur", "valuta"] },
];
export type DateFormat = "ymd" | "dmy" | "mdy";
export interface CsvTemplate {
  id: string; name: string;
  scope: { kind: "source" | "vendor"; key: string };
  /** Header text of the column for each field (matched ignoring case and punctuation). */
  columns: Partial<Record<TxnField, string>>;
  dateFormat: DateFormat;
  /** Which character separates the decimals in the amounts. */
  decimal: "." | ",";
  /** Used when the file has no currency column. */
  currency?: string;
  /** Amount sign: "out" means money leaving is positive (a card statement), so it is kept as is; "in" flips it. */
  invert?: boolean;
  createdAt: string;
}
export const norm = (h: string) => h.trim().toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
const KEY = "overbill:csv-templates";
const MAX = 50;

export function loadTemplates(storage: Pick<Storage, "getItem"> = localStorage): CsvTemplate[] {
  try { const v: unknown = JSON.parse(storage.getItem(KEY) ?? "[]"); return Array.isArray(v) ? v.filter(valid).slice(0, MAX) : []; } catch { return []; }
}
function valid(t: unknown): t is CsvTemplate {
  const x = t as CsvTemplate;
  return !!x && typeof x.id === "string" && typeof x.name === "string" && x.name.length <= 80 && (x.scope?.kind === "source" || x.scope?.kind === "vendor") && typeof x.scope.key === "string"
    && typeof x.columns === "object" && !!x.columns && Object.entries(x.columns).every(([k, v]) => TXN_FIELDS.some((f) => f.key === k) && typeof v === "string" && v.length <= 120)
    && ["ymd", "dmy", "mdy"].includes(x.dateFormat) && (x.decimal === "." || x.decimal === ",")
    && typeof x.createdAt === "string" && (x.currency === undefined || typeof x.currency === "string") && (x.invert === undefined || typeof x.invert === "boolean");
}
export function saveTemplate(t: CsvTemplate, storage: Pick<Storage, "getItem" | "setItem"> = localStorage): CsvTemplate[] {
  const all = [...loadTemplates(storage).filter((x) => x.id !== t.id && !(x.scope.kind === t.scope.kind && x.scope.key === t.scope.key && x.name === t.name)), t].slice(-MAX);
  try { storage.setItem(KEY, JSON.stringify(all)); } catch { /* not saved: the mapping must be chosen again next time */ }
  return all;
}
export function deleteTemplate(id: string, storage: Pick<Storage, "getItem" | "setItem"> = localStorage): CsvTemplate[] {
  const all = loadTemplates(storage).filter((x) => x.id !== id);
  try { storage.setItem(KEY, JSON.stringify(all)); } catch { /* ignore */ }
  return all;
}

export interface ParsedFile { headers: string[]; rows: string[][] }
export function readCsv(text: string): ParsedFile {
  const body = text.replace(/^﻿/, "");
  const first = body.split(/\r?\n/, 1)[0] ?? "";
  const n = (c: string) => first.split(c).length - 1;
  const delim = n("\t") > 0 && n("\t") >= n(",") && n("\t") >= n(";") ? "\t" : n(";") > n(",") ? ";" : ",";
  const rows = splitCsv(body, delim).filter((r) => r.some((c) => c.trim()));
  return { headers: (rows[0] ?? []).map((h) => h.trim()), rows: rows.slice(1) };
}
/** A first guess from the header names. The person confirms or changes it before it is saved. */
export function guessColumns(headers: string[]): Partial<Record<TxnField, string>> {
  const out: Partial<Record<TxnField, string>> = {}, taken = new Set<number>();
  for (const f of TXN_FIELDS) { const i = headers.findIndex((h, n) => !taken.has(n) && f.aliases.includes(norm(h))); if (i >= 0) { out[f.key] = headers[i]; taken.add(i); } }
  return out;
}
/** The best saved template for these headers: a vendor-scoped one first, then a source-scoped one; every column it names must exist. */
export function findTemplate(templates: CsvTemplate[], headers: string[], who: { source?: string; vendor?: string } = {}): CsvTemplate | null {
  const have = new Set(headers.map(norm));
  const fits = (t: CsvTemplate) => Object.values(t.columns).every((c) => have.has(norm(c!))) && !!t.columns.date && !!t.columns.amount;
  const same = (a: string, b?: string) => !!b && norm(a) === norm(b);
  // No source or vendor to go by: if the layouts that fit would read the same file differently (date order, decimal mark, signs), none is picked.
  if (!who.source && !who.vendor) {
    const ok = templates.filter(fits), reading = (t: CsvTemplate) => `${t.dateFormat}|${t.decimal}|${t.invert ? 1 : 0}|${t.currency ?? ""}`;
    if (new Set(ok.map(reading)).size > 1) return null;
  }
  return templates.filter(fits).sort((a, b) => Number(same(b.scope.key, who.vendor) && b.scope.kind === "vendor") - Number(same(a.scope.key, who.vendor) && a.scope.kind === "vendor") || Number(same(b.scope.key, who.source) && b.scope.kind === "source") - Number(same(a.scope.key, who.source) && a.scope.kind === "source") || b.createdAt.localeCompare(a.createdAt))
    .find((t) => (t.scope.kind === "vendor" ? same(t.scope.key, who.vendor) : same(t.scope.key, who.source)) || (!who.source && !who.vendor)) ?? null;
}

/** "03/04/2026" read as the format says. Anything that is not a real calendar date is null. */
export function parseDate(raw: string, fmt: DateFormat): ISODate | null {
  const m = /^(\d{1,4})[-/.](\d{1,2})[-/.](\d{1,4})(?:[ T].*)?$/.exec(raw.trim());
  if (!m) return null;
  let y: number, mo: number, d: number;
  if (fmt === "ymd") [y, mo, d] = [+m[1], +m[2], +m[3]]; else if (fmt === "dmy") [d, mo, y] = [+m[1], +m[2], +m[3]]; else [mo, d, y] = [+m[1], +m[2], +m[3]];
  if (y < 100) y += 2000;
  const t = new Date(Date.UTC(y, mo - 1, d));
  if (t.getUTCFullYear() !== y || t.getUTCMonth() !== mo - 1 || t.getUTCDate() !== d) return null;
  return t.toISOString().slice(0, 10);
}
/** "1.234,56" or "(12.50)" or "-12.50" to a plain decimal string, or null. */
export function parseAmount(raw: string, decimal: "." | ","): string | null {
  let s = raw.trim().replace(/[\s ]/g, "").replace(/[€$£¥]/g, "").replace(/^[A-Za-z]{3}(?=[\d(.,+-])|(?<=[\d.,)])[A-Za-z]{3}$/, ""); // only a currency sign or a three-letter code; "1e3" is refused, not read as 13
  if (!s) return null;
  let neg = false;
  if (/^\(.*\)$/.test(s)) { neg = true; s = s.slice(1, -1); }
  if (s.startsWith("-")) { neg = !neg; s = s.slice(1); } else if (s.endsWith("-")) { neg = !neg; s = s.slice(0, -1); } else if (s.startsWith("+")) s = s.slice(1);
  s = decimal === "," ? s.replace(/\./g, "").replace(",", ".") : s.replace(/,/g, "");
  if (!/^\d+(\.\d+)?$/.test(s)) return null;
  return `${neg ? "-" : ""}${s}`;
}

export interface Txn { date: ISODate; /** Minor units, signed. */ amountMinor: string; amount: string; currency: string; reference: string; vendor: string }
export interface TxnResult { txns: Txn[]; errors: { row: number; reason: string }[] }
export function applyTemplate(file: ParsedFile, t: CsvTemplate, fallbackCurrency = t.currency ?? "EUR"): TxnResult | { error: string } {
  const heads = file.headers.map(norm);
  const idx = (f: TxnField) => (t.columns[f] ? heads.indexOf(norm(t.columns[f]!)) : -1);
  const c = { date: idx("date"), amount: idx("amount"), reference: idx("reference"), vendor: idx("vendor"), currency: idx("currency") };
  if (c.date < 0 || c.amount < 0) return { error: "This file has no column for the date or the amount that the template expects." };
  const txns: Txn[] = [], errors: TxnResult["errors"] = [];
  file.rows.forEach((r, n) => {
    const date = parseDate(r[c.date] ?? "", t.dateFormat);
    if (!date) return void errors.push({ row: n + 2, reason: `The date “${(r[c.date] ?? "").slice(0, 30)}” is not a real date in ${t.dateFormat === "dmy" ? "day-month-year" : t.dateFormat === "mdy" ? "month-day-year" : "year-month-day"} order.` });
    const cur = ((c.currency >= 0 ? r[c.currency] : "") || fallbackCurrency).trim().toUpperCase();
    if (!/^[A-Z]{3}$/.test(cur)) return void errors.push({ row: n + 2, reason: `“${cur.slice(0, 10)}” is not a currency code.` });
    const amt = parseAmount(r[c.amount] ?? "", t.decimal);
    if (amt === null) return void errors.push({ row: n + 2, reason: `The amount “${(r[c.amount] ?? "").slice(0, 30)}” cannot be read with ${t.decimal === "," ? "a decimal comma" : "a decimal point"}.` });
    const minor = toMinor(amt, cur) * (t.invert ? BigInt(-1) : BigInt(1));
    txns.push({ date, amountMinor: minor.toString(), amount: fromMinor(minor, cur), currency: cur, reference: (c.reference >= 0 ? r[c.reference] ?? "" : "").trim().slice(0, 200), vendor: (c.vendor >= 0 ? r[c.vendor] ?? "" : "").trim().slice(0, 120) });
  });
  return { txns, errors };
}

const q = (v: string) => (/[",\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
/** Rows in one fixed layout (ISO date, signed plain amount, currency) that the statement checker reads without guessing. */
export function toStatementCsv(txns: Txn[]): string {
  return ["Date,Description,Amount,Currency", ...txns.map((t) => [t.date, q([t.vendor, t.reference].filter(Boolean).join(" · ")), t.amount, t.currency].join(","))].join("\n");
}
/** If a saved template fits this file, its rows in the fixed layout; otherwise null and the file is read as before. */
export function normalizeWithTemplate(text: string, templates: CsvTemplate[]): { csv: string; template: CsvTemplate; skipped: number } | null {
  const file = readCsv(text), t = findTemplate(templates, file.headers);
  if (!t) return null;
  const r = applyTemplate(file, t);
  if ("error" in r || !r.txns.length) return null;
  return { csv: toStatementCsv(r.txns), template: t, skipped: r.errors.length };
}
