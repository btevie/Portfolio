import { daysBetween, parseISO } from "./audit/normalize";
import { followUpState } from "./follow-up";
import { localDay } from "./recovery";
import type { AppState, Invoice, ISODate, RecoveryRecord } from "./types";

export const UPCOMING_DAYS = 14;
export interface Digest { overdue: RecoveryRecord[]; resolved: RecoveryRecord[]; upcoming: Invoice[] }

/** `since` is the day of the previous visit; without one, the last 14 days count as recent. */
export function buildDigest(state: Pick<AppState, "invoices" | "recovery">, since: ISODate | null, today: ISODate): Digest {
  const now = parseISO(today)!;
  const from = since ?? new Date(now - UPCOMING_DAYS * 86_400_000).toISOString().slice(0, 10);
  const overdue = state.recovery.filter((r) => followUpState(r, today)?.tone === "overdue").sort((a, b) => a.followUpDate!.localeCompare(b.followUpDate!));
  // When it was resolved, not when it was last edited: a note added later must not bring an old resolution back.
  const resolvedOn = (r: RecoveryRecord) => (r.events ?? []).filter((e) => e.kind === "status" && (e.to === "recovered" || e.to === "credit_issued" || e.to === "dismissed")).map((e) => localDay(e.at)).sort().pop() ?? localDay(r.updatedAt);
  const resolved = state.recovery.filter((r) => (r.status === "recovered" || r.status === "credit_issued" || r.status === "dismissed") && resolvedOn(r) >= from && resolvedOn(r) <= today).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const upcoming = state.invoices.filter((i) => {
    if (i.isCredit || i.paymentStatus === "paid") return false;
    const due = parseISO(i.dueDate);
    if (due === null) return false;
    const ahead = daysBetween(now, due);
    return ahead >= 0 && ahead <= UPCOMING_DAYS;
  }).sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  return { overdue, resolved, upcoming };
}

type Store = Pick<Storage, "getItem" | "setItem">;
/** Reads the previous visit once per tab session, then records today. Never throws. */
export function takeVisit(today: ISODate, lasting: Store, session: Store): ISODate | null {
  const ok = (v: string | null) => (v && parseISO(v) !== null ? v : null);
  try {
    const held = session.getItem("overbill:since");
    if (held !== null) return ok(held);
    const before = ok(lasting.getItem("overbill:last-visit"));
    session.setItem("overbill:since", before ?? "");
    lasting.setItem("overbill:last-visit", today);
    return before;
  } catch { return null; }
}
