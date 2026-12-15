import { D, type Decimal } from "../audit/money";
import { baseService } from "../domain/tariff-rules";
import type { Invoice, ISODate, RecoveryRecord } from "../types";
import { dayOf } from "../calendar-date";
import { billsByVendor, cents, dayDiff, fromCents, make, money, type ReconFinding } from "./common";

/* ───────────── late fees on disputed balances ───────────── */
const LATE = /\b(late (payment )?(fee|charge)s?|late-payment|penalt(y|ies)|overdue (fee|charge|interest)s?|default (interest|charge)s?|interest on arrears|reminder fees?|dunning|collection (cost|fee)s?|aanmaning(skosten)?|incasso\w*|herinneringskosten|boete|verzuimrente|wettelijke rente|mahngeb\w+|verzugs\w+)\b/i;
export const isLateFee = (description: string) => LATE.test(description);

export interface DisputeWindow { caseId: string; vendorId: string; invoiceId?: string; start: ISODate; end: ISODate | null }
const OPEN_BEFORE_DISPUTE = "flagged";
/** When a case counts as an active dispute: from the day it was disputed until it is recovered or dismissed. A case only flagged by Overbill is not a dispute yet. */
export function disputeWindows(recovery: RecoveryRecord[]): DisputeWindow[] {
  const out: DisputeWindow[] = [];
  for (const r of recovery) {
    if (r.source === "demo" || r.status === OPEN_BEFORE_DISPUTE || r.status === "dismissed") continue;   // a dismissed case is one you dropped, not a live dispute
    const ev = r.events ?? [];
    const first = ev.find((e) => e.kind === "disputed" || e.to === "disputed");
    const start = first ? (first.date ?? dayOf(first.at)) : r.createdAt;
    const closed = r.status === "recovered";
    const last = [...ev].reverse().find((e) => e.kind === "closed" || e.to === "recovered");
    out.push({ caseId: r.id, vendorId: r.vendorId, ...(r.invoiceId ? { invoiceId: r.invoiceId } : {}), start, end: closed ? (last ? (last.date ?? dayOf(last.at)) : r.updatedAt) : null });
  }
  return out;
}

/** A late fee, penalty or collection charge billed while the balance behind it is in dispute, or on a bill where you are holding a line. */
export function lateFeeInDispute(inv: Invoice, windows: DisputeWindow[]): ReconFinding[] {
  if (inv.isCredit || inv.extraction === "mock") return [];
  const out: ReconFinding[] = [];
  const held = inv.lineItems.filter((l) => l.kind === "item" && (l.action === "dispute" || l.action === "hold") && D(l.total).gt(0));
  for (const l of inv.lineItems) {
    if (!isLateFee(l.description) || D(l.total).lte(0)) continue;
    const win = windows.find((w) => w.vendorId === inv.vendorId && ((w.invoiceId && w.invoiceId === inv.id && (w.end === null || inv.date <= w.end)) || (inv.date >= w.start && (w.end === null || inv.date <= w.end))));
    const reason = win ? `a dispute with this vendor has been open since ${win.start}${win.end ? ` until ${win.end}` : ""}` : held.length ? `you are holding or disputing ${held.map((h) => `"${h.description}"`).join(", ")} on this bill` : null;
    if (!reason) continue;
    const c = cents(l.total);
    out.push(make(inv, { key: `${inv.id}:${l.id}`, kind: "late_fee_in_dispute", severity: "high", title: `Late fee while the balance is disputed: ${l.description}`,
      detail: `${money(fromCents(c), inv.currency)} was charged as "${l.description}", but ${reason}. Penalties on an amount you are disputing in good faith are usually contestable, and many providers must pause them.`,
      expected: "No late fee or interest while the dispute is open", actual: money(fromCents(c), inv.currency), amount: fromCents(c),
      evidence: [win ? `Case ${win.caseId}: dispute window ${win.start} to ${win.end ?? "open"}` : "Line marked hold or dispute", `Bill ${inv.number} dated ${inv.date}`], uncertainty: "The fee may be valid if it relates to an undisputed part of the balance or to a payment that was already late before the dispute." }));
  }
  return out;
}

/* ───────────── wash credits ───────────── */
interface Unit { qty: Decimal; total: Decimal; unit: Decimal }
const units = (inv: Invoice): Map<string, Unit> => {
  const m = new Map<string, Unit>();
  for (const l of inv.lineItems) {
    if (l.kind !== "item" || D(l.total).lte(0) || D(l.quantity).lte(0)) continue;
    const k = baseService(l.description); if (!k) continue;
    const u = m.get(k) ?? { qty: D(0), total: D(0), unit: D(0) };
    u.qty = u.qty.plus(D(l.quantity)); u.total = u.total.plus(D(l.total)); m.set(k, u);
  }
  for (const u of m.values()) u.unit = u.total.div(u.qty);
  return m;
};
/** Credit on one bill, in cents: negative lines or the stated discount (whichever is larger, so the same credit is not counted twice), plus credit notes dated around it. */
function creditOn(inv: Invoice, all: Invoice[]): number {
  const neg = inv.lineItems.reduce((a, l) => (D(l.total).lt(0) ? a + cents(D(l.total).abs()) : a), 0);
  const disc = cents(inv.discounts || "0");
  const peers = all.filter((b) => !b.isCredit && b.extraction !== "mock" && b.vendorId === inv.vendorId && b.currency === inv.currency);
  // Each credit note belongs to the one bill it sits closest to, so a single note is never counted as a credit on two bills.
  const owner = (c: Invoice) => peers.filter((b) => dayDiff(b.date, c.date) >= -3 && dayDiff(b.date, c.date) <= 14).sort((a, b) => Math.abs(dayDiff(a.date, c.date)) - Math.abs(dayDiff(b.date, c.date)) || a.date.localeCompare(b.date) || a.id.localeCompare(b.id))[0];
  const notes = all.filter((c) => c.isCredit && c.extraction !== "mock" && c.vendorId === inv.vendorId && c.currency === inv.currency && owner(c)?.id === inv.id).reduce((a, c) => a + cents(c.total), 0);
  return Math.max(neg, disc) + notes;
}

/**
 * A one-time credit that hides a permanent rate rise. On the bill where the unit price went up, a credit covers (about) the extra, so the total looks unchanged;
 * the next bill carries the higher rate again with no credit. Confirmed on that next bill, or reported as a warning while only the first bill exists.
 */
export function washCredits(invoices: Invoice[]): ReconFinding[] {
  const out: ReconFinding[] = [];
  for (const bills of billsByVendor(invoices).values()) {
    const U = bills.map(units);
    for (let i = 1; i < bills.length; i++) for (const [key, cur] of U[i]) {
      const prev = U[i - 1].get(key); if (!prev) continue;
      if (cur.unit.lte(prev.unit.times("1.01")) || cur.unit.minus(prev.unit).lt("0.005")) continue;
      const excess = cents(cur.unit.minus(prev.unit).times(cur.qty));
      const credit = creditOn(bills[i], invoices);
      if (excess < 100 || credit * 10 < excess * 8) continue;          // the credit must cover at least 80% of the rise
      const inv = bills[i], next = bills[i + 1], nu = next ? U[i + 1].get(key) : undefined;
      const pct = cur.unit.minus(prev.unit).div(prev.unit).times(100).toDecimalPlaces(1).toString();
      const base = `${key}: ${money(prev.unit.toFixed(4), inv.currency)} then ${money(cur.unit.toFixed(4), inv.currency)} a unit (+${pct}%), with a ${money(fromCents(credit), inv.currency)} credit on the same bill.`;
      if (next && nu) {
        if (nu.unit.lt(prev.unit.times("1.005")) ) continue;           // rate went back down: no hike left
        if (nu.unit.lt(cur.unit.times("0.99"))) continue;              // only partly kept
        if (creditOn(next, invoices) * 2 >= excess) continue;          // credit repeats: still being masked, not yet exposed
        const again = cents(nu.unit.minus(prev.unit).times(nu.qty));
        out.push(make(next, { key: `${next.id}:${key}`, kind: "wash_credit", severity: "high", title: `Credit hid a permanent rate rise: ${key}`,
          detail: `${base} The next bill keeps the higher rate and the credit is gone, so you now pay ${money(fromCents(again), inv.currency)} more per bill than before.`,
          expected: `${money(prev.unit.toFixed(4), inv.currency)} a unit`, actual: `${money(nu.unit.toFixed(4), inv.currency)} a unit`, amount: fromCents(again),
          evidence: [`Bill ${bills[i - 1].number} (${bills[i - 1].date}): ${prev.unit.toFixed(4)} a unit`, `Bill ${inv.number} (${inv.date}): ${cur.unit.toFixed(4)} a unit, credit ${fromCents(credit)}`, `Bill ${next.number} (${next.date}): ${nu.unit.toFixed(4)} a unit, no credit`],
          uncertainty: "The vendor may have announced the new rate in advance. Check for notice before disputing." }));
      } else if (!next) {
        out.push(make(inv, { key: `${inv.id}:${key}`, kind: "wash_credit", severity: "medium", title: `A credit may be hiding a rate rise: ${key}`,
          detail: `${base} When the credit ends, expect about ${money(fromCents(excess), inv.currency)} more per bill.`, expected: `${money(prev.unit.toFixed(4), inv.currency)} a unit`, actual: `${money(cur.unit.toFixed(4), inv.currency)} a unit`, amount: "0.00",
          evidence: [`Bill ${bills[i - 1].number}: ${prev.unit.toFixed(4)} a unit`, `Bill ${inv.number}: ${cur.unit.toFixed(4)} a unit and a ${fromCents(credit)} credit`], uncertainty: "It is only a warning until the next bill shows whether the higher rate stays." }));
      }
    }
  }
  return out;
}
