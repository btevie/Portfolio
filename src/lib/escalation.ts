import { humanDates } from "./format";
import { eventDay, FORMAL_NOTICE_DATE, formalNoticeOn, stillClaimed } from "./recovery";
import { daysBetween, parseISO } from "./audit/normalize";
import { formatMoney } from "./audit/money";
import type { ISODate, RecoveryRecord } from "./types";

/** Where an unresolved dispute can go next, by sector. Names only; Overbill never files anything for the user. */
export interface Body { name: string; url: string; note: string }

const BODIES: { match: RegExp; body: Body }[] = [
  { match: /zorg|health|ziekenhuis|tandarts|dental|apotheek|pharmac|huisarts|fysio|eigen risico|cz\b|vgz|zilveren kruis|menzis|ohra|a\.s\.r|asr\b|dsw|caresq/i, body: { name: "SKGZ (health insurance) or the Zorgverzekeringslijn", url: "https://www.skgz.nl", note: "For insurer disputes; an insurer must usually have rejected your complaint first." } },
  { match: /verzeker|insur|bank|ing\b|rabobank|abn|bunq|knab|hypotheek|mortgage|pensioen/i, body: { name: "KiFiD", url: "https://www.kifid.nl", note: "For banks, insurers and other financial firms that are KiFiD members." } },
  { match: /energie|energy|vattenfall|eneco|essent|greenchoice|budget energie|gas\b|stroom|electric|waterbedrijf|vitens|pwn/i, body: { name: "ConsuWijzer (ACM) and the Geschillencommissie Energie", url: "https://www.consuwijzer.nl", note: "ConsuWijzer gives free advice; the commission can rule if the supplier is a member." } },
  { match: /telecom|ziggo|kpn|odido|t-mobile|vodafone|tele2|simpel|ben\b|youfone|internet|mobiel|mobile/i, body: { name: "ConsuWijzer (ACM) and the Geschillencommissie Telecommunicatie", url: "https://www.consuwijzer.nl", note: "Check that the provider is affiliated with the commission." } },
];
const FALLBACK: Body = { name: "ConsuWijzer (ACM)", url: "https://www.consuwijzer.nl", note: "Free advice on consumer rights; it can point you to the right dispute body." };

export function bodyFor(vendorName: string, title = ""): Body {
  const hay = `${vendorName} ${title}`;
  return BODIES.find((b) => b.match.test(hay))?.body ?? FALLBACK;
}

export type Stage = "wait" | "ingebrekestelling" | "external" | "closed";
export interface Escalation {
  stage: Stage;
  daysSinceSent: number | null;
  headline: string;
  detail: string;
  /** A ready-to-edit letter for this stage, when one applies. */
  letter?: { subject: string; body: string };
  body?: Body;
}

/** Day 14 with no reply or fix: formal notice of default. Day 28: external dispute body. Dates come from the user's own record of when they contacted the vendor. */
export function escalationFor(r: RecoveryRecord, asOf: ISODate, sender = ""): Escalation | null {
  if (r.status === "recovered" || r.status === "dismissed") return { stage: "closed", daysSinceSent: null, headline: "Closed", detail: "Nothing to escalate." };
  const sent = [...(r.events ?? [])].filter((e) => e.kind === "disputed").map((e) => eventDay(e)).sort()[0];
  const sentMs = sent ? parseISO(sent) : null;
  const nowMs = parseISO(asOf);
  if (sentMs === null || nowMs === null) return null;
  const days = Math.max(0, daysBetween(sentMs, nowMs));
  const replied = (r.events ?? []).some((e) => e.kind === "vendor_response" && (eventDay(e)) >= sent);
  const { left: owed, returned } = stillClaimed(r);
  const amount = formatMoney(owed.toFixed(2), r.currency);
  const partly = returned.gt(0) ? ` (${formatMoney(returned.toFixed(2), r.currency)} of the ${formatMoney(r.amount, r.currency)} I claimed has already been returned)` : "";
  const sign = sender ? `\n\nKind regards,\n${sender}` : "\n\nKind regards";

  if (r.status === "credit_issued") return { stage: "wait", daysSinceSent: days, headline: "The vendor has promised a refund", detail: "No escalation needed. Record when the money arrives." };

  if (days >= 28) {
    const body = bodyFor(r.vendorName, r.title);
    return { stage: "external", daysSinceSent: days, body, headline: `Day ${days}: take it to ${body.name}`, detail: `${body.note} Send a formal notice first if you have not. Attach your messages and the vendor's replies.`,
      letter: { subject: `Complaint about ${r.vendorName}: ${r.title}`, body: `Dear ${body.name.split(" (")[0]},\n\nI am asking for your help with a dispute with ${r.vendorName}.\n\nWhat happened: ${r.title}. Amount still in dispute: ${amount}${partly}.\nI first contacted the company on ${humanDates(sent)} and sent a formal notice of default on ${humanDates(formalNoticeOn(r) ?? FORMAL_NOTICE_DATE)}. The matter is still not resolved.\n\nI enclose my correspondence and the invoice. Please tell me how to proceed.${sign}` } };
  }
  if (days >= 14 && !replied) {
    return { stage: "ingebrekestelling", daysSinceSent: days, headline: `Day ${days}: send a formal notice (ingebrekestelling)`, detail: "No reply recorded after 14 days. A formal notice sets a final deadline in writing and is usually required before an external body will take the case. Send it by email and keep proof.",
      letter: { subject: `Ingebrekestelling: ${r.title}`, body: `Dear ${r.vendorName},\n\nOn ${humanDates(sent)} I disputed a charge (${r.title}). The amount still owed to me is ${amount}${partly}. I have not received a satisfactory answer.\n\nI hereby formally put you in default (ingebrekestelling). Please correct or refund the amount within 14 days of this message. If you do not, I will escalate the matter to the competent dispute body and reserve all my rights, including claiming statutory interest and reasonable collection costs.${sign}` } };
  }
  return { stage: "wait", daysSinceSent: days, headline: replied ? "The vendor has replied" : `Day ${days}: give them time`, detail: replied ? "Read the reply and record it. Escalate only if it does not resolve the issue." : `A formal notice becomes available on day 14 (${14 - days} day${14 - days === 1 ? "" : "s"} to go).` };
}
