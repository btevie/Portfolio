import type { AppState } from "./types";
import { isDuplicateCopy } from "./audit/history";
import { owedBills } from "./data/selectors";
import { balanceDue } from "./bill-ops";
import { carriedOwed, plusCarried } from "./carried";
import { addDaysISO } from "./calendar-date";
import { parseISO } from "./audit/normalize";
import type { Invoice } from "./types";

/** RFC 5545 TEXT escaping. Every line break (CRLF, CR, LF, NEL, LS, PS) becomes \n and other control characters are dropped, so text from a document can never start a new property line. */
export const esc = (s: string) => s.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r\n|[\r\n\u0085\u2028\u2029]/g, "\\n").replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "");
/** UID values come from stored data: keep only safe characters. */
const uid = (s: string) => s.replace(/[^A-Za-z0-9._-]/g, "-").slice(0, 80);
const day = (iso: string) => iso.replace(/-/g, "");
/** RFC 5545 asks for lines of at most 75 octets; fold longer ones. */
const fold = (line: string) => (line.length <= 73 ? line : line.match(/.{1,73}/g)!.join("\r\n "));

/**
 * An .ics calendar of invoice due dates, so reminders work in the phone's own calendar even when Overbill is closed.
 * Only unpaid invoices with a valid due date are included. `stamp` is injectable for tests.
 */
export function dueDatesCalendar(invoices: Invoice[], flagged: Set<string>, stamp = new Date(), decisions: AppState["decisions"] = {}): string {
  const carried = carriedOwed(invoices);
  const dtstamp = stamp.toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z");
  // One reminder per bill actually owed: a re-sent copy must not remind you to pay twice.
  const events = owedBills(invoices, decisions).map((o) => o.bill)
    .filter((i) => parseISO(i.dueDate) !== null)
    .flatMap((i) => {
      const start = day(i.dueDate);
      const end = day(addDaysISO(i.dueDate, 1)!);
      const hold = flagged.has(i.id) || invoices.some((o) => flagged.has(o.id) && isDuplicateCopy(o, i));
      return [
        "BEGIN:VEVENT",
        `UID:${uid(i.id)}@overbill.local`,
        `DTSTAMP:${dtstamp}`,
        `DTSTART;VALUE=DATE:${start}`,
        `DTEND;VALUE=DATE:${end}`,
        fold(`SUMMARY:${esc(`${hold ? "Review before paying: " : "Pay "}${i.vendorName} ${i.number} (${plusCarried(balanceDue(i), carried, i.id)} ${i.currency})`)}`),
        fold(`DESCRIPTION:${esc(hold ? "Overbill flagged findings on this invoice. Review them before you pay." : "No issues detected by Overbill's checks. Not a guarantee.")}`),
        "BEGIN:VALARM", "ACTION:DISPLAY", "TRIGGER:-P2D", "DESCRIPTION:Invoice due in 2 days", "END:VALARM",
        "END:VEVENT",
      ];
    });
  return ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Overbill//Due dates//EN", "CALSCALE:GREGORIAN", ...events, "END:VCALENDAR"].join("\r\n") + "\r\n";
}

export interface CalendarDeadline { id: string; date: string; label: string; source: string; title: string }

/** An .ics file of dates the person entered (appeal windows, payment plans, notices), each with where it came from. */
export function deadlinesCalendar(items: CalendarDeadline[], stamp = new Date()): string {
  const dtstamp = stamp.toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z");
  const events = items.filter((d) => parseISO(d.date) !== null).flatMap((d) => [
    "BEGIN:VEVENT", `UID:${uid(d.id)}@overbill.local`, `DTSTAMP:${dtstamp}`, `DTSTART;VALUE=DATE:${day(d.date)}`,
    `DTEND;VALUE=DATE:${day(addDaysISO(d.date, 1)!)}`,
    fold(`SUMMARY:${esc(`${d.label}: ${d.title}`)}`),
    fold(`DESCRIPTION:${esc(`Source you gave: ${d.source}. Entered by you in Overbill; check it against the original letter.`)}`),
    "BEGIN:VALARM", "ACTION:DISPLAY", "TRIGGER:-P3D", "DESCRIPTION:Date coming up", "END:VALARM", "END:VEVENT",
  ]);
  return ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Overbill//Deadlines//EN", "CALSCALE:GREGORIAN", ...events, "END:VCALENDAR"].join("\r\n") + "\r\n";
}

/** A single all-day reminder `days` after `from`, for "did they reply or refund?". Nothing is sent anywhere. */
export function followUpCalendar(opts: { uid: string; title: string; description: string; from?: Date; days?: number; stamp?: Date }): string {
  const stamp = opts.stamp ?? new Date();
  const from = opts.from ?? stamp;
  const due = new Date(Date.UTC(from.getFullYear(), from.getMonth(), from.getDate() + (opts.days ?? 14)));
  const iso = (d: Date) => d.toISOString().slice(0, 10).replace(/-/g, "");
  const dtstamp = stamp.toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z");
  return [
    "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Overbill//Follow-up//EN", "CALSCALE:GREGORIAN",
    "BEGIN:VEVENT", `UID:${uid(opts.uid)}@overbill.local`, `DTSTAMP:${dtstamp}`,
    `DTSTART;VALUE=DATE:${iso(due)}`, `DTEND;VALUE=DATE:${iso(new Date(due.getTime() + 86_400_000))}`,
    fold(`SUMMARY:${esc(opts.title)}`), fold(`DESCRIPTION:${esc(opts.description)}`),
    "BEGIN:VALARM", "ACTION:DISPLAY", "TRIGGER:PT9H", fold(`DESCRIPTION:${esc(opts.title)}`), "END:VALARM",
    "END:VEVENT", "END:VCALENDAR",
  ].join("\r\n") + "\r\n";
}
