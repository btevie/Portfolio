import { daysBetween, normalizeVendor, parseISO } from "../audit/normalize";
import { effectiveClassification, isOpen, type Audits } from "../data/selectors";
import { isSimulated } from "../evidence";
import { emptyMedical, needsChecks, withDetected } from "../medical-tracking";
import type { AppState, Invoice } from "../types";

export type Lane = "hold" | "pay" | "chase";
export interface Priority { id: string; lane: Lane; score: number; label: string; reasons: string[]; href: string }

const PENALTY = /late (fee|charge|payment)|reminder (fee|cost)|collection|aanmaning|incasso|herinnering/i;
const SETTLED = new Set(["recovered", "credit_issued", "dismissed"]);

/** Ranks what to act on. The score is a transparent sum of urgency and risk points; amounts are not compared across currencies. */
export function prioritise(state: AppState, audits: Audits, asOf: string, now = Date.now()): Priority[] {
  const t = parseISO(asOf)!;
  const penaltyVendors = new Set(state.invoices.filter((i) => i.lineItems.some((l) => PENALTY.test(l.description))).map((i) => normalizeVendor(i.vendorName)));
  const out: Priority[] = [];
  const urgency = (i: Invoice, reasons: string[]) => {
    const due = parseISO(i.dueDate);
    if (due === null) { reasons.push("No readable due date"); return 20; }
    const days = daysBetween(t, due);
    if (days < 0) { reasons.push(`${-days} day${days === -1 ? "" : "s"} overdue`); return 60 + Math.min(30, -days); }
    reasons.push(days === 0 ? "Due today" : `Due in ${days} day${days === 1 ? "" : "s"}`);
    return Math.max(0, 50 - days * 3);
  };
  for (const i of state.invoices) {
    if (i.isCredit || i.paymentStatus === "paid" || isSimulated(i)) continue;
    const a = audits[i.id], reasons: string[] = [];
    let score = urgency(i, reasons);
    if (penaltyVendors.has(normalizeVendor(i.vendorName))) { score += 15; reasons.push("This vendor has charged late or collection fees"); }
    const open = a ? a.findings.filter((f) => isOpen(state, f, audits)) : [];
    const disputed = state.recovery.some((r) => r.invoiceId === i.id && !SETTLED.has(r.status));
    const medical = !!i.medical && needsChecks(withDetected(i, state.medicalBills?.[i.id] ?? emptyMedical()));
    if (disputed) reasons.push("Open dispute: do not pay the disputed part without checking");
    if (medical) reasons.push("Medical bill: insurer statement or itemised bill not yet checked");
    if (open.length) reasons.push(`${open.length} open finding${open.length === 1 ? "" : "s"}`);
    if (!a) reasons.push("Not checked yet");
    const hold = !a || disputed || medical || effectiveClassification(state, a, audits) !== "CLEAR";
    if (open.some((f) => f.classification === "LIKELY_ERROR")) score += 10;
    out.push({ id: i.id, lane: hold ? "hold" : "pay", score, label: `${i.vendorName} ${i.number}`.trim(), reasons, href: `/invoices/${i.id}` });
  }
  for (const r of state.recovery) {
    const since = Date.parse(r.updatedAt);
    if (r.status !== "disputed" || !Number.isFinite(since)) continue;
    const quiet = Math.floor((now - since) / 86_400_000);
    if (quiet < state.settings.reminders.replyAfterDays) continue;
    out.push({ id: r.id, lane: "chase", score: 40 + Math.min(50, quiet), label: `${r.vendorName}: ${r.title}`, reasons: [`No update for ${quiet} days`], href: "/disputes" });
  }
  return out.sort((a, b) => b.score - a.score || a.label.localeCompare(b.label));
}
