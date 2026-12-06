/**
 * Splits one credit note or refund across open bills or disputes from the same vendor and currency, in whole cents.
 * It only proposes: recording still needs the person's date, reference and confirmation, per the credit-note rules.
 */
import type { AppState, RecoveryRecord } from "./types";
import { D, Decimal, formatMoney, isValidDecimal } from "./audit/money";
import { creditPosition, recordSettlement, reverseSettlement, type CreditResult } from "./credits";
import { applyEvent, caseFigures, validateEvent, type EventInput } from "./recovery";

export type AllocationMode = "applied" | "refunded";
export interface AllocationTarget { key: string; invoiceId?: string; caseId?: string; label: string; capacity: string }
export interface AllocationLine extends AllocationTarget { amount: string }

const cents = (d: Decimal) => d.toDecimalPlaces(2, Decimal.ROUND_DOWN);
const openCase = (r: RecoveryRecord) => r.status !== "recovered" && r.status !== "dismissed" && caseFigures(r).outstanding.gt(0);

/** Where the money may go, best first: the linked bill, then disputed bills, then oldest due. Refunds go against open disputes. */
export function allocationTargets(state: AppState, creditId: string, mode: AllocationMode): AllocationTarget[] {
  const credit = state.invoices.find((i) => i.id === creditId && i.isCredit);
  if (!credit) return [];
  const cases = state.recovery.filter((r) => openCase(r) && r.vendorId === credit.vendorId && r.currency === credit.currency);
  if (mode === "refunded") {
    return cases.sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))
      .map((r) => ({ key: r.id, caseId: r.id, label: `Dispute: ${r.title}`, capacity: cents(caseFigures(r).outstanding).toFixed(2) }));
  }
  const already = new Map<string, Decimal>();
  for (const c of state.invoices.filter((i) => i.isCredit)) {
    for (const e of creditPosition(state, c).live) if (e.kind === "applied" && e.invoiceId) already.set(e.invoiceId, (already.get(e.invoiceId) ?? D(0)).plus(D(e.amount)));
  }
  const linked = creditPosition(state, credit).related?.id;
  return state.invoices
    .filter((i) => !i.isCredit && i.vendorId === credit.vendorId && i.currency === credit.currency && i.paymentStatus !== "paid")
    .map((i) => ({ i, open: cents(D(i.total).minus(D(i.paidAmount)).minus(already.get(i.id) ?? 0)), dispute: cases.find((r) => r.invoiceId === i.id) }))
    .filter((x) => x.open.gt(0))
    .sort((a, b) => Number(b.i.id === linked) - Number(a.i.id === linked) || Number(!!b.dispute) - Number(!!a.dispute) || a.i.dueDate.localeCompare(b.i.dueDate) || a.i.createdAt - b.i.createdAt)
    .map(({ i, open, dispute }) => ({ key: i.id, invoiceId: i.id, caseId: dispute?.id, label: `${i.number || "Bill"}${dispute ? " (disputed)" : ""}`, capacity: open.toFixed(2) }));
}

/** Fills targets in order until the money runs out. The lines always add up exactly; anything that does not fit is `left`. */
export function proposeAllocation(targets: AllocationTarget[], available: string): { lines: AllocationLine[]; left: string } {
  let rest = cents(Decimal.max(0, D(available)));
  const lines = targets.map((t) => {
    const amount = Decimal.min(rest, D(t.capacity));
    rest = rest.minus(amount);
    return { ...t, amount: amount.toFixed(2) };
  });
  return { lines, left: rest.toFixed(2) };
}

export interface AllocationInput { mode: AllocationMode; amounts: Record<string, string>; date: string; reference: string; confirmed: boolean }
type Ctx = { id: () => string; now: () => string; today: string };

/** All lines are recorded, or none. A disputed item also gets the matching entry on its case, up to what that case still expects. */
export function allocateCredit(state: AppState, creditId: string, input: AllocationInput, ctx: Ctx): CreditResult {
  const targets = new Map(allocationTargets(state, creditId, input.mode).map((t) => [t.key, t]));
  let next = state;
  let count = 0;
  for (const [key, raw] of Object.entries(input.amounts)) {
    const text = raw.trim();
    if (!text) continue;
    if (!isValidDecimal(text) || !/^\d+(\.\d{1,2})?$/.test(text)) return { ok: false, error: "Enter each amount as a positive number with at most two decimals." };
    const amount = D(text);
    if (amount.isZero()) continue;
    const t = targets.get(key);
    if (!t) return { ok: false, error: "One of those items is no longer open. Check the list again." };
    const credit = next.invoices.find((i) => i.id === creditId)!;
    if (amount.gt(D(t.capacity))) return { ok: false, error: `${t.label} only has ${formatMoney(t.capacity, credit.currency)} open.` };
    const r = recordSettlement(next, creditId, { kind: input.mode, amount: text, date: input.date, reference: input.reference, confirmed: input.confirmed, appliedToId: t.invoiceId, note: input.mode === "refunded" ? `Against ${t.label}.` : undefined }, ctx);
    if (!r.ok) return r;
    next = r.state;
    count++;
    const dispute = t.caseId ? next.recovery.find((c) => c.id === t.caseId) : undefined;
    if (dispute) {
      const share = Decimal.min(amount, cents(caseFigures(dispute).outstanding));
      if (share.gt(0)) {
        const event: EventInput = { kind: input.mode === "applied" ? "applied" : "received", date: input.date, amount: share.toFixed(2), reference: input.reference.trim().slice(0, 120), text: `From credit note ${credit.number}`.trim() };
        const error = validateEvent(dispute, event, ctx.today);
        if (error) return { ok: false, error };
        next = { ...next, recovery: next.recovery.map((c) => (c.id === dispute.id ? applyEvent(dispute, event, ctx.today) : c)) };
        // Remember which case took how much, so reversing this settlement can reverse exactly that.
        const link = { caseId: dispute.id, caseShare: share.toFixed(2) };
        next = { ...next, credits: next.credits.map((c) => (c.creditId === creditId ? { ...c, events: c.events.map((e, n) => (n === c.events.length - 1 ? { ...e, ...link } : e)) } : c)) };
      }
    }
  }
  return count ? { ok: true, state: next } : { ok: false, error: "Enter an amount for at least one item." };
}

/**
 * Reverses one settlement of a credit note. When that settlement also paid a dispute (recorded on the settlement itself), the share
 * the dispute took is taken back, so a dispute never keeps money from an allocation the person has rejected. Ordinary settlements
 * carry no such link and reverse exactly as before.
 */
export function reverseAllocation(state: AppState, creditId: string, eventId: string, reason: string, ctx: Parameters<typeof reverseSettlement>[4] & { today: string }): CreditResult {
  const credit = state.invoices.find((i) => i.id === creditId && i.isCredit);
  const settled = credit ? creditPosition(state, credit).live.find((e) => e.id === eventId) : undefined;
  const r = reverseSettlement(state, creditId, eventId, reason, ctx);
  if (!r.ok || !settled?.caseId || !settled.caseShare) return r;
  const hit = r.state.recovery.find((c) => c.id === settled.caseId);
  if (!hit) return r;
  const figures = caseFigures(hit), applied = settled.kind === "applied";
  const total = Decimal.max((applied ? figures.applied : figures.received).minus(D(settled.caseShare)), 0);
  const event: EventInput = { kind: "correct", field: applied ? "applied" : "received", amount: total.toFixed(2), text: `The credit note allocation was reversed: ${reason.trim()}`.slice(0, 1000) };
  if (validateEvent(hit, event, ctx.today)) return r;
  return { ok: true, state: { ...r.state, recovery: r.state.recovery.map((c) => (c.id === hit.id ? applyEvent(hit, event, ctx.today) : c)) } };
}
