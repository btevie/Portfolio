/**
 * One position per real bill, so every view that totals money owed counts it once.
 * Identity, in minor units: total = paid + credited + open.
 * Only credit the person confirmed as applied is subtracted. An issued or linked credit is not money yet.
 */
import { creditPosition } from "../credits";
import { dedupeCopies } from "../data/selectors";
import { isSimulated } from "../evidence";
import { retainerApplications } from "../pro/retainer";
import type { AppState, Invoice } from "../types";
import { retentionView } from "./retention";
import { fromMinor, toMinor } from "./minor";

export interface Position {
  total: string; paid: string; credited: string; open: string;
  /** Holdback still withheld under the contract. Not a billing difference and not due until it is released. */
  retained: string;
  /** What can be paid now: `open` less any retention still held back. Equal to `open` when nothing is held. */
  payableNow: string;
  /** The copy the amount is counted on: the first one received. */ countedOn: string; copies: number }

export function ledger(state: Pick<AppState, "invoices" | "credits"> & { retainers?: AppState["retainers"] }): Map<string, Position> {
  const applied = retainerApplications(state);
  for (const credit of state.invoices.filter((i) => i.isCredit && !isSimulated(i))) {
    for (const e of creditPosition(state, credit).live) {
      if (e.kind !== "applied" || !e.invoiceId || !e.amount) continue;
      applied.set(e.invoiceId, [...(applied.get(e.invoiceId) ?? []), { currency: credit.currency, amount: e.amount }]);
    }
  }
  // A voided bill is replaced or cancelled: it owes nothing, so a revised bill never counts beside the one it replaced.
  const bills = state.invoices.filter((i) => !i.isCredit && !isSimulated(i) && !i.voided);
  const byId = new Map(bills.map((i) => [i.id, i]));
  const out = new Map<string, Position>();
  const zero = BigInt(0), min = (a: bigint, b: bigint) => (a < b ? a : b), max = (a: bigint, b: bigint) => (a > b ? a : b);
  for (const { ids } of dedupeCopies(bills)) {
    const rep = byId.get(ids[0])!, cur = rep.currency;
    const copies = ids.map((id) => byId.get(id)!);
    const total = toMinor(rep.total, cur);
    // Copies describe one debt, so their part payments are not added together; the largest one stands.
    const paid = copies.some((c) => c.paymentStatus === "paid") ? total : min(total, copies.reduce((m, c) => max(m, toMinor(c.paidAmount ?? "0", cur)), zero));
    const credits = ids.flatMap((id) => applied.get(id) ?? []).filter((c) => c.currency === cur).reduce((t, c) => t + toMinor(c.amount, cur), zero);
    const credited = max(zero, min(total - paid, credits));
    const open = max(zero, total - paid - credited);
    // Retention: a gross total still owes the held part later, so it comes off what is payable now. A total that is already net of it does not.
    const held = rep.retention ? toMinor(retentionView(rep)!.outstanding, cur) : zero;
    const retained = rep.retention?.inTotal ? held : min(held, open);
    const payableNow = rep.retention?.inTotal ? open : max(zero, open - held);
    const position: Position = { total: fromMinor(total, cur), paid: fromMinor(paid, cur), credited: fromMinor(credited, cur), open: fromMinor(open, cur), retained: fromMinor(retained, cur), payableNow: fromMinor(payableNow, cur), countedOn: rep.id, copies: ids.length };
    for (const id of ids) out.set(id, position);
  }
  return out;
}

/** What this row adds to a total of money to pay: the amount payable now on the counted copy (held-back retention excluded), nothing on a re-sent one. */
export function dueOn(positions: Map<string, Position>, i: Pick<Invoice, "id">): string {
  const p = positions.get(i.id);
  return p && p.countedOn === i.id ? p.payableNow : "0";
}
