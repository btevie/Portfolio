/** An absorbing Markov chain over the person's own dispute history: from each open stage, how often cases end paid and how long that takes. */
import { daysBetween, parseISO } from "../audit/normalize";
import { eventDay } from "../recovery";
import type { ISODate, RecoveryRecord, RecoveryStatus } from "../types";

export const OPEN_STAGES = ["flagged", "disputed", "vendor_responded", "credit_issued"] as const;
export type OpenStage = (typeof OPEN_STAGES)[number];
export const MIN_CLOSED = 5;
export interface StageOdds { stage: OpenStage; /** Times a case has moved on from this stage. */ moves: number; paid: number; /** Expected days from entering this stage until the case closes either way. */ days: number }

const closed = (s: RecoveryStatus) => s === "recovered" || s === "dismissed";

function moves(r: RecoveryRecord): { from: RecoveryStatus; to: RecoveryStatus; days: number }[] {
  const out: { from: RecoveryStatus; to: RecoveryStatus; days: number }[] = [];
  const events = r.events ?? [];
  let since: ISODate = r.createdAt.slice(0, 10);
  for (const e of events) {
    if (e.kind !== "status" || !e.from || !e.to) continue;
    // The status line carries no real-world date; the entry that caused it (saved at the same instant) does.
    const cause = events.find((x) => x.at === e.at && x.kind !== "status");
    const day = eventDay(cause ?? e);
    const a = parseISO(since), b = parseISO(day);
    out.push({ from: e.from, to: e.to, days: a === null || b === null ? 0 : Math.max(0, daysBetween(a, b)) });
    since = day;
  }
  return out;
}

export function caseChain(records: RecoveryRecord[]): { closed: number; stages: StageOdds[] } {
  const done = records.filter((r) => closed(r.status)).length;
  if (done < MIN_CLOSED) return { closed: done, stages: [] };
  const all = records.flatMap(moves);
  const rows = OPEN_STAGES.map((stage) => {
    const out = all.filter((m) => m.from === stage);
    return { stage, out, dwell: out.length ? out.reduce((a, m) => a + m.days, 0) / out.length : 0 };
  }).filter((r) => r.out.length);
  const paid = new Map<string, number>(), days = new Map<string, number>();
  for (let k = 0; k < 200; k++) for (const r of rows) {
    let p = 0, d = r.dwell;
    for (const m of r.out) {
      p += (m.to === "recovered" ? 1 : paid.get(m.to) ?? 0) / r.out.length;
      d += (days.get(m.to) ?? 0) / r.out.length;
    }
    paid.set(r.stage, p);
    days.set(r.stage, d);
  }
  return { closed: done, stages: rows.map((r) => ({ stage: r.stage, moves: r.out.length, paid: Math.round(paid.get(r.stage)! * 1e4) / 1e4, days: Math.round(days.get(r.stage)!) })) };
}
