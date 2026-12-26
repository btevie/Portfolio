import { parseISO } from "./audit/normalize";
import { formatMoney } from "./audit/money";
import type { Currency, Invoice, Vendor } from "./types";

const MONTHS: Record<string, number> = { jan: 1, januari: 1, january: 1, feb: 2, februari: 2, february: 2, mrt: 3, maart: 3, mar: 3, march: 3, apr: 4, april: 4, mei: 5, may: 5, jun: 6, juni: 6, june: 6, jul: 7, juli: 7, july: 7, aug: 8, augustus: 8, august: 8, sep: 9, sept: 9, september: 9, okt: 10, oct: 10, oktober: 10, october: 10, nov: 11, november: 11, dec: 12, december: 12 };
const iso = (y: number, m: number, d: number) => (m >= 1 && m <= 12 && d >= 1 && d <= 31 && y >= 2000 && y <= 2100 && new Date(Date.UTC(y, m - 1, d)).getUTCMonth() === m - 1 ? `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}` : null);

/** One written date: 15-12-2026, 15/12/26, 2026-12-15 or "15 december 2026". Dutch day-first; never guesses US order. */
export function parseWrittenDate(s: string): string | null {
  const t = s.trim().toLowerCase();
  let m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(t);
  if (m) return iso(+m[1], +m[2], +m[3]);
  m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2}|\d{4})$/.exec(t);
  if (m) return iso(m[3].length === 2 ? 2000 + +m[3] : +m[3], +m[2], +m[1]);
  m = /^(\d{1,2})\s+([a-z]{3,9})\.?\s+(\d{4})$/.exec(t);
  if (m && MONTHS[m[2]]) return iso(+m[3], MONTHS[m[2]], +m[1]);
  return null;
}

const DATE = String.raw`(\d{4}-\d{2}-\d{2}|\d{1,2}[-/.]\d{1,2}[-/.](?:\d{4}|\d{2})|\d{1,2}\s+[A-Za-z]{3,9}\.?\s+\d{4})`;
const LABELS = [
  String.raw`einddatum(?:\s+(?:van\s+(?:het|uw)\s+)?(?:contract|abonnement|overeenkomst))?`,
  String.raw`(?:contract|abonnement|overeenkomst)\s+(?:loopt|eindigt|verloopt)\s+(?:af\s+)?(?:op|per|tot)`,
  String.raw`(?:looptijd|contractduur)\s+(?:tot|t\/m|tot en met)`,
  String.raw`vaste\s+looptijd\s+(?:tot|t\/m)`,
  String.raw`contract\s+end\s+date`, String.raw`contract\s+(?:ends|expires)(?:\s+on)?`, String.raw`(?:minimum|initial)\s+term\s+(?:ends|until)`, String.raw`renewal\s+date`, String.raw`verlengingsdatum`,
];
const RE = new RegExp(`(?:${LABELS.join("|")})\\s*[:\\-]?\\s*${DATE}`, "i");

/** The contract end date a bill states, or undefined. Only the first labelled date counts; an unlabelled date is never taken. */
export function findContractEnd(text: string): string | undefined {
  const m = RE.exec(text);
  return m ? parseWrittenDate(m[1]) ?? undefined : undefined;
}

/** open: plenty of time to cancel. closing: the cancel-by date is within 14 days. passed: it has gone by. */
export type NoticePhase = "open" | "closing" | "passed";
export interface ContractCountdown {
  vendorId: string; vendorName: string; end: string; daysLeft: number; noticeDays: number; cancelBy: string; cancelInDays: number; urgent: boolean; message: string;
  phase: NoticePhase;
  /** The notice period was typed by the person (true) or is the one-month default (false). */
  noticeEntered: boolean;
  /** What the last bill from this vendor cost, in its own currency, as a guide to the renewal. Never summed across currencies. */
  lastBill?: { amount: string; currency: Currency; label: string };
}

const DAY = 86_400_000;
const fmt = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** One calendar month earlier, clamped to the end of a shorter month (31 March → 28 February), in UTC. */
function monthBefore(ms: number): number {
  const d = new Date(ms), y = d.getUTCFullYear(), m = d.getUTCMonth() - 1;
  const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return Date.UTC(y, m, Math.min(d.getUTCDate(), last));
}

/** Vendors whose contract ends within `horizonDays`, soonest cancel-by date first. Default notice: one month (the Dutch limit after tacit renewal). */
export function contractCountdowns(vendors: Vendor[], now = Date.now(), horizonDays = 120, invoices: Invoice[] = []): ContractCountdown[] {
  const today = Math.floor(now / DAY) * DAY;
  const out: ContractCountdown[] = [];
  for (const v of vendors) {
    const end = v.contract?.renewalDate ? parseISO(v.contract.renewalDate) : null;
    if (end === null) continue;
    const daysLeft = Math.round((end - today) / DAY);
    if (daysLeft < 0 || daysLeft > horizonDays) continue;
    // No notice period entered: the Dutch default is one calendar month. An entered number of days is taken literally.
    const entered = v.contract?.noticeDays;
    const cancelBy = entered === undefined ? monthBefore(end) : end - entered * DAY;
    const noticeDays = entered ?? Math.round((end - cancelBy) / DAY);
    const cancelInDays = Math.round((cancelBy - today) / DAY);
    const when = fmt(cancelBy);
    const message = cancelInDays >= 0
      ? `${v.name} contract ends in ${daysLeft} day${daysLeft === 1 ? "" : "s"}. Cancel before ${when} to avoid auto-renewal.`
      : `${v.name} contract ends in ${daysLeft} day${daysLeft === 1 ? "" : "s"}. The usual notice date (${when}) has passed: check your terms or ask them.`;
    const last = invoices.filter((i) => i.vendorId === v.id && !i.isCredit).sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : b.createdAt - a.createdAt))[0];
    out.push({
      vendorId: v.id, vendorName: v.name, end: fmt(end), daysLeft, noticeDays, cancelBy: when, cancelInDays, urgent: cancelInDays <= 14, message,
      phase: cancelInDays < 0 ? "passed" : cancelInDays <= 14 ? "closing" : "open", noticeEntered: entered !== undefined,
      ...(last ? { lastBill: { amount: last.total, currency: last.currency, label: `${formatMoney(last.total, last.currency)} on ${last.number || last.date}` } } : {}),
    });
  }
  return out.sort((a, b) => a.cancelInDays - b.cancelInDays);
}
