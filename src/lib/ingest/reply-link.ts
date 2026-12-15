import { normalizeInvoiceNumber, normalizeVendor, parseISO } from "../audit/normalize";
import type { EventInput } from "../recovery";
import type { ISODate, Invoice, RecoveryRecord } from "../types";
import { dayOf } from "../calendar-date";

export interface Mail { subject: string; from: string; text: string; date?: string }
export interface ReplyMatch { record: RecoveryRecord; strong: boolean; why: string }

const REPLY = /^\s*(re|aw|antw|antwoord|fw|fwd)\s*:|\b(your (complaint|dispute|query|request)|uw (klacht|bezwaar|verzoek|bericht)|credit ?note|creditnota|refund|terugbetaling)\b/i;
const GENERIC = new Set(["energy", "energie", "services", "group", "cloud", "the", "company", "medical", "telecom", "software"]);

/** The invoice number standing on its own. A bare number must not be read out of an amount ("10.01") or the middle of a longer reference. */
export function mentions(text: string, number: string): boolean {
  const parts = number.match(/[A-Za-z]+|\d+/g);
  if (!parts || parts.join("").length < 4 || !/\d/.test(normalizeInvoiceNumber(number))) return false;
  // An all-digit number written without a dot is never matched across one: "10.01" is an amount, not invoice 10-01.
  const gap = parts.every((p) => /^\d+$/.test(p)) && !number.includes(".") ? "[-\\s/_#]{0,3}" : "[-\\s/._#]{0,3}";
  return new RegExp(`(?<![A-Za-z0-9]|\\d[.,])${parts.join(gap)}(?![A-Za-z0-9]|[.,]\\d)`, "i").test(text);
}

/**
 * Which open case an email answers. "Strong" needs reply wording, the vendor in the sender, and that case's invoice number in the message,
 * with exactly one such case. The sender line can be faked, so a match only ever adds a note to the timeline, never money.
 */
export function matchReply(mail: Mail, records: RecoveryRecord[], invoices: Invoice[]): ReplyMatch | null {
  const labelled = (k: string) => new RegExp(`^\\s*(${k})\\s*:\\s*\\S*\\d`, "im").test(mail.text);
  if (labelled("total|totaal|amount due") && labelled("invoice date|date|factuurdatum")) return null; // a bill written out in the message is read as a bill
  if (!REPLY.test(mail.subject) && !REPLY.test(mail.text.slice(0, 2000))) return null;
  const from = mail.from.toLowerCase().replace(/[^a-z0-9]+/g, " ");
  const hay = `${mail.subject} ${mail.text.slice(0, 20_000)}`;
  const found = records.filter((r) => r.status !== "dismissed" && r.status !== "recovered").flatMap((r) => {
    const tokens = normalizeVendor(r.vendorName).split(" ").filter((t) => t.length >= 4 && !GENERIC.has(t));
    if (!tokens.some((t) => ` ${from} `.includes(` ${t} `))) return [];
    const inv = invoices.find((i) => i.id === r.invoiceId);
    return [{ record: r, numbered: !!inv && mentions(hay, inv.number) }];
  });
  const numbered = found.filter((f) => f.numbered);
  if (numbered.length === 1) return { record: numbered[0].record, strong: true, why: "sender and invoice number match" };
  if (found.length === 1) return { record: found[0].record, strong: false, why: "only the sender matches" };
  return null;
}

export function replyEvent(mail: Mail, today: ISODate): EventInput {
  const parsed = mail.date ? new Date(mail.date) : null;
  const day = parsed && !Number.isNaN(parsed.getTime()) ? dayOf(parsed) : today;
  return { kind: "reply", date: parseISO(day) !== null && day <= today ? day : today, text: `Email "${mail.subject.slice(0, 150)}": ${mail.text.replace(/\s+/g, " ").trim()}`.slice(0, 1000).trim() };
}

export const alreadyRecorded = (r: RecoveryRecord, e: EventInput) => (r.events ?? []).some((x) => "text" in e && x.text === e.text);
