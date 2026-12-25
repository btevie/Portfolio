/** Period checks that need only this bill: two of its own lines covering the same days, and printed proration figures that disagree. Review only. */
import type { AuditFinding, Invoice } from "../../types";
import { D, formatMoney } from "../money";
import { daysBetween, normalizeDescription } from "../normalize";
import { daysInMonth, isoOf, periodsOf, serviceKey, tactic } from "./util";

/** "12 of 31 days", "12/31 days". */
const SHARE = /\b(\d{1,3})\s*(?:\/|of|van|out of)\s*(\d{2,3})\s*(?:days|dagen|tage)\b/i;
/** Bracketed notes stay part of the name here: "Seat (Ann)" and "Seat (Bo)" are two services. */
const sameService = (d: string) => `${serviceKey(d)}|${normalizeDescription((d.match(/\([^)]*\)/g) ?? []).join(" ").replace(/\d{4}-\d{2}-\d{2}|\d{1,2}[-/.]\d{1,2}[-/.]\d{4}/g, ""))}`;

export function periodFindings(inv: Invoice): AuditFinding[] {
  if (inv.isCredit) return [];
  const out: AuditFinding[] = [];
  const dated = periodsOf(inv).filter((x) => x.l.kind === "item" && D(x.l.total).gt(0));

  for (let i = 1; i < dated.length; i++) {
    const b = dated[i];
    const a = dated.slice(0, i).find((x) => sameService(x.l.description) === sameService(b.l.description) && normalizeDescription(x.l.description) !== normalizeDescription(b.l.description)
      && daysBetween(Math.max(x.p.start, b.p.start), Math.min(x.p.end, b.p.end)) + 1 >= 2);
    if (!a) continue;
    const days = daysBetween(Math.max(a.p.start, b.p.start), Math.min(a.p.end, b.p.end)) + 1;
    out.push(tactic(inv, {
      ruleId: "dates", key: `lines-overlap-${b.l.id}`, confidence: "medium",
      title: `Two lines cover the same ${days} days: "${b.l.description}"`,
      explanation: `"${a.l.description}" and "${b.l.description}" are the same service and share ${days} days.`,
      expected: "Each day charged once", actual: `${days} days on two lines`,
      evidence: [`Line "${a.l.description}": ${isoOf(a.p.start)} to ${isoOf(a.p.end)}`, `Line "${b.l.description}": ${isoOf(b.p.start)} to ${isoOf(b.p.end)}`],
      why: "The dates are printed on the lines.", uncertainty: "Two seats, devices or sites can share a description.",
      action: "Ask what each line covers.",
    }));
  }

  for (const l of inv.lineItems) {
    const m = l.kind === "item" ? SHARE.exec(l.description) : null;
    if (!m) continue;
    const used = Number(m[1]), of = Number(m[2]);
    const p = periodsOf(inv).find((x) => x.l.id === l.id)?.p;
    const problem = used > of ? `It charges ${used} days out of ${of}.`
      : p && p.days !== used ? `The line says ${used} days, but ${isoOf(p.start)} to ${isoOf(p.end)} is ${p.days} days.`
      : p && of >= 28 && of <= 31 && of !== 30 && of !== daysInMonth(p.start) ? `It divides by ${of} days, but that month has ${daysInMonth(p.start)}.`
      : null;
    if (!problem) continue;
    out.push(tactic(inv, {
      ruleId: "dates", key: `proration-days-${l.id}`, confidence: "medium",
      title: `Part-period day count does not fit: "${l.description}"`,
      explanation: problem, expected: "Day counts that match the printed period", actual: `${used} of ${of} days`,
      evidence: [`Line "${l.description}": ${formatMoney(l.total, inv.currency)}`, problem],
      why: "Calendar arithmetic on the figures printed on the line.", uncertainty: "The vendor may count the first or last day differently.",
      action: "Ask for the proration worked out day by day.",
    }));
  }
  return out;
}
