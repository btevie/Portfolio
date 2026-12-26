import { D, Decimal, formatMoney, round2 } from "./audit/money";
import { daysBetween, normalizeDescription, parseISO } from "./audit/normalize";
import { escalationFor } from "./escalation";
import { caseFigures, eventDay } from "./recovery";
import type { ISODate, Invoice, RecoveryRecord } from "./types";

export type DisputeOutcome = "pending" | "partial" | "rejected" | "settled";
export const OUTCOME_LABEL: Record<DisputeOutcome, string> = { pending: "Pending", partial: "Partial offer", rejected: "Rejected / No response", settled: "Settled" };
/** Days of silence after you contacted the vendor before "no response" is the honest word for it. */
export const QUIET_DAYS = 14;

/** Where a case stands with the vendor, read only from what the person recorded. Null when no dispute is under way (not contacted yet, or dismissed). */
export function disputeOutcome(r: RecoveryRecord, asOf: ISODate, quietDays = QUIET_DAYS): DisputeOutcome | null {
  if (r.status === "dismissed") return null;
  const f = caseFigures(r);
  const events = r.events ?? [];
  const contacts = events.filter((e) => e.kind === "disputed").map(eventDay).sort();
  if (r.status === "recovered" || (f.promised !== null && f.promised.gte(f.claimed)) || (f.resolved.gt(0) && f.resolved.gte(f.claimed))) return "settled";
  const offered = offerOf(r);
  if (offered !== null && offered.lt(f.claimed)) return "partial";
  if (f.resolved.gt(0) && f.outstanding.lte(0)) return "partial"; // the vendor finished paying a smaller amount than claimed
  if (!contacts.length && !events.some((e) => e.kind === "vendor_response" || e.kind === "counter_offer")) return null;
  const answers = events.filter((e) => e.kind === "vendor_response" || e.kind === "counter_offer" || e.kind === "credit_issued");
  const last = answers.sort((a, b) => eventDay(a).localeCompare(eventDay(b)) || a.at.localeCompare(b.at)).pop();
  if (last?.kind === "vendor_response" && last.outcome === "rejected") return "rejected";
  const lastContact = contacts[contacts.length - 1];
  const t = lastContact ? parseISO(lastContact) : null, now = parseISO(asOf);
  const answeredSince = last !== undefined && (!lastContact || eventDay(last) >= lastContact);
  if (!answeredSince && t !== null && now !== null && daysBetween(t, now) >= quietDays) return "rejected";
  return "pending";
}

/** The vendor's latest figure: a promise if one was recorded, else the last counter-offer. */
function offerOf(r: RecoveryRecord): Decimal | null {
  const f = caseFigures(r);
  if (f.promised !== null) return f.promised;
  const c = [...(r.events ?? [])].reverse().find((e) => e.kind === "counter_offer" && e.amount !== undefined);
  return c?.amount !== undefined ? D(c.amount) : null;
}

export interface OfferAnalysis {
  claimed: Decimal;
  offered: Decimal;
  /** Claim minus offer, never negative. */
  gap: Decimal;
  /** Offer as a percentage of the claim, to one decimal place, exact. */
  coversPct: string;
  /** Offer is above the claim: nothing to push for. */
  full: boolean;
}

/** A partial offer set against the full claim, to the cent. Null when the vendor has offered nothing. */
export function analyseOffer(r: RecoveryRecord): OfferAnalysis | null {
  const offered = offerOf(r);
  const claimed = D(r.amount);
  if (offered === null || claimed.lte(0)) return null;
  return { claimed, offered, gap: Decimal.max(claimed.minus(offered), 0), coversPct: offered.times(100).div(claimed).toDecimalPlaces(1, Decimal.ROUND_HALF_UP).toFixed(1), full: offered.gte(claimed) };
}

export interface EscalationDraft { stage: "chaser" | "counter" | "formal" | "none"; subject: string; body: string }

/** The next message to send, by where the vendor stands. Drafts only: Overbill sends nothing. */
export function nextEscalationDraft(r: RecoveryRecord, asOf: ISODate, sender = ""): EscalationDraft {
  const o = disputeOutcome(r, asOf);
  const sign = sender ? `\n\nKind regards,\n${sender}` : "\n\nKind regards";
  const m = (v: Decimal.Value) => formatMoney(D(v).toFixed(2), r.currency);
  if (o === null || o === "settled") return { stage: "none", subject: "", body: "" };
  if (o === "partial") {
    const a = analyseOffer(r);
    if (!a || a.full) return { stage: "none", subject: "", body: "" };
    return { stage: "counter", subject: `Re: ${r.title}: offer does not cover the claim`, body: `Hello ${r.vendorName} team,\n\nThank you for your offer of ${m(a.offered)}. My claim is ${m(a.claimed)} (${r.title}); the offer covers ${a.coversPct}% of it and leaves ${m(a.gap)} unexplained.\n\nPlease either credit the remaining ${m(a.gap)} or explain in writing, line by line, why it is not owed. Please reply within 7 days.${sign}` };
  }
  if (o === "rejected") {
    const esc = escalationFor(r, asOf, sender);
    if (esc?.letter) return { stage: "formal", subject: esc.letter.subject, body: esc.letter.body };
    return { stage: "formal", subject: `Formal notice: ${r.title}`, body: `Dear ${r.vendorName},\n\nI disputed ${m(r.amount)} (${r.title}) and have either had no answer or been refused without a reason I can check. Please give me, in writing within 14 days, the contract clause or calculation that makes this amount payable, or credit it.\n\nIf I do not hear back I will take this to the relevant dispute body.${sign}` };
  }
  return { stage: "chaser", subject: `Following up: ${r.title}`, body: `Hello ${r.vendorName} team,\n\nI wrote to you about ${m(r.amount)} (${r.title}) and have not yet had your answer. Could you confirm the status and when I can expect a decision?${sign}` };
}

// ---- Refund clawback watch ----

const REVERSAL = /\b(reversal|reversed|clawback|claw[- ]back|chargeback|credit (adjustment|recall|reversal|back)|refund (adjustment|reversal|recall)|recall of credit|correction of credit|terugboeking|creditnota (teruggedraaid|correctie)|teruggedraaid)\b/i;

export interface ClawbackFlag {
  recordId: string;
  vendorName: string;
  /** The later bill that shows the problem. */
  invoiceId: string;
  kind: "offset" | "missing";
  confidence: "high" | "medium";
  credited: string;
  /** Money at stake: the offset line, or the credit that never showed (capped at the bill). */
  amount: string;
  reason: string;
}

/** The credit the person recorded on a case, and the day it was recorded. Applied credits only: cash refunds do not show up on the next bill. */
function creditOf(r: RecoveryRecord): { amount: Decimal; date: ISODate; cash: Decimal } | null {
  const f = caseFigures(r);
  if (f.resolved.lte(0)) return null;
  const dated = (r.events ?? []).filter((e) => (e.kind === "applied" || e.kind === "received") && e.date).map((e) => e.date!).sort();
  const date = dated[dated.length - 1] ?? r.updatedAt;
  return { amount: f.applied, cash: f.received, date };
}

/**
 * Looks at the bills that came after a credit or refund on a case. Flags a later line that takes the money back (reversal wording, or a new line of
 * exactly the credited amount) and an applied credit that the next bill does not reflect. Judges only what is recorded; a credit note elsewhere clears "missing".
 */
export function refundClawbacks(state: { invoices: Invoice[]; recovery: RecoveryRecord[] }): ClawbackFlag[] {
  const out: ClawbackFlag[] = [];
  const tol = D("0.01");
  for (const r of state.recovery) {
    const c = creditOf(r);
    if (!c) continue;
    const paid = c.amount.plus(c.cash);
    const bills = state.invoices
      .filter((i) => !i.isCredit && i.vendorId === r.vendorId && i.currency === r.currency && i.id !== r.invoiceId && i.date >= c.date)
      .sort((a, b) => a.date.localeCompare(b.date) || a.createdAt - b.createdAt);
    const notes = state.invoices.filter((i) => i.isCredit && i.vendorId === r.vendorId && i.currency === r.currency && i.date >= c.date);
    const older = (inv: Invoice) => new Set(state.invoices.filter((o) => o.vendorId === inv.vendorId && !o.isCredit && o.date < inv.date).flatMap((o) => o.lineItems.map((l) => normalizeDescription(l.description))));
    let flagged = false;
    for (const b of bills.slice(0, 3)) {
      const seen = older(b);
      const hit = b.lineItems.find((l) => D(l.total).gt(0) && REVERSAL.test(l.description));
      const exact = hit ? null : b.lineItems.find((l) => D(l.total).minus(paid).abs().lte(tol) && !seen.has(normalizeDescription(l.description)));
      const line = hit ?? exact;
      if (line) {
        out.push({ recordId: r.id, vendorName: r.vendorName, invoiceId: b.id, kind: "offset", confidence: hit ? "high" : "medium", credited: round2(paid).toFixed(2), amount: round2(Decimal.min(D(line.total), paid)).toFixed(2),
          reason: hit ? `Bill ${b.number} has a line "${line.description}" (${formatMoney(line.total, b.currency)}) that reads as taking the credit back.` : `Bill ${b.number} has a new line "${line.description}" of exactly the ${formatMoney(paid.toFixed(2), b.currency)} you were credited.` });
        flagged = true; break;
      }
    }
    if (!flagged && c.amount.gt(0) && bills.length) {
      const next = bills[0];
      const shown = D(next.discounts);
      if (shown.plus(tol).lt(c.amount) && !notes.some((n) => D(n.total).plus(tol).gte(c.amount))) {
        out.push({ recordId: r.id, vendorName: r.vendorName, invoiceId: next.id, kind: "missing", confidence: "medium", credited: round2(c.amount).toFixed(2), amount: round2(Decimal.min(c.amount.minus(shown), D(next.total))).toFixed(2),
          reason: `You recorded ${formatMoney(c.amount.toFixed(2), next.currency)} credit on ${c.date}. Bill ${next.number}, the next one, shows ${formatMoney(shown.toFixed(2), next.currency)} in discounts and no credit note covers it.` });
      }
    }
  }
  return out.sort((a, b) => a.recordId.localeCompare(b.recordId) || a.invoiceId.localeCompare(b.invoiceId));
}
