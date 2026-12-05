import { daysBetween, parseISO } from "./audit/normalize";
import type { ISODate, RecoveryRecord } from "./types";

export type FollowUp = { tone: "overdue" | "today" | "upcoming"; days: number; date: ISODate };

/** Where a dispute's follow-up date stands. Closed cases and unreadable dates have none. */
export function followUpState(r: Pick<RecoveryRecord, "status" | "followUpDate">, asOf: ISODate): FollowUp | null {
  if (r.status === "recovered" || r.status === "dismissed" || !r.followUpDate) return null;
  const due = parseISO(r.followUpDate), now = parseISO(asOf);
  if (due === null || now === null) return null;
  const late = daysBetween(due, now);
  return { tone: late > 0 ? "overdue" : late === 0 ? "today" : "upcoming", days: Math.abs(late), date: r.followUpDate };
}
