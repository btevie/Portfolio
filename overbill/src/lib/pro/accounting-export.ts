/**
 * Accounting-ready exports: bills as Xero or QuickBooks Online import files, and every bill as balanced double-entry journal rows.
 * Amounts are exact minor units; a bill whose lines do not add up to its stated total is not quietly "fixed": the difference gets its own
 * labelled row so the journal still balances and the discrepancy stays visible.
 */
import { D } from "../audit/money";
import { isTaxInclusive } from "../audit/rules/util";
import { safeCsvRow } from "../csv-safe";
import { fromMinor, mulMinor, toMinor } from "../engine/minor";
import type { AppState, Invoice } from "../types";
import { allocate } from "./tax";

export type DateStyle = "iso" | "dmy" | "mdy";
export interface ExportOptions {
  dateStyle?: DateStyle;
  /** Account code or name per cost bucket (what the person coded bills as). */
  accounts?: Record<string, string>;
  /** Used for bills with no bucket. */
  defaultAccount?: string;
  payableAccount?: string;
  inputTaxAccount?: string;
  differenceAccount?: string;
  /** Tax type text per rate (percent as written on the line), e.g. {"21":"21% (VAT on Expenses)"}. */
  taxTypes?: Record<string, string>;
  /** Only bills dated within this period ("YYYY-MM"), or all when absent. */
  period?: string;
}
const ZERO = BigInt(0);
const date = (d: string, s: DateStyle) => (s === "iso" ? d : s === "dmy" ? `${d.slice(8)}/${d.slice(5, 7)}/${d.slice(0, 4)}` : `${d.slice(5, 7)}/${d.slice(8)}/${d.slice(0, 4)}`);

/** Real bills only: no sample data, no voided bills, no unreadable dates. Optionally one month. */
export function exportable(state: Pick<AppState, "invoices">, period?: string): Invoice[] {
  return state.invoices.filter((i) => i.source !== "demo" && i.extraction !== "mock" && !i.voided && /^\d{4}-\d{2}-\d{2}$/.test(i.date) && (!period || i.date.startsWith(period)))
    .sort((a, b) => a.date.localeCompare(b.date) || a.createdAt - b.createdAt);
}
const accountFor = (state: Pick<AppState, "ap">, inv: Invoice, o: ExportOptions) => { const b = state.ap?.coding?.[inv.id]?.bucket; return (b && o.accounts?.[b]) || b || o.defaultAccount || "Uncategorised expenses"; };
const taxType = (rate: string | undefined, o: ExportOptions) => { const r = rate?.trim(); if (!r) return ""; return o.taxTypes?.[r] ?? (D(r).isZero() ? "No tax" : `${r}% tax`); };

interface Split { desc: string; net: bigint; tax: bigint; rate?: string; qty: string; unit: string; /** True when quantity × unit price is exactly the net, so the original quantity and price can be written as they are. */ plain: boolean }
/** One bill's lines as net and tax in minor units. Discounts are spread over the lines, inclusive prices have their tax taken out, and nothing is left over. */
function splitLines(inv: Invoice): { lines: Split[]; gap: bigint; tax: bigint; total: bigint } {
  const cur = inv.currency, total = toMinor(inv.total, cur), tax = toMinor(inv.taxAmount, cur), disc = toMinor(inv.discounts, cur);
  const sign = inv.isCredit ? BigInt(-1) : BigInt(1);
  const rows = inv.lineItems.length ? inv.lineItems : [{ id: "x", description: "Invoice total", quantity: "1", unitPrice: inv.subtotal, total: inv.subtotal, kind: "item" as const }];
  const gross = rows.map((l) => toMinor(l.total, cur));
  const off = allocate(disc, gross.map((g) => (g > ZERO ? g : ZERO)));
  const inclusive = isTaxInclusive(inv, D("0.01"));
  const rateOf = (l: (typeof rows)[number]) => { try { const r = D(l.taxRate ?? inv.taxRate ?? "0"); return r.isFinite() && r.gt(0) ? r : D(0); } catch { return D(0); } };
  const bases = gross.map((g, i) => { const w = g - off[i]; return w > ZERO ? w : ZERO; });
  // Tax goes to the lines that carry a tax rate, in proportion to base × rate; a 0% line gets none. With no rates written, the bases decide.
  const byRate = bases.map((b, i) => BigInt(D(b.toString()).times(rateOf(rows[i])).times(1000).round().toFixed(0)));
  const taxShare = allocate(tax, byRate.some((w) => w > ZERO) ? byRate : bases);
  const lines = rows.map<Split>((l, i) => {
    const base = gross[i] - off[i], t = taxShare[i];
    const un = inclusive ? base - t : base;
    return { desc: l.description, net: un * sign, tax: t * sign, ...(l.taxRate ?? inv.taxRate ? { rate: l.taxRate ?? inv.taxRate } : {}), qty: l.quantity, unit: l.unitPrice, plain: un === mulMinor(l.quantity, l.unitPrice, cur) };
  });
  const sum = lines.reduce((a, l) => a + l.net + l.tax, ZERO);
  return { lines, gap: total * sign - sum, tax: tax * sign, total: total * sign };
}

const dollar = (n: bigint, cur: string) => fromMinor(n < ZERO ? -n : n, cur);

/** Xero bills import (Accounts → Bills → Import). One row per line; a credit note becomes negative quantities on its own bill. */
export function xeroBillsCsv(state: Pick<AppState, "invoices" | "ap">, o: ExportOptions = {}): { csv: string; bills: number; rows: number } {
  const bills = exportable(state, o.period), s = o.dateStyle ?? "dmy", out = [safeCsvRow(["*ContactName", "*InvoiceNumber", "Reference", "*InvoiceDate", "*DueDate", "*Description", "*Quantity", "*UnitAmount", "*AccountCode", "*TaxType", "TaxAmount", "Currency"])];
  for (const inv of bills) {
    const acct = accountFor(state, inv, o), { lines, gap } = splitLines(inv), neg = inv.isCredit ? "-" : "";
    lines.forEach((l) => out.push(safeCsvRow([inv.vendorName, inv.number, inv.isCredit ? "Credit note" : "", date(inv.date, s), date(inv.dueDate || inv.date, s), l.desc, l.plain ? `${neg}${l.qty}` : ((l.net < ZERO) ? "-1" : "1"), l.plain ? l.unit : dollar(l.net, inv.currency), acct, taxType(l.rate, o), dollar(l.tax, inv.currency) === "0.00" ? "" : `${l.tax < ZERO ? "-" : ""}${dollar(l.tax, inv.currency)}`, inv.currency])));
    if (gap !== ZERO) out.push(safeCsvRow([inv.vendorName, inv.number, inv.isCredit ? "Credit note" : "", date(inv.date, s), date(inv.dueDate || inv.date, s), "Difference between the lines and the stated total", "1", `${gap < ZERO ? "-" : ""}${dollar(gap, inv.currency)}`, o.differenceAccount ?? "Rounding and differences", "No tax", "", inv.currency]));
  }
  return { csv: out.join("\n"), bills: bills.length, rows: out.length - 1 };
}

/** QuickBooks Online bills import. One row per line with the bill-level fields repeated; amounts are signed (credits negative). */
export function quickbooksBillsCsv(state: Pick<AppState, "invoices" | "ap">, o: ExportOptions = {}): { csv: string; bills: number; rows: number } {
  const bills = exportable(state, o.period), s = o.dateStyle ?? "mdy", out = [safeCsvRow(["Bill No", "Vendor", "Bill Date", "Due Date", "Memo", "Account", "Line Description", "Line Amount", "Line Tax Code", "Line Tax Amount", "Currency"])];
  for (const inv of bills) {
    const acct = accountFor(state, inv, o), { lines, gap } = splitLines(inv), sg = (n: bigint) => `${n < ZERO ? "-" : ""}${dollar(n, inv.currency)}`;
    const head = [inv.number, inv.vendorName, date(inv.date, s), date(inv.dueDate || inv.date, s), inv.isCredit ? "Credit note" : ""];
    for (const l of lines) out.push(safeCsvRow([...head, acct, l.desc, sg(l.net), taxType(l.rate, o), sg(l.tax), inv.currency]));
    if (gap !== ZERO) out.push(safeCsvRow([...head, o.differenceAccount ?? "Rounding and differences", "Difference between the lines and the stated total", sg(gap), "", "0.00", inv.currency]));
  }
  return { csv: out.join("\n"), bills: bills.length, rows: out.length - 1 };
}

export interface JournalRow { date: string; ref: string; account: string; description: string; debit: string; credit: string; currency: string; vendor: string }
/**
 * Double-entry rows: debit the expense (per line) and input tax, credit accounts payable for the stated total. A credit note posts the
 * opposite way. Each bill's debits equal its credits exactly; `unbalancedBy` lists bills that needed a difference row to get there.
 */
export function journalRows(state: Pick<AppState, "invoices" | "ap">, o: ExportOptions = {}): { rows: JournalRow[]; bills: number; unbalancedBy: { invoiceId: string; number: string; currency: string; amount: string }[] } {
  const bills = exportable(state, o.period), rows: JournalRow[] = [], unbalancedBy: { invoiceId: string; number: string; currency: string; amount: string }[] = [];
  for (const inv of bills) {
    const cur = inv.currency, acct = accountFor(state, inv, o), { lines, gap, tax, total } = splitLines(inv);
    const base = { date: inv.date, ref: `BILL-${inv.number}`.slice(0, 60), currency: cur, vendor: inv.vendorName };
    const post = (account: string, description: string, amt: bigint) => { if (amt === ZERO) return; const dr = amt > ZERO; rows.push({ ...base, account, description, debit: dr ? fromMinor(amt, cur) : "", credit: dr ? "" : fromMinor(-amt, cur) }); };
    for (const l of lines) post(acct, l.desc, l.net);
    post(o.inputTaxAccount ?? "Input tax", `Tax on ${inv.number}`, tax);
    if (gap !== ZERO) { post(o.differenceAccount ?? "Rounding and differences", "Difference between the lines and the stated total", gap); unbalancedBy.push({ invoiceId: inv.id, number: inv.number, currency: cur, amount: fromMinor(gap, cur) }); }
    post(o.payableAccount ?? "Accounts payable", `${inv.vendorName} ${inv.number}`, -total);
  }
  return { rows, bills: bills.length, unbalancedBy };
}
export function journalCsv(state: Pick<AppState, "invoices" | "ap">, o: ExportOptions = {}) {
  const j = journalRows(state, o);
  return { ...j, csv: [safeCsvRow(["Date", "Reference", "Account", "Description", "Debit", "Credit", "Currency", "Vendor"]), ...j.rows.map((r) => safeCsvRow([r.date, r.ref, r.account, r.description, r.debit, r.credit, r.currency, r.vendor]))].join("\n") };
}
