/**
 * Missing-proof signals on late bills, and payments that never cleared. Late bills themselves are found in ./stale; this only adds what makes
 * one more worth a look (new or dormant sender, no purchase order or receipt). Money is integer minor units (BigInt); dates are calendar days.
 * It asks a person to look: it never says a bill is wrong.
 */
import { toMinor, fromMinor } from "../engine/minor";
import { daysBetween, parseISO } from "../audit/normalize";
import { earlierBills, realBills } from "../parity/bills";
import type { Invoice, ISODate } from "../types";
import { make, type ReconFinding } from "./common";
import { DORMANT_DAYS, hasPoReference } from "./payee-risk";

/** Proof on file: a purchase order number or PO attached, or a receipt attached. */
export const hasProof = (i: Invoice): boolean => hasPoReference(i) || !!i.approved?.some((a) => a.kind === "receipt" || a.kind === "po");

const RANK: ReconFinding["severity"][] = ["low", "medium", "high"];

/**
 * A late bill is worse news from a sender you have never paid or who has been quiet for a year, or when nothing on file backs it.
 * This adds those signals to the late-service findings that already exist (same finding, more evidence, severity raised one step per
 * two signals). It never creates a second finding for the same bill.
 */
export function compoundLateRisk(findings: ReconFinding[], invoices: Invoice[]): ReconFinding[] {
  const byId = new Map(invoices.map((i) => [i.id, i]));
  return findings.map((f) => {
    if (f.kind !== "stale_service" || !f.invoiceId) return f;
    const b = byId.get(f.invoiceId);
    if (!b || b.paymentStatus === "paid") return f;
    const prev = earlierBills(b, invoices).at(-1), d = parseISO(b.date), p = prev ? parseISO(prev.date) : null;
    const gap = d !== null && p !== null ? daysBetween(p, d) : 0;
    const signals: string[] = [];
    if (!prev) signals.push("this is the first bill from this sender");
    else if (gap >= DORMANT_DAYS) signals.push(`the sender sent nothing for ${gap} days before this`);
    if (!hasProof(b)) signals.push("no purchase order or receipt is on file for it");
    if (!signals.length) return f;
    const step = signals.length >= 2 ? 1 : 0, sev = RANK[Math.min(2, RANK.indexOf(f.severity) + step)];
    return { ...f, severity: sev, detail: `${f.detail} Also: ${signals.join("; ")}.`, evidence: [...f.evidence, ...signals.map((x) => `Signal: ${x}`)] };
  });
}

const UNCLEARED_DAYS = 14;
/** A payment recorded as made that neither the bank nor card line has shown after two weeks: it may have failed, bounced or been voided. */
export function unclearedPayments(invoices: Invoice[], today: ISODate): ReconFinding[] {
  const out: ReconFinding[] = [], t = parseISO(today);
  if (t === null) return out;
  for (const b of realBills(invoices)) {
    if (b.paymentStatus !== "paid" || !b.paidOn || b.postedOn || b.settledOn) continue;
    const p = parseISO(b.paidOn);
    if (p === null) continue;
    const age = daysBetween(p, t);
    if (age < UNCLEARED_DAYS) continue;
    const cur = b.currency;
    out.push(make(b, { key: `${b.id}:uncleared`, kind: "uncleared_payment", severity: age >= 45 ? "high" : "medium",
      title: `Payment on ${b.number} has not shown on a statement`,
      detail: `You recorded paying ${b.number} on ${b.paidOn}, ${age} days ago, but no bank or card line has been matched to it. If it failed or was voided, the bill is still owed.`,
      expected: "A bank or card line for the payment", actual: `Paid ${fromMinor(toMinor(b.total, cur), cur)} ${cur} on ${b.paidOn}, nothing posted`, amount: "0.00",
      evidence: [`Paid on ${b.paidOn}`, "No posted or settled date recorded"],
      uncertainty: "A payment can post late or under a different reference. Check the account itself before paying again." }));
  }
  return out;
}
