import { formatMoney } from "./audit/money";
import type { CreditPosition } from "./credits";
import { caseFigures, eventDay, formalNoticeOn } from "./recovery";
import type { AuditFinding, Invoice, RecoveryRecord } from "./types";

/** One readable file with what a vendor, bank or dispute body asks for: the claim, the bill, the dates and the words used. */
export function caseFileText(r: RecoveryRecord, invoice?: Invoice, finding?: Pick<AuditFinding, "difference" | "evidence">, credits: readonly CreditPosition[] = []): string {
  const f = caseFigures(r);
  const money = (v: { toFixed(n: number): string }) => formatMoney(v.toFixed(2), r.currency);
  const out = [`Case: ${r.title}`, `Vendor: ${r.vendorName}`];
  if (invoice) out.push(`Invoice: ${invoice.number}, dated ${invoice.date}, total ${formatMoney(invoice.total, invoice.currency)}`);
  out.push(`Claimed: ${money(f.claimed)}`, `Received or credited so far: ${money(f.resolved)}`, `Still outstanding: ${money(f.outstanding)}`, `Formal notice: ${formalNoticeOn(r) ?? "none recorded"}`);
  if (finding) out.push("", "Why I think this is wrong", `Difference: ${finding.difference}`, ...finding.evidence.map((e) => `- ${e}`));
  if (credits.length) {
    // Listed, never added to the figures above: a credit note counts there only once it is recorded on the case.
    out.push("", "Credit notes linked to this bill (not added to the amounts above unless recorded on this case)");
    for (const c of credits) out.push(`- ${c.credit.number || "no number"}, dated ${c.credit.date}: ${formatMoney(c.credit.total, c.credit.currency)}; ${formatMoney(c.settled, c.credit.currency)} confirmed applied or refunded`);
  }
  out.push("", "Timeline (as recorded by me)");
  for (const e of r.events ?? []) out.push(`${eventDay(e)}  ${e.formal ? "formal notice" : e.kind.replace(/_/g, " ")}${e.amount ? ` ${e.amount} ${r.currency}` : ""}${e.reference ? ` (ref ${e.reference})` : ""}${e.text ? `: ${e.text}` : ""}`);
  if (r.sentMessage) out.push("", "Message I sent", r.sentMessage);
  out.push("", "Recorded in Overbill from my own entries. Nothing here is checked against the vendor's or bank's records.");
  return out.join("\n");
}
