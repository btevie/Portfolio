import { D, Decimal, str2 } from "../audit/money";
import { daysBetween, parseISO } from "../audit/normalize";
import { caseFigures, eventDay } from "../recovery";
import type { AuditFinding, ISODate, Invoice, RecoveryRecord } from "../types";

/** Overbill's suggested follow-up rhythm, matching the Day 14 / Day 28 letters. These are not legal deadlines. */
export const RESPONSE_DAYS = 14, ESCALATE_DAYS = 28;

export interface Clock { id: "response" | "escalation" | "followup" | "deadline"; label: string; date: ISODate; daysLeft: number; source: "suggested" | "yours" }
export interface Hold { disputed: string; payNow: string }
export interface EvidenceItem { label: string; ok: boolean }
export interface CaseReview { sentOn?: ISODate; clocks: Clock[]; hold: Hold | null; evidence: EvidenceItem[]; completeness: number; contradictions: string[] }

/** What is still claimed and not yet settled. A promise is not a settlement, so it does not shrink the amount held back. */
const unresolved = (r: RecoveryRecord) => { const f = caseFigures(r); return r.status === "dismissed" ? D(0) : Decimal.max(f.claimed.minus(f.resolved), 0); };

const add = (d: ISODate, n: number) => new Date(parseISO(d)! + n * 86_400_000).toISOString().slice(0, 10);

/** `others` are the other saved cases: open ones on the same bill hold part of it too. */
export function reviewCase(r: RecoveryRecord, asOf: ISODate, invoice?: Invoice, finding?: AuditFinding, others: RecoveryRecord[] = []): CaseReview {
  const events = r.events ?? [];
  const f = caseFigures(r);
  const closed = r.status === "recovered" || r.status === "dismissed";
  // The one-click "Mark as disputed" and "Vendor replied" buttons record a status entry, which counts too.
  const moved = (e: (typeof events)[number], to: string) => e.kind === "status" && e.to === to && e.text.startsWith("Status set to");
  const sentOn = events.filter((e) => e.kind === "disputed" || moved(e, "disputed")).map(eventDay).filter((d) => parseISO(d) !== null).sort()[0];
  const replied = events.some((e) => e.kind === "vendor_response" || e.kind === "counter_offer" || e.kind === "credit_issued" || e.kind === "applied" || e.kind === "received" || moved(e, "vendor_responded"));
  const clocks: Clock[] = [];
  const push = (id: Clock["id"], label: string, date: ISODate | undefined, source: Clock["source"]) => {
    if (date && parseISO(date) !== null) clocks.push({ id, label, date, source, daysLeft: Math.round((parseISO(date)! - parseISO(asOf)!) / 86_400_000) });
  };
  if (!closed) {
    // A reply stops the "reply expected" clock; an unresolved case still reaches the escalation date.
    if (sentOn && !replied) push("response", "Reply expected", add(sentOn, RESPONSE_DAYS), "suggested");
    if (sentOn) push("escalation", "Consider escalating", add(sentOn, ESCALATE_DAYS), "suggested");
    push("followup", "Your follow-up", r.followUpDate, "yours");
    push("deadline", r.deadline?.label ?? "Deadline", r.deadline?.date, "yours");
    clocks.sort((a, b) => a.date.localeCompare(b.date));
  }

  let hold: Hold | null = null;
  if (!closed && invoice && !invoice.isCredit && invoice.paymentStatus !== "paid" && invoice.currency === r.currency) {
    const unpaid = Decimal.max(D(invoice.total).minus(D(invoice.paidAmount ?? "0")), 0);
    const disputed = Decimal.min(unresolved(r), unpaid);
    const elsewhere = others.filter((o) => o.id !== r.id && o.invoiceId === invoice.id && o.currency === r.currency && o.status !== "recovered" && o.status !== "dismissed")
      .reduce((a, o) => a.plus(unresolved(o)), D(0));
    hold = { disputed: str2(disputed), payNow: str2(Decimal.max(unpaid.minus(disputed).minus(elsewhere), 0)) };
  }

  const evidence: EvidenceItem[] = [
    { label: "Bill linked to the case", ok: !!invoice },
    { label: "Finding with line evidence", ok: !!finding && finding.evidence.length > 0 },
    { label: "Date you contacted them recorded", ok: !!sentOn },
    { label: "Vendor reply recorded", ok: replied },
    // Only asked for once there is money to prove.
    ...(f.promised || f.resolved.gt(0) ? [{ label: "Reference for promised or received money", ok: events.some((e) => !!e.reference) }] : []),
  ];

  const contradictions: string[] = [];
  if (r.invoiceId && !invoice) contradictions.push("The linked bill is no longer saved.");
  if (invoice && r.findingId && !finding) contradictions.push("The bill no longer produces this finding. Check whether it was corrected.");
  if (invoice && invoice.currency !== r.currency) contradictions.push("The case and the bill use different currencies.");
  if (invoice && f.claimed.gt(D(invoice.total))) contradictions.push("The claim is larger than the whole bill.");
  if (finding && D(finding.amountAtRisk).gt(0) && !D(finding.amountAtRisk).eq(f.claimed)) contradictions.push(`The claim (${str2(f.claimed)}) differs from the amount the check now finds (${finding.amountAtRisk}).`);
  if (f.promised && f.resolved.gt(f.promised)) contradictions.push("More money is recorded as arrived than was promised.");
  if (f.promised && f.promised.gt(f.claimed)) contradictions.push("The promise is larger than the claim.");
  if (invoice?.paymentStatus === "paid" && !closed && f.resolved.isZero()) contradictions.push("The bill is marked paid, so nothing is being held; you would need a refund or credit.");
  if (r.status === "disputed" && !sentOn) contradictions.push("The case says disputed, but no contact date is recorded.");
  if (sentOn && invoice && parseISO(invoice.date) !== null && daysBetween(parseISO(invoice.date)!, parseISO(sentOn)!) < 0) contradictions.push("The contact date is earlier than the bill date.");

  return { sentOn, clocks, hold, evidence, completeness: Math.round((evidence.filter((e) => e.ok).length / evidence.length) * 100), contradictions };
}
