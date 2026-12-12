import Papa from "papaparse";
import { D } from "./audit/money";
import { safeCsvRow } from "./csv-safe";
import { filterInvoices, type ExportFilter } from "./filtered-export";
import { matcher, maskText, privateTerms } from "./redact";
import type { AppState, RecoveryRecord } from "./types";

/**
 * One row per invoice line, for spreadsheet work and for coming back in again. Amounts appear twice: as the exact
 * decimal text, and as whole minor units (cents) so a sheet never has to round-trip through floating point.
 * The invoice total repeats on every row of its invoice so a pivot or filter keeps the context.
 */
export const LINE_HEADERS = [
  "invoice_id", "vendor", "invoice_number", "invoice_date", "due_date", "currency", "line_no", "line_id", "description", "kind",
  "quantity", "unit_price", "line_total", "line_total_minor", "tax_rate", "invoice_total", "invoice_total_minor",
  "payment_status", "dispute_status", "dispute_note",
] as const;

const exponentCache = new Map<string, number>();
/** Decimal places of a currency's minor unit (2 for EUR/USD, 0 for JPY, 3 for KWD). */
export function minorExponent(currency: string): number {
  const hit = exponentCache.get(currency);
  if (hit !== undefined) return hit;
  let e = 2;
  try { e = new Intl.NumberFormat("en", { style: "currency", currency }).resolvedOptions().maximumFractionDigits ?? 2; } catch { /* unknown code: cents */ }
  exponentCache.set(currency, e);
  return e;
}
/** Whole minor units as a digit string, or "" when the amount does not land on a whole minor unit (never rounded silently). */
export function toMinor(amount: string, currency: string): string {
  const d = D(amount);
  if (!d.isFinite()) return "";
  const scaled = d.times(D(10).pow(minorExponent(currency)));
  return scaled.isInteger() ? scaled.toFixed(0) : "";
}

function noteOf(r: RecoveryRecord): string {
  const last = [...(r.events ?? [])].reverse().find((e) => e.text.trim());
  return (last?.text ?? r.notes ?? "").replace(/\s+/g, " ").trim().slice(0, 300);
}

export function lineItemsCsv(s: AppState, f: ExportFilter): { text: string; rows: number; invoices: number } {
  const { invoices } = filterInvoices(s, f);
  const res = matcher(privateTerms(s));
  const hide = (v: string) => (f.redact ? maskText(v, res) : v);
  const lines = [safeCsvRow([...LINE_HEADERS])];
  let rows = 0;
  for (const i of invoices) {
    const cases = s.recovery.filter((r) => r.invoiceId === i.id);
    const status = cases.map((r) => r.status).join("; "), note = hide(cases.map(noteOf).filter(Boolean).join(" | "));
    const items = i.lineItems.length ? i.lineItems : [null];
    items.forEach((l, n) => {
      rows++;
      lines.push(safeCsvRow([
        i.id, hide(i.vendorName), f.redact && i.number ? "********" : i.number, i.date, i.dueDate, i.currency, l ? n + 1 : "", l?.id ?? "", hide(l?.description ?? ""), l?.kind ?? "",
        l?.quantity ?? "", l?.unitPrice ?? "", l?.total ?? "", l ? toMinor(l.total, i.currency) : "", l?.taxRate ?? "", i.total, toMinor(i.total, i.currency),
        i.paymentStatus, status, note,
      ]));
    });
  }
  return { text: lines.join("\n") + "\n", rows, invoices: invoices.length };
}

export interface SheetLine { lineId: string; description: string; kind: string; quantity: string; unitPrice: string; total: string; taxRate?: string }
export interface SheetInvoice { invoiceId: string; vendor: string; number: string; date: string; dueDate: string; currency: string; total: string; paymentStatus: string; disputeStatus: string; disputeNote: string; lines: SheetLine[] }
export interface SheetProblem { row: number; invoice: string; message: string }

const unquote = (v: string) => v.replace(/^'(?=[=+\-@|\t\r])/, ""); // the leading apostrophe added against spreadsheet formulas

/**
 * Reads a sheet written by `lineItemsCsv`, possibly edited in a spreadsheet. Nothing is changed or rounded: each problem
 * is reported with its row so it can be fixed in the sheet. A row is a problem when its minor-unit column disagrees with
 * its decimal column (one was edited and the other not), when a number is formatted rather than plain, or when rows of one
 * invoice disagree. Arithmetic on the bill itself is not checked here: a bill's own mistakes are what the audit is for.
 */
export function parseLineItemsCsv(text: string): { invoices: SheetInvoice[]; problems: SheetProblem[] } {
  const parsed = Papa.parse<Record<string, string>>(text.replace(/^﻿/, ""), { header: true, skipEmptyLines: "greedy", transformHeader: (h) => h.trim().toLowerCase() });
  const problems: SheetProblem[] = [];
  const byId = new Map<string, SheetInvoice>();
  const need = ["invoice_id", "currency", "line_total", "invoice_total"];
  const have = new Set(parsed.meta.fields ?? []);
  const missing = need.filter((h) => !have.has(h));
  if (missing.length) return { invoices: [], problems: [{ row: 1, invoice: "", message: `Missing column${missing.length === 1 ? "" : "s"}: ${missing.join(", ")}.` }] };
  parsed.data.forEach((raw, idx) => {
    const row = idx + 2, c = (k: string) => unquote((raw[k] ?? "").trim());
    const id = c("invoice_id"), cur = c("currency").toUpperCase();
    const bad = (message: string) => problems.push({ row, invoice: c("invoice_number") || id, message });
    if (!id) return bad("No invoice_id.");
    const inv = byId.get(id) ?? { invoiceId: id, vendor: c("vendor"), number: c("invoice_number"), date: c("invoice_date"), dueDate: c("due_date"), currency: cur, total: c("invoice_total"), paymentStatus: c("payment_status"), disputeStatus: c("dispute_status"), disputeNote: c("dispute_note"), lines: [] };
    if (byId.has(id) && (inv.currency !== cur || inv.total !== c("invoice_total"))) bad("Currency or invoice total differs from another row of the same invoice.");
    byId.set(id, inv);
    // The invoice total is checked on every row, including an invoice with no lines.
    const invTotal = c("invoice_total"), invMinor = c("invoice_total_minor");
    if (invTotal && !/^-?\d+(\.\d+)?$/.test(invTotal)) return bad(`invoice_total "${invTotal}" is not a plain number. Remove currency signs, spaces and thousands separators.`);
    if (invMinor && invTotal && invMinor !== toMinor(invTotal, cur)) bad(`invoice_total_minor ${invMinor} does not match invoice_total ${invTotal}.`);
    if (!c("line_total") && !c("description")) return; // an invoice with no lines
    const total = c("line_total"), qty = c("quantity"), unit = c("unit_price");
    for (const [name, v] of [["line_total", total], ["quantity", qty], ["unit_price", unit]] as const) {
      if (v && !/^-?\d+(\.\d+)?$/.test(v)) return bad(`${name} "${v}" is not a plain number. Remove currency signs, spaces and thousands separators.`);
    }
    const minor = c("line_total_minor");
    if (minor && total && minor !== toMinor(total, cur)) bad(`line_total_minor ${minor} does not match line_total ${total}.`);
    inv.lines.push({ lineId: c("line_id"), description: c("description"), kind: c("kind"), quantity: qty, unitPrice: unit, total, ...(c("tax_rate") ? { taxRate: c("tax_rate") } : {}) });
  });
  return { invoices: [...byId.values()], problems };
}

