/** Time-based alerts: payments coming due, disputes getting old, and money promised back that has not arrived. */
import { formatMoney } from "./audit/money";
import { daysBetween, parseISO } from "./audit/normalize";
import { allCreditPositions } from "./credits";
import { isSimulated } from "./evidence";
import { promosEnding } from "./longitudinal";
import { balanceDue } from "./bill-ops";
import { carriedOwed, plusCarried } from "./carried";
import { isSnoozed } from "./polish";
import { caseFigures } from "./recovery";
import type { AppState, ISODate } from "./types";
import { vendorHref } from "./private-ref";

export interface Alert { id: string; kind: "due" | "reply" | "credit" | "renewal"; text: string; href: string }

export const AGING_DAYS = 45;
export const CREDIT_WAIT_DAYS = 30;
const plural = (n: number) => `${n} day${n === 1 ? "" : "s"}`;

export function watchlist(state: AppState, asOf: ISODate, skipDue: ReadonlySet<string> = new Set()): Alert[] {
  const r = state.settings.reminders;
  const today = parseISO(asOf);
  if (today === null) return [];
  const since = (d: string) => { const t = parseISO(d.slice(0, 10)); return t === null ? null : daysBetween(t, today); };
  const quiet = new Set(state.vendors.filter((v) => !v.monitoring.notify).map((v) => v.id));
  const out: Alert[] = [];

  if (r.upcomingDue) {
    // Bills with open findings get their own reminder; the rest are grouped. Bills overdue for more than 60 days are history, not news.
    const due = state.invoices.filter((i) => {
      if (i.isCredit || isSimulated(i) || i.source === "demo" || i.paymentStatus === "paid" || quiet.has(i.vendorId) || skipDue.has(i.id) || isSnoozed(state.snoozes, `inv:${i.id}`, asOf)) return false;
      const late = since(i.dueDate);
      return late !== null && late <= 60 && -late <= r.dueWithinDays;
    });
    if (due.length) out.push({ id: `due-other:${due.map((i) => i.id).sort().join(",")}`, kind: "due", href: "/pay-run",
      text: due.length === 1 ? `${due[0].vendorName} ${formatMoney(plusCarried(balanceDue(due[0]), carriedOwed(state.invoices), due[0].id), due[0].currency)} is due ${due[0].dueDate}` : `${due.length} other unpaid bills are due soon or overdue` });
    for (const s of promosEnding(state.vendors, asOf)) {
      if (!quiet.has(s.vendorId)) out.push({ id: s.id, kind: "renewal", href: vendorHref(s.vendorId), text: `${s.vendorName}: ${s.headline}` });
    }
  }

  if (r.vendorReply) {
    for (const c of state.recovery) {
      if (quiet.has(c.vendorId) || c.status === "dismissed" || c.status === "recovered" || isSnoozed(state.snoozes, `case:${c.id}`, asOf)) continue;
      const f = caseFigures(c);
      if (f.promised && f.outstanding.gt(0)) {
        const dated = c.followUpDate ?? c.deadline?.date;
        const late = dated ? since(dated) : null;
        const waited = since(c.updatedAt);
        if ((late !== null && late > 0) || (!dated && waited !== null && waited >= CREDIT_WAIT_DAYS))
          out.push({ id: `promised:${c.id}:${dated ?? c.updatedAt}`, kind: "credit", href: "/disputes", text: `${c.vendorName} promised money back: ${formatMoney(f.outstanding, c.currency)} not received${late ? `, ${plural(late)} past your date` : `, no update for ${plural(waited!)}`}` });
        continue;
      }
      const age = since(c.createdAt);
      if ((c.status === "disputed" || c.status === "vendor_responded") && age !== null && age >= AGING_DAYS)
        out.push({ id: `aging:${c.id}:${Math.floor(age / AGING_DAYS)}`, kind: "reply", href: "/disputes", text: `Dispute with ${c.vendorName} has been open ${plural(age)}: “${c.title}”` });
    }
    for (const p of allCreditPositions(state)) {
      const age = since(p.credit.date);
      if (quiet.has(p.credit.vendorId) || isSimulated(p.credit) || p.credit.source === "demo" || p.status === "settled" || age === null || age < CREDIT_WAIT_DAYS) continue;
      out.push({ id: `credit:${p.credit.id}:${p.status}`, kind: "credit", href: `/invoices/${p.credit.id}`, text: `Credit note ${p.credit.number} from ${p.credit.vendorName} is ${plural(age)} old and not settled` });
    }
  }
  return out;
}
