/**
 * Renewal and rate-lock alerts. Built on the contract dates the person entered (never guessed) and the one-month default notice.
 * Whole calendar days in UTC; the expected renewal cost is integer minor units from the last bill and the contract's uplift cap.
 */
import { contractCountdowns } from "./contract-end";
import { fromMinor, mulMinor, toMinor } from "./engine/minor";
import { D } from "./audit/money";
import type { Invoice, Vendor } from "./types";

/** Days before the cancel-by date at which an alert steps up. */
export const ALERT_STAGES = [60, 30, 14, 7, 1] as const;
export type AlertLevel = "early" | "soon" | "urgent" | "missed";
export type AlertKind = "renewal" | "rate_lock";

export interface RenewalAlert {
  vendorId: string; vendorName: string; kind: AlertKind; level: AlertLevel;
  /** Latest day to give notice. */
  cancelBy: string; cancelInDays: number;
  /** Day the contract renews or the locked rate ends. */
  ends: string; endsInDays: number;
  /** The stage crossed (60, 30, 14, 7, 1), or null for "missed". */
  stage: number | null;
  noticeEntered: boolean;
  /** Last bill, and what it becomes if the price rises by the contract's cap. Per currency, never summed. */
  lastBillMinor?: bigint; worstCaseMinor?: bigint; currency?: string; worstCase?: string;
  message: string;
}

const stageOf = (days: number): number | null => ALERT_STAGES.find((s) => days <= s && days > (ALERT_STAGES[ALERT_STAGES.indexOf(s) + 1] ?? -1)) ?? null;

export function renewalAlerts(vendors: Vendor[], invoices: Invoice[], now = Date.now(), horizonDays = 90): RenewalAlert[] {
  const byId = new Map(vendors.map((v) => [v.id, v]));
  const out: RenewalAlert[] = [];
  for (const c of contractCountdowns(vendors, now, 365, invoices)) {
    const v = byId.get(c.vendorId);
    if (!v || v.monitoring.notify === false) continue;
    const lock = Boolean(v.contract?.tariffs?.length || v.contract?.upliftCapPct !== undefined);
    const level: AlertLevel = c.cancelInDays < 0 ? "missed" : c.cancelInDays <= 14 ? "urgent" : c.cancelInDays <= 30 ? "soon" : "early";
    if (c.cancelInDays > horizonDays) continue;
    const stage = c.cancelInDays < 0 ? null : stageOf(c.cancelInDays);
    let money: Pick<RenewalAlert, "lastBillMinor" | "worstCaseMinor" | "currency" | "worstCase"> = {};
    if (c.lastBill) {
      const cap = v.contract?.upliftCapPct;
      const last = toMinor(c.lastBill.amount, c.lastBill.currency);
      const worst = cap !== undefined && D(cap).gt(0) ? mulMinor(c.lastBill.amount, D(cap).plus(100).div(100).toFixed(8), c.lastBill.currency) : last;
      money = { lastBillMinor: last, worstCaseMinor: worst, currency: c.lastBill.currency, worstCase: fromMinor(worst, c.lastBill.currency) };
    }
    const what = lock ? "rate lock ends" : "contract renews";
    const msg = level === "missed"
      ? `${c.vendorName}: the notice date (${c.cancelBy}) has passed and the ${what} on ${c.end}. Check your terms or ask them.`
      : `${c.vendorName}: ${c.cancelInDays === 0 ? "last day to give notice is today" : `${c.cancelInDays} day${c.cancelInDays === 1 ? "" : "s"} left to give notice`} (by ${c.cancelBy}); the ${what} on ${c.end}.`;
    out.push({ vendorId: c.vendorId, vendorName: c.vendorName, kind: lock ? "rate_lock" : "renewal", level, cancelBy: c.cancelBy, cancelInDays: c.cancelInDays, ends: c.end, endsInDays: c.daysLeft, stage, noticeEntered: c.noticeEntered, ...money,
      message: money.worstCase && money.worstCaseMinor !== money.lastBillMinor ? `${msg} At the price cap the next bill could be ${money.currency} ${money.worstCase}.` : msg });
  }
  return out.sort((a, b) => a.cancelInDays - b.cancelInDays || a.vendorName.localeCompare(b.vendorName));
}

/** Alerts that have stepped into a new stage since `seen` (vendorId → last stage shown), so each stage is raised once, not on every visit. */
export function newlyDue(alerts: RenewalAlert[], seen: Record<string, number | null | undefined>): RenewalAlert[] {
  return alerts.filter((a) => {
    const prev = seen[a.vendorId];
    if (prev === undefined) return true;
    if (a.stage === null) return prev !== null;
    return prev === null ? false : a.stage < prev;
  });
}
