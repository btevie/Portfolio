import { D, Decimal, formatMoney } from "./audit/money";
import { dayOf } from "./calendar-date";
import { fmtDate } from "./format";
import { caseFigures } from "./recovery";
import type { Currency, RecoveryRecord } from "./types";

/** A gap this long starts a new visit. Only times are stored, never an amount or a name. */
const VISIT_GAP = 30 * 60_000;
const KEY = "overbill:visit";

export function nextVisit(stored: string | null, now: number): { prev: number | null; last: number } {
  let v: { prev?: unknown; last?: unknown } = {};
  try { v = JSON.parse(stored ?? "{}") ?? {}; } catch { /* unreadable: treat as a first visit */ }
  const last = typeof v.last === "number" && v.last <= now ? v.last : null;
  const prev = typeof v.prev === "number" && v.prev <= now ? v.prev : null;
  return { prev: last !== null && now - last > VISIT_GAP ? last : prev, last: now };
}

/** When the visit before this one ended, or null on a first visit or when storage is blocked. */
export function previousVisit(now = Date.now()): number | null {
  try {
    const v = nextVisit(localStorage.getItem(KEY), now);
    localStorage.setItem(KEY, JSON.stringify(v));
    return v.prev;
  } catch { return null; }
}

/** Money recorded as back after `since`, per currency. Never more than the case says has come back, so a later correction counts. */
export function backSince(cases: RecoveryRecord[], since: number): { currency: Currency; amount: Decimal }[] {
  const out = new Map<Currency, Decimal>();
  for (const r of cases) {
    if (r.source === "demo") continue;
    const got = (r.events ?? []).filter((e) => (e.kind === "applied" || e.kind === "received") && e.amount && Date.parse(e.at) > since).reduce((a, e) => a.plus(D(e.amount!)), D(0));
    const amount = Decimal.min(got, caseFigures(r).resolved);
    if (amount.gt(0)) out.set(r.currency, (out.get(r.currency) ?? D(0)).plus(amount));
  }
  return [...out].map(([currency, amount]) => ({ currency, amount }));
}

const dayName = (at: number, now: number): string => {
  const then = dayOf(new Date(at).toISOString()), today = dayOf(new Date(now).toISOString());
  const days = Math.round((Date.parse(today) - Date.parse(then)) / 86_400_000);
  if (days <= 0) return "your last visit";
  if (days === 1) return "yesterday";
  return days < 7 ? new Date(at).toLocaleDateString("en-GB", { weekday: "long" }) : fmtDate(then);
};

/** "€42.00 came back since Tuesday", or null when nothing did. */
export function sinceLine(cases: RecoveryRecord[], since: number | null, now = Date.now()): string | null {
  if (since === null) return null;
  const back = backSince(cases, since);
  return back.length ? `${back.map((b) => formatMoney(b.amount.toFixed(2), b.currency)).join(" and ")} came back since ${dayName(since, now)}.` : null;
}
