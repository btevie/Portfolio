import { D, str2 } from "../audit/money";
import { parseISO } from "../audit/normalize";
import { balanceDue } from "../bill-ops";
import { isSimulated } from "../evidence";
import { isOpen, owedBills, type Audits } from "../data/selectors";
import { STATUS_LABEL } from "../format";
import type { AppState, AuditFinding, Invoice, ISODate } from "../types";
import { priorPeriodAdjustments, isVoided } from "../ledger/adjustments";
import { expectedBills, intervalWords } from "../expected-bills";
import { isRemittanceHeld, remittanceScan } from "./remittance-alerts";
import { vendorHref } from "../private-ref";

export type CloseItemId = "unreviewed" | "disputes" | "credits" | "uncoded" | "payee" | "overdue" | "adjustments" | "expected";
export interface CloseRow { id: string; label: string; detail: string; href: string }
export interface CloseItem { id: CloseItemId; title: string; hint: string; count: number; rows: CloseRow[]; done: boolean }
export interface CloseChecklist { period: string; items: CloseItem[]; openItems: number; ready: boolean; billsInPeriod: number }

export const isPeriod = (p: string): boolean => /^\d{4}-(0[1-9]|1[0-2])$/.test(p);
export const periodOf = (d: ISODate): string => d.slice(0, 7);
export function periodEnd(p: string): ISODate {
  const [y, m] = p.split("-").map(Number);
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
}
export function shiftPeriod(p: string, by: number): string {
  const [y, m] = p.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1 + by, 1)).toISOString().slice(0, 7);
}

const OPEN_CASE = new Set(["flagged", "disputed", "vendor_responded", "credit_issued"]);

/** What is still undone before a month can be closed. Pure: the same data always gives the same list. */
export function closeChecklist(state: AppState, audits: Audits, period: string, today: ISODate): CloseChecklist {
  const end = periodEnd(period);
  const bills = state.invoices.filter((i) => !i.isCredit && !isSimulated(i) && !i.voided);
  const inPeriod = bills.filter((i) => i.date.startsWith(period));
  const label = (i: Invoice) => `${i.vendorName} ${i.number}`;
  const openOf = (i: Invoice): AuditFinding[] => (audits[i.id]?.findings ?? []).filter((f) => isOpen(state, f, audits));

  const unreviewed = inPeriod.filter((i) => !audits[i.id] || openOf(i).length > 0);
  const disputes = state.recovery.filter((r) => OPEN_CASE.has(r.status) && String(r.createdAt).slice(0, 10) <= end);
  // A credit pointing at a voided bill is as unmatched as one pointing nowhere.
  const linkedLive = (id: string) => { const rel = state.credits.find((c) => c.creditId === id)?.relatedInvoiceId; const bill = rel ? state.invoices.find((x) => x.id === rel) : undefined; return !!bill && !isVoided(bill); };
  const credits = state.invoices.filter((i) => i.isCredit && i.date <= end && !isSimulated(i) && !linkedLive(i.id));
  const adjustments = priorPeriodAdjustments(state, period).items.filter((a) => a.on.startsWith(period)); // carried into the month the correction was made
  const uncoded = inPeriod.filter((i) => !state.ap?.coding?.[i.id]);
  const drift = remittanceScan(bills, state.vendors, state.ap, (i) => i.date.startsWith(period)); // earlier months still count as paid history
  const payee = inPeriod.filter((i) => isRemittanceHeld(drift[i.id]));
  const overdue = owedBills(bills, state.decisions).map((o) => o.bill).filter((i) => parseISO(i.dueDate) !== null && i.dueDate <= end && i.date <= end && i.dueDate < today);

  const expected = expectedBills(bills.filter((i) => i.date <= end), today < end ? today : end, { closeDate: end });
  const mk = (id: CloseItemId, title: string, hint: string, rows: CloseRow[]): CloseItem => ({ id, title, hint, count: rows.length, rows, done: rows.length === 0 });
  const items = [
    mk("unreviewed", "Unreviewed bills", "Bills with a finding you have not confirmed, dismissed or resolved.", unreviewed.map((i) => ({ id: i.id, label: label(i), detail: audits[i.id] ? `${openOf(i).length} open finding${openOf(i).length === 1 ? "" : "s"}` : "Not audited yet", href: `/invoices/${i.id}` }))),
    mk("disputes", "Open disputes", "Cases still waiting on the vendor. Not a blocker, but they belong in the close notes.", disputes.map((r) => ({ id: r.id, label: `${r.vendorName}: ${r.title}`, detail: `${str2(D(r.amount))} ${r.currency} · ${STATUS_LABEL[r.status]}`, href: `/disputes` }))),
    mk("credits", "Unmatched credits", "Credit notes not linked to a bill.", credits.map((i) => ({ id: i.id, label: label(i), detail: `${str2(D(i.total))} ${i.currency}`, href: `/invoices/${i.id}` }))),
    mk("uncoded", "Uncoded bills", "Bills with no bucket yet. Auto-code fills them from vendor history.", uncoded.map((i) => ({ id: i.id, label: label(i), detail: i.date, href: `/invoices/${i.id}` }))),
    mk("payee", "Payment details to verify", "Bills whose bank details differ from the confirmed ones.", payee.map((i) => ({ id: i.id, label: label(i), detail: drift[i.id].headline, href: `/invoices/${i.id}` }))),
    mk("overdue", "Unpaid and due by month end", "Bills past their due date at the end of the month that are still unpaid.", overdue.map((i) => ({ id: i.id, label: label(i), detail: `${balanceDue(i)} ${i.currency} due ${i.dueDate}`, href: `/invoices/${i.id}` }))),
    mk("adjustments", "Corrections to earlier months", "Bills voided or credited after their month was signed off. Those months stay as signed; carry the change into this one.", adjustments.map((a) => ({ id: `${a.invoiceId}:${a.kind}`, label: a.text, detail: `${a.amount} ${a.currency} · ${a.on}`, href: `/invoices/${a.invoiceId}` }))),
    mk("expected", "Bills that have not arrived", "Vendors that bill on a steady rhythm and have not sent this period's bill yet. Chase them or accrue it. Not a blocker.", expected.map((e) => ({ id: `${e.vendorId}:${e.currency}`, label: e.vendorName, detail: `${intervalWords(e.intervalDays)}; expected ${e.expectedOn}${e.state === "overdue" ? `, ${e.daysLate} days late` : ""}; last ${e.lastNumber} on ${e.lastDate}`, href: vendorHref(e.vendorId) }))),
  ];
  const openItems = items.reduce((a, i) => a + (i.id === "expected" ? 0 : i.count), 0); // a bill that has not arrived is a prompt, never a blocker
  return { period, items, openItems, ready: items.every((i) => i.id === "disputes" || i.id === "adjustments" || i.id === "expected" || i.done), billsInPeriod: inPeriod.length };
}
