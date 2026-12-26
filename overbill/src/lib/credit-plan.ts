import { creditPosition } from "./credits";
import { fromMinor, toMinor } from "./engine/minor";
import type { AppState, Invoice } from "./types";

/** One slice of an unspent credit note taken off one bill. */
export interface CreditAllocation { creditId: string; creditNumber: string; invoiceId: string; amount: string }
export interface CreditPlan {
  allocations: CreditAllocation[];
  /** Amount still to pay per bill after the plan, minor units as text. Only bills that were offered. */
  net: Map<string, string>;
  /** Credit taken off per bill. */
  credit: Map<string, string>;
}

const ZERO = BigInt(0);
const min = (a: bigint, b: bigint) => (a < b ? a : b);

/**
 * Spends each unspent credit note on the open bills it can legally cover: same vendor, same currency, never a credit note.
 * A credit linked to a bill goes to that bill first; the rest goes to the earliest due date. Every amount is in minor units,
 * so the slices add up to exactly what was taken off, and no credit is used for more than its remaining balance.
 * Pure: it only plans. Nothing is recorded until the person confirms it.
 */
export function planCredits(state: Pick<AppState, "invoices" | "credits">, offered: { invoice: Invoice; due: string }[]): CreditPlan {
  const bills = offered.filter((b) => !b.invoice.isCredit); // a credit note is never a place to spend credit
  const open = new Map(bills.map((b) => [b.invoice.id, toMinor(b.due, b.invoice.currency)]));
  const order = [...bills].sort((a, b) => a.invoice.dueDate.localeCompare(b.invoice.dueDate) || a.invoice.id.localeCompare(b.invoice.id)).map((b) => b.invoice);
  const allocations: CreditAllocation[] = [], taken = new Map<string, bigint>();
  const credits = state.invoices.filter((i) => i.isCredit && i.extraction !== "mock").sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
  for (const credit of credits) {
    const pos = creditPosition(state, credit);
    let left = toMinor(pos.remaining.toFixed(2), credit.currency);
    if (left <= ZERO) continue;
    const candidates = order.filter((b) => b.vendorId === credit.vendorId && b.currency === credit.currency);
    const first = pos.related ? candidates.filter((b) => b.id === pos.related!.id) : [];
    for (const bill of [...first, ...candidates.filter((b) => !first.includes(b))]) {
      const room = open.get(bill.id) ?? ZERO;
      const use = min(room, left);
      if (use <= ZERO) continue;
      open.set(bill.id, room - use); left -= use;
      taken.set(bill.id, (taken.get(bill.id) ?? ZERO) + use);
      allocations.push({ creditId: credit.id, creditNumber: credit.number, invoiceId: bill.id, amount: fromMinor(use, bill.currency) });
      if (left <= ZERO) break;
    }
  }
  const cur = new Map(bills.map((b) => [b.invoice.id, b.invoice.currency]));
  return {
    allocations,
    net: new Map([...open].map(([id, v]) => [id, fromMinor(v, cur.get(id)!)])),
    credit: new Map([...taken].map(([id, v]) => [id, fromMinor(v, cur.get(id)!)])),
  };
}
