/**
 * Disputes that have been won on paper but not in money: the vendor promised a credit note or refund and it has not arrived.
 * Ages are whole days from the day the promise was recorded; amounts are integer minor units (decimal strings in, never floats).
 */
import { daysBetween, parseISO } from "./audit/normalize";
import { fromMinor, toMinor } from "./engine/minor";
import { caseFigures, eventDay } from "./recovery";
import type { ISODate, RecoveryRecord } from "./types";

/** Days after a promise at which a missing credit stops being normal and becomes worth a nudge, and then a hard chase. */
export const CREDIT_WAIT_NUDGE = 14, CREDIT_WAIT_CHASE = 30;

export interface CreditWait { id: string; vendorName: string; title: string; currency: string; promisedOn: ISODate; days: number; owedMinor: bigint; owed: string; band: "waiting" | "aging" | "overdue"; reference?: string }

export function creditWaits(records: readonly RecoveryRecord[], asOf: ISODate): CreditWait[] {
  const now = parseISO(asOf);
  if (now === null) return [];
  const out: CreditWait[] = [];
  for (const r of records) {
    if (r.status !== "credit_issued") continue; // a promise exists only here; "recovered" and "dismissed" are closed
    const owedMinor = toMinor(caseFigures(r).outstanding.toFixed(8), r.currency);
    if (owedMinor <= BigInt(0)) continue;
    const promise = [...(r.events ?? [])].reverse().find((e) => e.kind === "credit_issued");
    const promisedOn = promise ? eventDay(promise) : r.updatedAt.slice(0, 10);
    const p = parseISO(promisedOn);
    if (p === null || promisedOn > asOf) continue;
    const days = Math.max(0, daysBetween(p, now));
    out.push({ id: r.id, vendorName: r.vendorName, title: r.title, currency: r.currency, promisedOn, days, owedMinor, owed: fromMinor(owedMinor, r.currency), band: days >= CREDIT_WAIT_CHASE ? "overdue" : days >= CREDIT_WAIT_NUDGE ? "aging" : "waiting", ...(promise?.reference ? { reference: promise.reference } : {}) });
  }
  return out.sort((a, b) => b.days - a.days || a.id.localeCompare(b.id));
}
