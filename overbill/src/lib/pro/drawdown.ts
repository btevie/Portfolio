/** Applying a retainer to bills, and the extra guards for credit-note applications: never more than the bill still owes, never twice. */
import { ledger } from "../engine/ledger";
import { fromMinor, toMinor } from "../engine/minor";
import { formatMoney } from "../audit/money";
import type { AppState, CreditEvent, Invoice } from "../types";
import { MAX_RETAINER_EVENTS, retainerPosition, type RetainerResult } from "./retainer";

type Ctx = { id: () => string; now: () => string; today: string };
export interface ApplyInput { invoiceId: string; amount: string; date: string; /** Evidence, and what tells one application from a repeat of it. */ reference: string; confirmed: boolean; note?: string }
const DEC = /^\d+(\.\d+)?$/;
const ZERO = BigInt(0);
const label = (i: Invoice) => `${i.vendorName} · ${i.number}`;

/** What a bill still owes after payments and every confirmed credit and retainer application, in its own currency. */
export function billOpen(state: Pick<AppState, "invoices" | "credits" | "retainers">, invoiceId: string): string | null {
  return ledger(state).get(invoiceId)?.open ?? null;
}

/** Shared checks for one application of money to a bill. Returns an error in plain words, or the exact minor-unit amount. */
function checkApplication(state: AppState, fund: { vendorId: string; currency: string; remaining: bigint }, input: ApplyInput, ctx: Ctx, bill: Invoice | undefined): { error: string } | { amount: bigint; bill: Invoice } {
  if (!input.confirmed) return { error: "Tick the box to confirm you checked this against the vendor's account or your statement." };
  const cur = fund.currency, text = input.amount.trim();
  if (!DEC.test(text)) return { error: "Enter the amount as a positive number." };
  const amount = toMinor(text, cur);
  if (amount <= ZERO) return { error: "Enter the amount as a positive number." };
  if (!bill || bill.isCredit) return { error: "Choose the bill this was applied to." };
  if (bill.vendorId !== fund.vendorId || bill.currency !== cur) return { error: "It can only be applied to a bill from the same vendor in the same currency." };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.date) || Number.isNaN(Date.parse(`${input.date}T00:00:00Z`))) return { error: "Enter the date it happened (YYYY-MM-DD)." };
  if (input.date > ctx.today) return { error: "That date is in the future. Only record something that has already happened." };
  const ref = input.reference.trim();
  if (!ref) return { error: "Add a reference as evidence, such as a statement number or the line on the vendor's invoice." };
  if (ref.length > 200 || (input.note ?? "").length > 1000) return { error: "That reference or note is too long." };
  if (amount > fund.remaining) return { error: `That is more than the ${fromMinor(fund.remaining, cur)} still unapplied.` };
  const open = billOpen(state, bill.id);
  if (open !== null && amount > toMinor(open, cur)) return { error: `${label(bill)} only has ${formatMoney(open, cur)} left to pay, so ${formatMoney(fromMinor(amount, cur), cur)} would apply more than it owes.` };
  return { amount, bill };
}

/** Draw part of a retainer down against a bill. Partial applications add up; the retainer's remaining balance stays exact. */
export function applyRetainer(state: AppState, retainerId: string, input: ApplyInput, ctx: Ctx): RetainerResult {
  const r = state.retainers?.find((x) => x.id === retainerId);
  if (!r) return { ok: false, error: "That retainer no longer exists." };
  if (r.events.length >= MAX_RETAINER_EVENTS) return { ok: false, error: "This retainer has the maximum number of entries." };
  const pos = retainerPosition(r, state.invoices);
  const ref = input.reference.trim().toLowerCase();
  if (pos.live.some((e) => e.kind === "applied" && e.invoiceId === input.invoiceId && (e.reference ?? "").trim().toLowerCase() === ref && ref !== "")) return { ok: false, error: "That application is already recorded (same bill, same reference). Use a different reference for a second part-payment." };
  const bill = state.invoices.find((i) => i.id === input.invoiceId);
  const c = checkApplication(state, { vendorId: r.vendorId, currency: r.currency, remaining: toMinor(pos.remaining, r.currency) }, input, ctx, bill);
  if ("error" in c) return { ok: false, error: c.error };
  const amt = fromMinor(c.amount, r.currency);
  const ev: CreditEvent = { id: ctx.id(), at: ctx.now(), kind: "applied", text: `Confirmed ${formatMoney(amt, r.currency)} of “${r.label}” applied to ${label(c.bill)}.${input.note?.trim() ? ` ${input.note.trim()}` : ""}`, amount: amt, date: input.date, reference: input.reference.trim(), invoiceId: c.bill.id, invoiceLabel: label(c.bill), confirmed: true };
  return { ok: true, state: { ...state, retainers: state.retainers!.map((x) => (x === r ? { ...x, events: [...x.events, ev] } : x)) } };
}

/** Put an application back. The original stays in the history, marked as reversed, and the money becomes available again. */
export function reverseRetainerApplication(state: AppState, retainerId: string, eventId: string, reason: string, ctx: Omit<Ctx, "today">): RetainerResult {
  const r = state.retainers?.find((x) => x.id === retainerId);
  if (!r) return { ok: false, error: "That retainer no longer exists." };
  if (r.events.length >= MAX_RETAINER_EVENTS) return { ok: false, error: "This retainer has the maximum number of entries." }; // a longer history would be cut on reload
  const target = retainerPosition(r, state.invoices).live.find((e) => e.id === eventId);
  if (!target) return { ok: false, error: "That entry can't be reversed (it may already have been)." };
  if (!reason.trim() || reason.length > 1000) return { ok: false, error: "Say why you are reversing it, in under 1000 characters." };
  const ev: CreditEvent = { id: ctx.id(), at: ctx.now(), kind: "reversed", reverses: eventId, text: `Reversed: ${reason.trim()}`, ...(target.amount ? { amount: target.amount } : {}) };
  return { ok: true, state: { ...state, retainers: state.retainers!.map((x) => (x === r ? { ...x, events: [...x.events, ev] } : x)) } };
}

/** A retainer's money paid back by the vendor. Counts against the balance like an application, to no bill. */
export function refundRetainer(state: AppState, retainerId: string, amount: string, date: string, reference: string, ctx: Ctx): RetainerResult {
  const r = state.retainers?.find((x) => x.id === retainerId);
  if (!r) return { ok: false, error: "That retainer no longer exists." };
  if (r.events.length >= MAX_RETAINER_EVENTS) return { ok: false, error: "This retainer has the maximum number of entries." };
  const pos = retainerPosition(r, state.invoices), cur = r.currency;
  if (!DEC.test(amount.trim()) || toMinor(amount, cur) <= ZERO) return { ok: false, error: "Enter the amount as a positive number." };
  if (toMinor(amount, cur) > toMinor(pos.remaining, cur)) return { ok: false, error: `That is more than the ${pos.remaining} still unapplied.` };
  if (!reference.trim()) return { ok: false, error: "Add a reference as evidence, such as the refund's transfer number." };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date > ctx.today) return { ok: false, error: "Enter the date it happened (YYYY-MM-DD), not in the future." };
  const amt = fromMinor(toMinor(amount, cur), cur);
  const ev: CreditEvent = { id: ctx.id(), at: ctx.now(), kind: "refunded", text: `Confirmed ${formatMoney(amt, cur)} of “${r.label}” paid back.`, amount: amt, date, reference: reference.trim().slice(0, 200), confirmed: true };
  return { ok: true, state: { ...state, retainers: state.retainers!.map((x) => (x === r ? { ...x, events: [...x.events, ev] } : x)) } };
}

/**
 * Extra checks for applying a credit NOTE to a bill, on top of the ones the credit tracker already has: the bill must still owe at least
 * that much (after payments, other credits and retainers), and the same bill and reference may not be recorded twice. Returns an error or null.
 */
export function guardCreditApplication(state: AppState, creditId: string, input: { appliedToId?: string; amount: string; reference: string }): string | null {
  const credit = state.invoices.find((i) => i.id === creditId && i.isCredit);
  const bill = state.invoices.find((i) => i.id === input.appliedToId);
  if (!credit || !bill) return null; // the tracker reports that itself
  const cur = credit.currency, amount = DEC.test(input.amount.trim()) ? toMinor(input.amount, cur) : ZERO;
  const ref = input.reference.trim().toLowerCase();
  const rec = state.credits.find((c) => c.creditId === creditId);
  const reversed = new Set((rec?.events ?? []).filter((e) => e.kind === "reversed").map((e) => e.reverses));
  if (ref && rec?.events.some((e) => e.kind === "applied" && !reversed.has(e.id) && e.invoiceId === bill.id && (e.reference ?? "").trim().toLowerCase() === ref)) return "That application is already recorded (same bill, same reference). Use a different reference for a second part-payment.";
  const open = billOpen(state, bill.id);
  if (open !== null && amount > toMinor(open, cur)) return `${label(bill)} only has ${formatMoney(open, cur)} left to pay, so that would apply more than it owes.`;
  return null;
}
