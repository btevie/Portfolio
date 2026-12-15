/**
 * Prepaid retainers and deposits, drawn down across several partial applications to later bills. Exact minor units, never more than
 * what is left, never more than a bill still owes, and the same application can never be recorded twice.
 */
import { toMinor, fromMinor } from "../engine/minor";
import type { AppState, CreditEvent, Invoice, Retainer } from "../types";

const ZERO = BigInt(0);
const MAX_RETAINERS = 500;
export const MAX_RETAINER_EVENTS = 5_000;

export interface RetainerPosition {
  retainer: Retainer;
  total: string; applied: string; refunded: string; remaining: string;
  status: "unused" | "partial" | "used";
  /** Settlement events that have not been reversed, in the order they were recorded. */
  live: CreditEvent[];
}
const isSettlement = (e: CreditEvent) => e.kind === "applied" || e.kind === "refunded";

/** Where one retainer stands. Restored data is re-checked: an entry that would overdraw the retainer, or apply it to a bill of another vendor or currency, is ignored. */
export function retainerPosition(r: Retainer, invoices: readonly Invoice[]): RetainerPosition {
  const cur = r.currency, total = toMinor(r.amount, cur), byId = new Map(invoices.map((i) => [i.id, i]));
  const live = new Map<string, CreditEvent>(), keys = new Set<string>(), reversed = new Set<string>();
  let running = ZERO;
  for (const e of r.events) {
    if (isSettlement(e)) {
      const amt = e.amount ? toMinor(e.amount, cur) : ZERO;
      if (amt <= ZERO || running + amt > total || live.has(e.id)) continue;
      if (e.kind === "applied") {
        const bill = e.invoiceId ? byId.get(e.invoiceId) : undefined;
        if (bill && (bill.isCredit || bill.vendorId !== r.vendorId || bill.currency !== cur)) continue;
        const key = `${e.invoiceId ?? ""}|${(e.reference ?? "").trim().toLowerCase()}`;
        if (keys.has(key)) continue; // the same application twice
        keys.add(key);
      }
      live.set(e.id, e);
      running += amt;
    } else if (e.kind === "reversed" && e.reverses && !reversed.has(e.reverses)) {
      const t = live.get(e.reverses);
      if (!t) continue;
      live.delete(e.reverses); reversed.add(e.reverses);
      running -= toMinor(t.amount ?? "0", cur);
      if (t.kind === "applied") keys.delete(`${t.invoiceId ?? ""}|${(t.reference ?? "").trim().toLowerCase()}`);
    }
  }
  const evs = [...live.values()];
  const sum = (k: "applied" | "refunded") => evs.filter((e) => e.kind === k).reduce((a, e) => a + toMinor(e.amount ?? "0", cur), ZERO);
  const applied = sum("applied"), refunded = sum("refunded"), remaining = total - applied - refunded;
  return { retainer: r, total: fromMinor(total, cur), applied: fromMinor(applied, cur), refunded: fromMinor(refunded, cur), remaining: fromMinor(remaining > ZERO ? remaining : ZERO, cur), status: remaining <= ZERO && applied + refunded > ZERO ? "used" : applied + refunded > ZERO ? "partial" : "unused", live: evs };
}

/** Per bill: the retainer amounts applied to it (live entries only), in the retainer's currency. The ledger subtracts these from what is still owed. */
export function retainerApplications(state: { invoices: readonly Invoice[]; retainers?: readonly Retainer[] }): Map<string, { currency: string; amount: string }[]> {
  const out = new Map<string, { currency: string; amount: string }[]>();
  for (const r of state.retainers ?? []) {
    for (const e of retainerPosition(r, state.invoices).live) {
      if (e.kind !== "applied" || !e.invoiceId || !e.amount) continue;
      out.set(e.invoiceId, [...(out.get(e.invoiceId) ?? []), { currency: r.currency, amount: e.amount }]);
    }
  }
  return out;
}

export type RetainerResult = { ok: true; state: AppState } | { ok: false; error: string };
export interface RetainerInput { vendorId: string; currency: string; amount: string; receivedOn: string; label: string; reference?: string }
type Ctx = { id: () => string; now: () => string; today: string };
const DEC = /^\d+(\.\d+)?$/;
const isoOk = (d: string) => /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(`${d}T00:00:00Z`));

export function addRetainer(state: AppState, input: RetainerInput, ctx: Ctx): RetainerResult {
  const amount = input.amount.trim();
  if (!DEC.test(amount) || toMinor(amount, input.currency) <= ZERO) return { ok: false, error: "Enter the amount paid in as a positive number." };
  if (!state.vendors.some((v) => v.id === input.vendorId)) return { ok: false, error: "Choose the vendor this was paid to." };
  if (!isoOk(input.receivedOn) || input.receivedOn > ctx.today) return { ok: false, error: "Enter the day it was paid (YYYY-MM-DD), not in the future." };
  const label = input.label.trim().slice(0, 120);
  if (!label) return { ok: false, error: "Give it a short name, such as “Project retainer”." };
  if ((state.retainers?.length ?? 0) >= MAX_RETAINERS) return { ok: false, error: "That is the maximum number of retainers." };
  const r: Retainer = { id: `rt-${ctx.id()}`.slice(0, 80), vendorId: input.vendorId, currency: input.currency, amount: fromMinor(toMinor(amount, input.currency), input.currency), receivedOn: input.receivedOn, label, ...(input.reference?.trim() ? { reference: input.reference.trim().slice(0, 200) } : {}), events: [] };
  return { ok: true, state: { ...state, retainers: [...(state.retainers ?? []), r] } };
}
