import { daysBetween, normalizeVendor, parseISO } from "../audit/normalize";
import { effectiveClassification, isOpen, type Audits } from "../data/selectors";
import { isSimulated } from "../evidence";
import { emptyMedical, needsChecks } from "../medical-tracking";
import type { AppState, Currency, Invoice } from "../types";

export type Lane = "hold" | "pay" | "chase";
export interface Priority { id: string; lane: Lane; score: number; label: string; reasons: string[]; href: string; urgent: boolean; highValue: boolean; amount: string; currency: Currency }

export const VALUE_POINTS = 15;
/** The amount at or above which an item is among the largest quarter of its own currency. Needs 4 items to mean anything. */
function highBar(items: { currency: Currency; amount: string }[]): (currency: Currency, amount: string) => boolean {
  const by = new Map<Currency, number[]>();
  for (const x of items) { const list = by.get(x.currency); if (list) list.push(Number(x.amount)); else by.set(x.currency, [Number(x.amount)]); }
  const bar = new Map([...by].filter(([, v]) => v.length >= 4).map(([c, v]) => [c, v.sort((a, b) => a - b)[Math.floor(v.length * 0.75)]]));
  return (c, amount) => bar.has(c) && Number(amount) >= bar.get(c)!;
}

const PENALTY = /late (fee|charge|payment)|reminder (fee|cost)|collection|aanmaning|incasso|herinnering/i;
const SETTLED = new Set(["recovered", "credit_issued", "dismissed"]);

/** Ranks what to act on. The score is a transparent sum of urgency and risk points; amounts are not compared across currencies. */
export function prioritise(state: AppState, audits: Audits, asOf: string, now = Date.now()): Priority[] {
  const t = parseISO(asOf)!;
  const penaltyVendors = new Set(state.invoices.filter((i) => i.lineItems.some((l) => PENALTY.test(l.description))).map((i) => normalizeVendor(i.vendorName)));
  const out: Priority[] = [];
  const disputedBills = new Set(state.recovery.filter((r) => !SETTLED.has(r.status)).map((r) => r.invoiceId));
  const payable = state.invoices.filter((i) => !i.isCredit && i.paymentStatus !== "paid" && !isSimulated(i));
  const bigBill = highBar(payable.map((i) => ({ currency: i.currency, amount: i.total })));
  const bigCase = highBar(state.recovery.filter((r) => !SETTLED.has(r.status)));
  const urgency = (i: Invoice, reasons: string[]) => {
    const due = parseISO(i.dueDate);
    if (due === null) { reasons.push("No readable due date"); return 20; }
    const days = daysBetween(t, due);
    if (days < 0) { reasons.push(`${-days} day${days === -1 ? "" : "s"} overdue`); return 60 + Math.min(30, -days); }
    reasons.push(days === 0 ? "Due today" : `Due in ${days} day${days === 1 ? "" : "s"}`);
    return Math.max(0, 50 - days * 3);
  };
  for (const i of payable) {
    const a = audits[i.id], reasons: string[] = [];
    let score = urgency(i, reasons);
    const due = parseISO(i.dueDate), urgent = due !== null && daysBetween(t, due) <= 3, highValue = bigBill(i.currency, i.total);
    if (highValue) { score += VALUE_POINTS; reasons.push(`Among your largest ${i.currency} bills`); }
    if (penaltyVendors.has(normalizeVendor(i.vendorName))) { score += 15; reasons.push("This vendor has charged late or collection fees"); }
    const open = a ? a.findings.filter((f) => isOpen(state, f, audits)) : [];
    const disputed = disputedBills.has(i.id);
    const medical = !!i.medical && needsChecks(state.medicalBills?.[i.id] ?? emptyMedical());
    if (disputed) reasons.push("Open dispute: do not pay the disputed part without checking");
    if (medical) reasons.push("Medical bill: insurer statement or itemised bill not yet checked");
    if (open.length) reasons.push(`${open.length} open finding${open.length === 1 ? "" : "s"}`);
    if (!a) reasons.push("Not checked yet");
    const hold = !a || disputed || medical || effectiveClassification(state, a, audits) !== "CLEAR";
    if (open.some((f) => f.classification === "LIKELY_ERROR")) score += 10;
    out.push({ id: i.id, lane: hold ? "hold" : "pay", score, label: `${i.vendorName} ${i.number}`.trim(), reasons, href: `/invoices/${i.id}`, urgent, highValue, amount: i.total, currency: i.currency });
  }
  for (const r of state.recovery) {
    if (SETTLED.has(r.status)) continue;
    const since = Date.parse(r.updatedAt), due = r.deadline ? parseISO(r.deadline.date) : null;
    const left = due === null ? null : daysBetween(t, due);
    const quiet = r.status === "disputed" && Number.isFinite(since) ? Math.floor((now - since) / 86_400_000) : -1;
    const silent = quiet >= 0 && quiet >= state.settings.reminders.replyAfterDays, closing = left !== null && left <= 7;
    if (!silent && !closing) continue;
    const reasons: string[] = [];
    let score = 0;
    if (closing) { score += left < 0 ? 90 : 80 - left * 3; reasons.push(left < 0 ? `Deadline passed ${-left} day${left === -1 ? "" : "s"} ago` : left === 0 ? "Deadline is today" : `Deadline in ${left} day${left === 1 ? "" : "s"}`); }
    if (silent) { score += closing ? 10 : 40 + Math.min(50, quiet); reasons.push(`No update for ${quiet} days`); }
    const highValue = bigCase(r.currency, r.amount);
    if (highValue) { score += VALUE_POINTS; reasons.push(`Among your largest ${r.currency} disputes`); }
    out.push({ id: r.id, lane: "chase", score, label: `${r.vendorName}: ${r.title}`, reasons, href: `/disputes?case=${encodeURIComponent(r.id)}`, urgent: closing, highValue, amount: r.amount, currency: r.currency });
  }
  // Equal points: the larger amount first, but only within one currency.
  return out.sort((a, b) => b.score - a.score || a.currency.localeCompare(b.currency) || Number(b.amount) - Number(a.amount) || a.label.localeCompare(b.label));
}
