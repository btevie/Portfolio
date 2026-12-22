import { detectDelimiter, splitCsv } from "./parsers";
import { inferColumns } from "./csv-infer";
import { toAmount } from "../payments/match";
import { isForbiddenKey, safeJsonParse } from "../safe-json";

/**
 * Lets a CSV with other column names (qty, price, supplier...) be read. Nothing is guessed silently: a header that is
 * not one of Overbill's own names is only used after the user confirms the mapping, and a confirmed mapping is
 * remembered for files with the same headers. Only header names are remembered, never any invoice data.
 */
export interface CsvField { key: string; label: string; required?: boolean; aliases: string[] }

export const CSV_FIELDS: CsvField[] = [
  { key: "description", label: "Description", required: true, aliases: ["description", "item", "item_description", "product", "service", "details", "line_item", "memo"] },
  { key: "quantity", label: "Quantity", required: true, aliases: ["quantity", "qty", "units", "count", "hours"] },
  { key: "unit_price", label: "Unit price", required: true, aliases: ["unit_price", "price", "rate", "unit_cost", "cost", "price_each", "unit_amount"] },
  { key: "line_total", label: "Line total", aliases: ["line_total", "total_line", "amount", "line_amount", "extended", "ext_price", "net_amount"] },
  { key: "kind", label: "Item or fee", aliases: ["kind", "type", "line_type"] },
  { key: "vendor", label: "Vendor", aliases: ["vendor", "supplier", "seller", "payee", "company"] },
  { key: "invoice_number", label: "Invoice number", aliases: ["invoice_number", "invoice_no", "invoice", "inv_no", "number", "reference", "doc_no"] },
  { key: "invoice_date", label: "Invoice date", aliases: ["invoice_date", "date", "issue_date", "issued", "bill_date"] },
  { key: "due_date", label: "Due date", aliases: ["due_date", "due", "payment_due", "due_on"] },
  { key: "currency", label: "Currency", aliases: ["currency", "ccy", "cur"] },
  { key: "tax_rate", label: "Tax rate", aliases: ["tax_rate", "vat_rate", "gst_rate"] },
  { key: "tax", label: "Tax amount", aliases: ["tax", "tax_amount", "vat_amount", "vat"] },
  { key: "discounts", label: "Discounts", aliases: ["discounts", "discount"] },
  { key: "subtotal", label: "Subtotal", aliases: ["subtotal", "sub_total", "net_total"] },
  { key: "invoice_total", label: "Invoice total", aliases: ["invoice_total", "total", "grand_total", "amount_due", "total_due"] },
];

export const norm = (h: string) => h.trim().toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");

/** Field key -> index of the source column (or null when nothing maps to it). */
export type CsvMap = Record<string, number | null>;

export interface CsvAnalysis {
  /** ready: use `text` as is. confirm: show the mapping to the user first. */
  status: "ready" | "confirm";
  headers: string[];
  /** First few data rows, so the user can see what each column holds. */
  sample: string[][];
  map: CsvMap;
  /** Why confirmation is needed, or "remembered" / "exact" / "layout" (a known accounting-package bill file) when it is not. */
  basis: "exact" | "remembered" | "inferred" | "guessed" | "layout";
  signature: string;
  /** The file exactly as read. `map` indexes columns of this text, never of a remembered mapping's rewritten `text`. */
  source: string;
  /** The original text. */
  text: string;
  /** Set when a package file's dates read both ways and nothing in it settles which: the user is asked. */
  dates?: DateQuestion;
}
export type DateOrder = "dmy" | "mdy";
export interface DateQuestion { layout: string; example: string; usual: DateOrder; columns: number[] }

const KEY = "overbill:csv-maps";
/** Saved column mappings, checked strictly: a signature maps to {field key -> normalised header name}, nothing else survives. Unknown fields, non-text names and oversized entries are dropped. */
export type SavedMaps = Record<string, Record<string, string>>;
const FIELD_KEYS = new Set(CSV_FIELDS.map((f) => f.key));
export function cleanSavedMaps(v: unknown): SavedMaps {
  const out: SavedMaps = Object.create(null);
  if (typeof v !== "object" || v === null || Array.isArray(v)) return {};
  for (const [sig, m] of Object.entries(v).slice(0, 30)) {
    if (sig.length > 2000 || isForbiddenKey(sig) || typeof m !== "object" || m === null || Array.isArray(m)) continue;
    const byName: Record<string, string> = {};
    for (const [k, name] of Object.entries(m)) if (FIELD_KEYS.has(k) && typeof name === "string" && name.length > 0 && name.length <= 120) byName[k] = name;
    if (Object.keys(byName).length) out[sig] = byName;
  }
  return { ...out };
}
export const readSavedMaps = (): SavedMaps => { try { return cleanSavedMaps(safeJsonParse(localStorage.getItem(KEY) ?? "{}")); } catch { return {}; } };

export function rememberMapping(a: Pick<CsvAnalysis, "signature" | "headers">, map: CsvMap) {
  try {
    const byName: Record<string, string> = {};
    for (const [k, i] of Object.entries(map)) if (i !== null && a.headers[i] !== undefined) byName[k] = norm(a.headers[i]);
    const all = readSavedMaps();
    const keys = Object.keys(all);
    if (keys.length >= 30 && !(a.signature in all)) delete all[keys[0]];
    all[a.signature] = byName;
    localStorage.setItem(KEY, JSON.stringify(all));
  } catch { /* storage unavailable: the mapping just is not remembered */ }
}

export function analyzeCsv(text: string, savedMaps?: SavedMaps): CsvAnalysis {
  const content = text.replace(/^﻿/, "");
  const rows = splitCsv(content, detectDelimiter(content)).filter((r) => r.some((c) => c.trim() !== ""));
  const headers = (rows[0] ?? []).map((h) => h.trim());
  const heads = headers.map(norm);
  const signature = [...heads].sort().join("|");
  const base = { headers, sample: rows.slice(1, 4), signature, text, source: text };
  const exact: CsvMap = {};
  const used = new Set<number>();
  for (const f of CSV_FIELDS) { const i = heads.indexOf(f.key); if (i >= 0 && !used.has(i)) { exact[f.key] = i; used.add(i); } else exact[f.key] = null; }
  const requiredOk = (m: CsvMap) => neededKeys(m).length === 0;
  if (rows.length < 2 || (requiredOk(exact) && CSV_FIELDS.every((f) => exact[f.key] !== null || !heads.some((h, i) => !used.has(i) && f.aliases.includes(h))))) {
    // One amount per row (no description, quantity or price columns) still has to be rewritten into Overbill's own layout.
    const complete = rows.length >= 2 && ["description", "quantity", "unit_price"].every((k) => exact[k] !== null && exact[k] !== undefined);
    return { ...base, status: "ready", map: exact, basis: "exact", ...(rows.length >= 2 && !complete ? { text: applyCsvMapping(text, headers, rows, exact) } : {}) };
  }
  const saved = (savedMaps ?? readSavedMaps())[signature];
  // Repeated header names make a remembered column name ambiguous (which "Price"?), so ask again instead of guessing.
  if (saved && new Set(heads).size === heads.length) {
    const m: CsvMap = {};
    for (const f of CSV_FIELDS) { const name = saved[f.key]; const i = name === undefined ? -1 : heads.indexOf(name); m[f.key] = i >= 0 ? i : null; }
    if (requiredOk(m)) return { ...base, status: "ready", map: m, basis: "remembered", text: applyCsvMapping(text, headers, rows, m) };
  }
  const known = knownLayout(heads);
  if (known && rows.length >= 2) {
    const m: CsvMap = {};
    for (const f of CSV_FIELDS) { const i = known.cols[f.key] ? heads.indexOf(known.cols[f.key]) : -1; m[f.key] = i >= 0 ? i : null; }
    // The package layouts name only the columns they define; tax and totals columns in the same file are kept too.
    for (const f of CSV_FIELDS) {
      if (m[f.key] !== null || !["tax_rate", "tax", "discounts", "subtotal", "invoice_total"].includes(f.key)) continue;
      const i = heads.findIndex((h, n) => (h === f.key || f.aliases.includes(h)) && !Object.values(m).includes(n));
      if (i >= 0) m[f.key] = i;
    }
    if (neededKeys(m).length === 0) {
      // The package's date order is known, so the dates are rewritten as year-month-day here instead of guessed later.
      const fix = [m.invoice_date, m.due_date].filter((i): i is number => typeof i === "number");
      const order = fileOrder(rows.slice(1).flatMap((r) => fix.map((i) => r[i] ?? "")), known.order);
      if (typeof order === "object") return { ...base, status: "confirm", map: m, basis: "layout", dates: { layout: known.name, example: order.ask, usual: known.order, columns: fix } };
      return { ...base, status: "ready", map: m, basis: "layout", text: order === "both" ? applyCsvMapping(text, headers, rows, m) : datedText(base, m, fix, order) };
    }
  }
  // Not Overbill's own names and not seen before: work the columns out from their header words and what is in them. Only a clear answer is used silently.
  const inf = inferColumns(rows);
  // Columns the inference does not model (discounts, subtotal, kind and so on) are kept when their header is one of Overbill's own names.
  const usedByInf = new Set(Object.values(inf.map).filter((i): i is number => typeof i === "number"));
  for (const f of CSV_FIELDS) {
    if (inf.map[f.key] !== null && inf.map[f.key] !== undefined) continue;
    const i = heads.findIndex((h, n) => !usedByInf.has(n) && f.aliases.includes(h));
    if (i >= 0) { inf.map[f.key] = i; usedByInf.add(i); }
  }
  if (inf.confident && neededKeys(inf.map).length === 0) return { ...base, status: "ready", map: inf.map, basis: "inferred", text: applyCsvMapping(text, headers, rows, inf.map) };
  const guess: CsvMap = {};
  const taken = new Set<number>();
  for (const f of CSV_FIELDS) {
    const i = heads.findIndex((h, n) => !taken.has(n) && f.aliases.includes(h));
    guess[f.key] = i >= 0 ? i : null;
    if (i >= 0) taken.add(i);
  }
  for (const f of CSV_FIELDS) { const i = inf.map[f.key]; if (guess[f.key] === null && i !== null && i !== undefined && !taken.has(i)) { guess[f.key] = i; taken.add(i); } }
  return { ...base, status: "confirm", map: guess, basis: "guessed" };
}

/** Bill files from Xero and QuickBooks Online. Their column names are fixed, so they are read without asking. `cols` names the normalised header of each field. */
const LAYOUTS: { name: string; order: DateOrder; need: string[]; cols: Record<string, string> }[] = [
  { name: "Xero", order: "dmy", need: ["contactname", "invoicenumber", "unitamount"], cols: { description: "description", quantity: "quantity", unit_price: "unitamount", vendor: "contactname", invoice_number: "invoicenumber", invoice_date: "invoicedate", due_date: "duedate", currency: "currency" } },
  { name: "QuickBooks", order: "mdy", need: ["bill_no", "supplier", "line_amount"], cols: { description: "line_description", line_total: "line_amount", vendor: "supplier", invoice_number: "bill_no", invoice_date: "bill_date", due_date: "due_date", currency: "currency" } },
];
function knownLayout(heads: string[]) { return LAYOUTS.find((l) => l.need.every((h) => heads.includes(h))); }
/** Both packages follow the organisation's regional setting. A day above 12 in the file settles the order, and a file that shows both is left as written. */
function fileOrder(values: string[], usual: DateOrder): DateOrder | "both" | { ask: string } {
  let dmy = false, mdy = false, example = "";
  for (const v of values) {
    const m = /^\s*(\d{1,2})\/(\d{1,2})\/\d{4}\s*$/.exec(v);
    if (!m) continue;
    if (+m[1] > 12) dmy = true;
    else if (+m[2] > 12) mdy = true;
    else if (+m[1] !== +m[2]) example ||= v.trim(); // 03/04 reads two ways; 04/04 does not
  }
  if (dmy && mdy) return "both";
  if (dmy) return "dmy";
  if (mdy) return "mdy";
  return example ? { ask: example } : usual;
}
/** 31/05/2026 or 05/31/2026 (in the package's own order) to 2026-05-31. Anything else is left as written. */
function slashDate(v: string, order: DateOrder): string {
  const m = /^\s*(\d{1,2})\/(\d{1,2})\/(\d{4})\s*$/.exec(v);
  if (!m) return v;
  const [d, mo] = order === "dmy" ? [+m[1], +m[2]] : [+m[2], +m[1]];
  return mo >= 1 && mo <= 12 && d >= 1 && d <= 31 ? `${m[3]}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}` : v;
}

const quote = (v: string) => (/[",\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);

const TOTAL_ROW = /^(?:grand\s+)?total(?:en|s)?\b|^totaal\b|^summe\b|^gesamt/i;
/** A subtotal is neither a charge nor the invoice total: it is dropped, and never read as the total. */
const SUBTOTAL_ROW = /^sub\s*-?\s*total(?:en|s)?\b|^subtotaal\b|^zwischensumme\b/i;

/**
 * Rewrites the file with Overbill's own header names, keeping only the mapped columns. A sheet with one amount per row (no quantity or unit
 * price) is read as one charge per row: quantity 1, and the amount as the unit price. A printed totals row is taken out of the lines and
 * kept as the invoice total instead of being counted twice.
 */
export function applyCsvMapping(_text: string, _headers: string[], rows: string[][], map: CsvMap): string {
  const has = (k: string) => map[k] !== null && map[k] !== undefined;
  const cell = (r: string[], k: string) => (has(k) ? (r[map[k] as number] ?? "").trim() : "");
  const body = rows.slice(1);
  // A last row that says "Total" with an amount is the document's own total, not a charge.
  let printedTotal = "";
  const last = body[body.length - 1];
  const labelOf = (r: string[]) => cell(r, "description") || cell(r, "vendor") || cell(r, "invoice_number") || r.find((c) => c.trim())?.trim() || "";
  const several = new Set(body.map((r) => cell(r, "invoice_number")).filter(Boolean)).size > 1; // a footer over many invoices belongs to none of them
  if (last && body.length > 1 && (cell(last, "line_total") || cell(last, "unit_price"))) {
    if (SUBTOTAL_ROW.test(labelOf(last))) body.pop();
    else if (!has("invoice_total") && TOTAL_ROW.test(labelOf(last))) { if (!several) printedTotal = cell(last, "line_total") || cell(last, "unit_price"); body.pop(); }
  }
  const synth = (k: string) => (k === "description" || k === "quantity" || k === "unit_price") && !has(k) && (has("line_total") || (k === "description" && (has("vendor") || has("invoice_number"))));
  const keys = CSV_FIELDS.map((f) => f.key).filter((k) => has(k) || synth(k));
  if (printedTotal && !keys.includes("invoice_total")) keys.push("invoice_total");
  const out = [keys.join(",")];
  for (const r of body) out.push(keys.map((k) => {
    if (k === "description" && !has(k)) return quote(cell(r, "vendor") || cell(r, "invoice_number") || "Charge");
    if (k === "quantity" && !has(k)) return cell(r, "line_total") ? "1" : "";
    if (k === "unit_price" && !has(k)) return quote(cell(r, "line_total"));
    if (k === "invoice_total" && !has(k)) return r === body[0] ? quote(printedTotal) : "";
    return quote(cell(r, k));
  }).join(","));
  return out.join("\n");
}

/** Which of the fields that must be known are still unset. One amount per row is enough: quantity then defaults to 1. */
export function neededKeys(map: CsvMap): string[] {
  const has = (k: string) => map[k] !== null && map[k] !== undefined;
  const keys: string[] = [];
  if (!has("description") && !has("vendor") && !has("invoice_number")) keys.push("description");
  if (!has("unit_price") && !has("line_total")) keys.push("unit_price");
  if (!has("quantity") && has("unit_price") && !has("line_total")) keys.push("quantity");
  return keys;
}

/**
 * A sheet that lists many invoices, one row each (or several rows per invoice), becomes one CSV per invoice, grouped by invoice number
 * (or vendor and date when there are no numbers). A group whose amounts are all negative is a credit note: its amounts are made positive
 * and it is marked as one, so it is tracked rather than audited as a bill. A single-row invoice's amount is its total as printed.
 */
export function splitInvoices(csv: string): { label: string; csv: string }[] {
  const rows = splitCsv(csv, ",").filter((r) => r.some((c) => c.trim() !== ""));
  if (rows.length < 2) return [{ label: "", csv }];
  const head = rows[0], at = (k: string) => head.indexOf(k);
  const num = at("invoice_number"), ven = at("vendor"), date = at("invoice_date");
  const keyOf = (r: string[]) => num >= 0 && r[num]?.trim() ? `${(ven >= 0 ? r[ven] : "").trim().toLowerCase()}|${r[num].trim().toLowerCase()}` : ven >= 0 && r[ven]?.trim() ? `${r[ven].trim().toLowerCase()}|${date >= 0 ? r[date].trim() : ""}` : "";
  const groups = new Map<string, string[][]>();
  for (const r of rows.slice(1)) { const k = keyOf(r); groups.set(k, [...(groups.get(k) ?? []), r]); }
  const amountCols = ["line_total", "unit_price"].map(at).filter((i) => i >= 0);
  const hasTotalCol = at("invoice_total") >= 0;
  return [...groups.entries()].map(([k, g]) => {
    const amounts = g.flatMap((r) => amountCols.map((i) => r[i]?.trim() ?? "")).filter(Boolean);
    const negative = amounts.length > 0 && amounts.every((a) => /^\(.*\)$|^[-−]/.test(a) || a.endsWith("-"));
    const fix = (v: string) => { const a = negative ? toAmount(v) : null; return a === null ? v : a.replace(/^-/, ""); };
    let header = head, body = g.map((r) => r.map((c, i) => (negative && amountCols.includes(i) ? fix(c.trim()) : c)));
    if (negative) { header = [...header, "document_type"]; body = body.map((r) => [...r, "credit_note"]); }
    if (!hasTotalCol && g.length === 1 && at("line_total") >= 0 && body[0][at("line_total")]) { header = [...header, "invoice_total"]; body = body.map((r) => [...r, r[at("line_total")]]); }
    return { label: [g[0][num >= 0 ? num : ven]?.trim(), g[0][ven]?.trim()].filter(Boolean)[0] ?? k, csv: [header, ...body].map((r) => r.map(quote).join(",")).join("\n") };
  });
}

const sourceRows = (source: string) => {
  const content = source.replace(/^\uFEFF/, "");
  return splitCsv(content, detectDelimiter(content)).filter((r) => r.some((c) => c.trim() !== ""));
};

/** The mapped file with its slash dates, read in `order`, rewritten as year-month-day. */
export function datedText(a: Pick<CsvAnalysis, "source" | "headers">, map: CsvMap, columns: number[], order: DateOrder): string {
  const [head, ...body] = sourceRows(a.source);
  return applyCsvMapping(a.source, a.headers, [head, ...body.map((r) => r.map((c, i) => (columns.includes(i) ? slashDate(c, order) : c)))], map);
}

const ORDER_KEY = "overbill:csv-date-order";
/** The answer the user gave for this package's files before. A later file with a day above 12 still overrides it. */
export function readDateOrder(layout: string): DateOrder | null {
  try { const v = (safeJsonParse(localStorage.getItem(ORDER_KEY) ?? "{}") as Record<string, unknown>)[layout]; return v === "dmy" || v === "mdy" ? v : null; } catch { return null; }
}
export function rememberDateOrder(layout: string, order: DateOrder) {
  try { localStorage.setItem(ORDER_KEY, JSON.stringify({ ...(safeJsonParse(localStorage.getItem(ORDER_KEY) ?? "{}") as object), [layout]: order })); } catch { /* not remembered: asked again next time */ }
}

export function mappedText(a: CsvAnalysis, map: CsvMap): string {
  const rows = sourceRows(a.source);
  return applyCsvMapping(a.source, a.headers, rows, map);
}

export const missingRequired = (map: CsvMap) => neededKeys(map).map((k) => CSV_FIELDS.find((f) => f.key === k)!.label + (k === "description" ? " (or Vendor)" : k === "unit_price" ? " (or Line total)" : ""));
