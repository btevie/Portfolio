import { formatMoney } from "./audit/money";
import { fmtDate } from "./format";
import { daysBetween, parseISO } from "./audit/normalize";
import { toMinor, fromMinor } from "./engine/minor";
import { caseFigures } from "./recovery";
import type { AppState, Invoice, ISODate, RecoveryRecord } from "./types";

/**
 * When a new bill or notice arrives from a vendor you are already disputing with, say so on it: the earlier case is still open or unresolved,
 * and paying the new bill in full may undo the position. Only the person's own cases are read, and nothing is sent anywhere.
 */
const LIVE = new Set<RecoveryRecord["status"]>(["disputed", "vendor_responded", "credit_issued"]);

export interface PriorDispute {
  caseId: string; title: string; status: RecoveryRecord["status"]; currency: string;
  /** What was claimed, and what is still not back, as exact decimal strings in the case's own currency. */
  claimed: string; outstanding: string; since: ISODate; ageDays: number; onThisBill: boolean; overdue: boolean; text: string;
}

export function priorDisputes(state: Pick<AppState, "recovery">, inv: Pick<Invoice, "id" | "vendorId" | "vendorName">, today: ISODate): PriorDispute[] {
  const t = parseISO(today), name = inv.vendorName.trim().toLowerCase();
  const out: PriorDispute[] = [];
  for (const r of state.recovery) {
    if (!LIVE.has(r.status) || (r.vendorId !== inv.vendorId && r.vendorName.trim().toLowerCase() !== name)) continue;
    const f = caseFigures(r), cur = r.currency;
    const left = toMinor(f.outstanding.toFixed(8), cur);
    if (left <= BigInt(0)) continue; // everything promised has arrived: nothing unresolved
    const s = parseISO(r.createdAt), age = t !== null && s !== null ? Math.max(0, daysBetween(s, t)) : 0;
    const overdue = !!r.followUpDate && r.followUpDate < today;
    const onThisBill = r.invoiceId === inv.id;
    const claimed = fromMinor(toMinor(f.claimed.toFixed(8), cur), cur), outstanding = fromMinor(left, cur);
    out.push({ caseId: r.id, title: r.title, status: r.status, currency: cur, claimed, outstanding, since: r.createdAt, ageDays: age, onThisBill, overdue,
      text: `${onThisBill ? "This bill has" : "An earlier bill has"} an unresolved dispute from ${fmtDate(r.createdAt)}: "${r.title}", ${formatMoney(outstanding, cur)} still not back${overdue ? ` and its follow-up was due ${fmtDate(r.followUpDate!)}` : ""}. Mention it when you pay or reply.` });
  }
  return out.sort((a, b) => b.ageDays - a.ageDays || (a.caseId < b.caseId ? -1 : 1));
}
