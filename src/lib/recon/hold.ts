import { D } from "../audit/money";
import { normalizeDescription } from "../audit/normalize";
import { caseFigures } from "../recovery";
import { realBills } from "../parity/bills";
import type { Invoice, ISODate, RecoveryRecord } from "../types";
import { dayOf } from "../calendar-date";
import { addDays, cents, dayDiff, fromCents, make, money, type ReconFinding } from "./common";

export const HOLD_DAYS = 90;
/** A rate you got rolled back (or credited), watched on every bill for 90 days afterwards. `agreedUnit` is the rate you should now pay; `highUnit` is the rate that was reversed. */
export interface RateHold { id: string; vendorId: string; vendorName: string; match: string; agreedUnit: string; highUnit?: string; currency: string; start: ISODate; caseId?: string; days?: number }

export interface HoldStatus { hold: RateHold; endsOn: ISODate; daysLeft: number; state: "waiting" | "watching" | "clear" | "empty" | "breached"; billsChecked: number; breaches: ReconFinding[] }

/** Day the vendor confirmed the rollback or credit: the first applied, received or credit event, else the last update. */
export function confirmedOn(r: RecoveryRecord): ISODate {
  const e = (r.events ?? []).find((x) => x.kind === "credit_issued" || x.kind === "applied" || x.kind === "received");
  return e ? (e.date ?? dayOf(e.at)) : r.updatedAt;
}
export const confirmedCases = (recovery: RecoveryRecord[]) => recovery.filter((r) => r.source !== "demo" && caseFigures(r).resolved.gt(0));

export function holdStatus(h: RateHold, invoices: Invoice[], today: ISODate): HoldStatus {
  const days = h.days ?? HOLD_DAYS, endsOn = addDays(h.start, days), key = normalizeDescription(h.match);
  const inWindow = realBills(invoices).filter((i) => i.vendorId === h.vendorId && i.currency === h.currency && i.date >= h.start && i.date <= endsOn);
  const breaches: ReconFinding[] = [];
  let checked = 0;
  for (const inv of inWindow) {
    const lines = key ? inv.lineItems.filter((l) => l.kind === "item" && D(l.total).gt(0) && D(l.quantity).gt(0) && normalizeDescription(l.description).includes(key)) : [];
    if (!lines.length) continue;
    checked++;
    const qty = lines.reduce((a, l) => a.plus(D(l.quantity)), D(0)), total = lines.reduce((a, l) => a.plus(D(l.total)), D(0)), unit = total.div(qty), agreed = D(h.agreedUnit);
    if (unit.minus(agreed).lte("0.005")) continue;
    const extra = cents(unit.minus(agreed).times(qty)); if (extra < 1) continue;
    const back = h.highUnit ? unit.gte(D(h.highUnit).minus("0.005")) : false;
    breaches.push(make(inv, { key: `${h.id}:${inv.id}`, kind: "rate_reapplied", severity: back ? "high" : "medium", title: back ? `Old higher rate is back: ${h.match}` : `Rate above the one you got back: ${h.match}`,
      detail: `You won ${money(h.agreedUnit, h.currency)} a unit on ${h.start}. This bill (${dayDiff(h.start, inv.date)} days later) works out at ${money(unit.toFixed(4).replace(/0+$/, "").replace(/\.$/, ""), h.currency)}, ${money(fromCents(extra), inv.currency)} too much on ${qty.toString()} units.${back ? " That is the rate that was reversed." : ""}`,
      expected: `${money(h.agreedUnit, h.currency)} a unit`, actual: `${unit.toFixed(4).replace(/0+$/, "").replace(/\.$/, "")} a unit`, amount: fromCents(extra), evidence: [`Rate hold from ${h.start} to ${endsOn}`, `Bill ${inv.number} dated ${inv.date}`, ...(h.highUnit ? [`Reversed rate: ${h.highUnit} a unit`] : [])], uncertainty: "A new, properly notified price after the hold would be a fresh change, not a re-application." }));
  }
  const daysLeft = Math.max(0, dayDiff(today, endsOn));
  return { hold: h, endsOn, daysLeft, billsChecked: checked, breaches, state: breaches.length ? "breached" : today > endsOn ? (checked ? "clear" : "empty") : checked ? "watching" : "waiting" };
}

/* ───────────── recovery snapshot ───────────── */
export interface SnapshotRow { currency: string; received: string; applied: string; resolved: string; outstanding: string; cases: number }
export interface RecoverySnapshot { rows: SnapshotRow[]; fee: "0.00"; feePct: 0; activeHolds: number; breaches: number; protectedUnits: number }
/** Exact cents recovered, per currency, never added across currencies. "Resolved" is cash received plus credit applied; promised-but-unpaid is "outstanding". Fee is always zero. */
export function recoverySnapshot(recovery: RecoveryRecord[], holds: HoldStatus[]): RecoverySnapshot {
  const by = new Map<string, { rec: number; app: number; out: number; n: number }>();
  for (const r of recovery) {
    if (r.source === "demo") continue;
    const f = caseFigures(r), a = by.get(r.currency) ?? { rec: 0, app: 0, out: 0, n: 0 };
    a.rec += cents(f.received); a.app += cents(f.applied); a.out += cents(f.outstanding); if (f.resolved.gt(0)) a.n++;
    by.set(r.currency, a);
  }
  const rows = [...by].map(([currency, a]) => ({ currency, received: fromCents(a.rec), applied: fromCents(a.app), resolved: fromCents(a.rec + a.app), outstanding: fromCents(a.out), cases: a.n })).filter((r) => r.cases > 0 || cents(r.outstanding) > 0).sort((x, y) => cents(y.resolved) - cents(x.resolved));
  return { rows, fee: "0.00", feePct: 0, activeHolds: holds.filter((h) => h.state === "watching" || h.state === "waiting").length, breaches: holds.reduce((a, h) => a + h.breaches.length, 0), protectedUnits: holds.length };
}
