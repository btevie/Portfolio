import { humanDates } from "./format";
import { formatMoney } from "./audit/money";
import { daysBetween, parseISO } from "./audit/normalize";
import { REFUND_WINDOW_DAYS } from "./direct-debit";
import { bodyFor } from "./escalation";
import { reviewCase } from "./parity/case-clock";
import { eventDay, FORMAL_NOTICE_DATE, formalNoticeOn, stillClaimed } from "./recovery";
import type { ISODate, Invoice, RecoveryRecord } from "./types";

/** Days since first contact at which the next rung opens. Suggested rhythm, not legal deadlines. */
export const FORMAL_DAY = 14, FINAL_DAY = 28;

export type AgingStage = "initial" | "formal_demand" | "chargeback_ombudsman";
export type AgingBand = "waiting" | "fresh" | "due" | "overdue" | "stale";
export type PayRail = "card" | "sepa_dd";

export const STAGE_LABEL: Record<AgingStage, string> = { initial: "Initial outreach", formal_demand: "Formal demand", chargeback_ombudsman: "Chargeback or ombudsman" };

export interface AgingTemplate {
  route: "initial" | "formal" | "chargeback" | "ombudsman";
  to: string;
  subject: string;
  body: string;
  notes: string[];
}

export interface Aging {
  /** Whole days since the first contact the person recorded, or null when none is recorded. */
  days: number | null;
  /** Whole days since the case was opened in Overbill. */
  openDays: number;
  sentOn: ISODate | null;
  replied: boolean;
  stage: AgingStage;
  band: AgingBand;
  badge: string;
  tone: "ok" | "warn" | "bad";
  /** Days until the next rung opens, or null on the last rung. */
  nextIn: number | null;
  template: AgingTemplate;
}

const railOf = (inv?: Invoice): PayRail | undefined => (inv?.payDetails?.method === "card" ? "card" : inv?.payDetails?.method === "direct_debit" ? "sepa_dd" : undefined);

export function disputeAging(r: RecoveryRecord, asOf: ISODate, opts: { invoice?: Invoice; sender?: string; rail?: PayRail } = {}): Aging | null {
  if (r.status === "recovered" || r.status === "dismissed") return null;
  const nowMs = parseISO(asOf);
  if (nowMs === null) return null;
  const events = r.events ?? [];
  const sentOn = reviewCase(r, asOf, opts.invoice).sentOn ?? null;
  const sentMs = sentOn ? parseISO(sentOn) : null;
  const days = sentMs === null ? null : Math.max(0, daysBetween(sentMs, nowMs));
  const openedMs = parseISO(r.createdAt.slice(0, 10));
  const openDays = openedMs === null ? 0 : Math.max(0, daysBetween(openedMs, nowMs));
  const replied = events.some((e) => (e.kind === "vendor_response" || e.kind === "counter_offer") && (!sentOn || eventDay(e) >= sentOn)) || r.status === "vendor_responded";
  const promised = r.status === "credit_issued";

  const stage: AgingStage = days !== null && days >= FINAL_DAY ? "chargeback_ombudsman" : days !== null && days >= FORMAL_DAY ? "formal_demand" : "initial";
  let band: AgingBand;
  if (promised) band = "waiting";
  else if (days === null) band = openDays >= 7 ? "due" : "fresh";
  else if (stage === "initial") band = days >= 7 ? "due" : "fresh";
  else if (stage === "formal_demand") band = days >= 21 ? "overdue" : "due";
  else band = days >= 56 ? "stale" : "overdue";
  const tone = band === "stale" || band === "overdue" ? "bad" : band === "due" ? "warn" : "ok";
  const nextIn = days === null || stage === "chargeback_ombudsman" ? null : (stage === "initial" ? FORMAL_DAY : FINAL_DAY) - days;
  const where = days === null ? `Not sent yet · open ${openDays} d` : `Day ${days} · ${STAGE_LABEL[stage]}`;
  const badge = promised ? `${where} · refund promised` : `${where}${replied ? " · replied" : ""}${band === "stale" ? " · overdue" : ""}`;
  return { days, openDays, sentOn, replied, stage, band, badge, tone, nextIn, template: templateFor(r, stage, sentOn, opts.invoice, opts.sender ?? "", opts.rail ?? railOf(opts.invoice), asOf) };
}

function templateFor(r: RecoveryRecord, stage: AgingStage, sentOn: ISODate | null, inv: Invoice | undefined, sender: string, rail: PayRail | undefined, asOf: ISODate): AgingTemplate {
  const { left: owed, returned } = stillClaimed(r);
  const amount = formatMoney(owed.toFixed(2), r.currency);
  const partly = returned.gt(0) ? ` (${formatMoney(returned.toFixed(2), r.currency)} of the ${formatMoney(r.amount, r.currency)} I claimed has already been returned)` : "";
  const sign = sender ? `\n\nKind regards,\n${sender}` : "\n\nKind regards";
  const ref = inv ? ` (invoice ${inv.number} dated ${humanDates(inv.date)})` : "";
  const first = sentOn ? humanDates(sentOn) : "[date of first message]";
  const notice = humanDates(formalNoticeOn(r) ?? FORMAL_NOTICE_DATE);
  if (stage === "initial") {
    return { route: "initial", to: r.vendorName, subject: `Please check ${inv ? `invoice ${inv.number}` : "a charge"}: ${r.title}`,
      body: `Hello ${r.vendorName} team,\n\nI checked my bill${ref} and found a possible error: ${r.title}. The amount at stake is ${amount}${partly}.\n\nPlease review it and send a corrected invoice or credit note, or explain the charge in writing.${sign}`,
      notes: ["Send by email and keep a copy. Record the date in the case so the clock starts."] };
  }
  if (stage === "formal_demand") {
    return { route: "formal", to: r.vendorName, subject: `Formal notice (ingebrekestelling): ${r.title}`,
      body: `Dear ${r.vendorName},\n\nOn ${first} I disputed a charge${ref}: ${r.title}. The amount still owed to me is ${amount}${partly}. I have not received a satisfactory answer.\n\nI hereby formally put you in default (ingebrekestelling). Please correct the invoice or refund the amount within 14 days of this message. If you do not, I will take the matter to my bank or the competent dispute body and reserve all my rights, including statutory interest and reasonable collection costs.${sign}`,
      notes: ["Set a firm 14-day deadline in the message.", "Attach the first message, the invoice and any reply."] };
  }
  const unpaid = Boolean(inv && inv.paymentStatus !== "paid" && !inv.paidOn);
  if (rail && !unpaid) {
    const sepa = rail === "sepa_dd";
    const paid = inv?.paidOn ?? null;
    const left = sepa && paid ? REFUND_WINDOW_DAYS - Math.max(0, daysBetween(parseISO(paid) ?? 0, parseISO(asOf) ?? 0)) : null;
    return { route: "chargeback", to: sepa ? "My bank (direct debit refund request)" : "My card issuer (chargeback request)",
      subject: `${sepa ? "Refund request for a direct debit" : "Chargeback request"}: ${r.vendorName}, ${amount}`,
      body: `Dear Sir or Madam,\n\nI dispute ${amount} of a payment to ${r.vendorName}${ref}${partly}. Reason: ${r.title}.\n\nI contacted the merchant on ${first} and sent a formal notice of default on ${notice}. The matter is still not resolved. I enclose the invoice and my correspondence.\n\nPlease ${sepa ? "refund the debit" : "start a chargeback"} for ${amount}.${sign}`,
      notes: [sepa ? `A SEPA Core debit can usually be refunded within ${REFUND_WINDOW_DAYS} days of the debit, no reason needed.${left !== null && left < 0 ? " That window looks closed for this payment, so ask for a dispute review instead." : ""}` : "Card issuers set their own dispute window; ask yours how long you have.", "Overbill does not send this. Check the wording with your bank."] };
  }
  const body = bodyFor(r.vendorName, r.title);
  return { route: "ombudsman", to: body.name, subject: `Complaint about ${r.vendorName}: ${r.title}`,
    body: `Dear ${body.name.split(" (")[0]},\n\nI am asking for your help with a dispute with ${r.vendorName}.\n\nWhat happened: ${r.title}. Amount still in dispute: ${amount}${ref}${partly}.\nI first contacted the company on ${first} and sent a formal notice of default on ${notice}. The matter is still not resolved.\n\nI enclose my correspondence and the invoice. Please tell me how to proceed.${sign}`,
    notes: [body.note, ...(rail && unpaid ? ["This bill is not marked as paid, so there is nothing for your bank to reverse. If you did pay it, mark it paid to get a bank letter."] : [])] };
}
