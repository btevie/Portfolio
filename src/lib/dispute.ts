import { formatMoney } from "./audit/money";
import { invoiceExposure } from "./data/selectors";
import { fmtDate } from "./format";
import { compareRow, comparisonTable, deltaTotal } from "./dispute-table";
import { TONE_DAYS, type DisputeTone } from "./dispute-kit";
import type { AuditFinding, FindingDecision, Invoice } from "./types";

/**
 * Drafts a clarification/dispute note for the whole invoice. Nothing is ever sent: the user edits and copies it.
 * Wording is deliberately hedged for unconfirmed anomalies and firmer only after the user confirms. The tone picks the
 * register (Friendly, Firm, Final Notice); the Billed / Expected / Delta table is the same in all of them.
 */
export function draftNote(invoice: Invoice, findings: AuditFinding[], decisions: Record<string, FindingDecision>, senderName: string, tone: DisputeTone = "friendly"): string {
  const confirmed = findings.some((f) => decisions[f.id] === "confirmed");
  const total = invoiceExposure(findings, invoice.total);
  const rows = findings.filter((f) => f.expected && f.actual).map((f) => compareRow(f, invoice.currency));
  const delta = rows.length > 1 ? deltaTotal(rows, invoice.currency) : null;
  const lines = findings.map((f, i) => {
    const firm = decisions[f.id] === "confirmed";
    return [
      `${i + 1}. ${f.title}`,
      `   ${firm ? "Our records show" : "It appears that"}: ${f.explanation}`,
      `   Request: ${f.recommendedAction}`,
    ].join("\n");
  });
  const days = TONE_DAYS[tone];
  const ask = `Could you please ${confirmed ? "review these points and issue a corrected invoice or credit note where appropriate" : "confirm whether these are correct, and share a corrected invoice if they are not"}? I'll hold payment of the disputed amount until I hear back, and I'm happy to share my records.`;
  return [
    `Subject: ${tone === "final" ? "Final notice: disputed" : confirmed ? "Query on" : "Clarification requested for"} invoice ${invoice.number} (${fmtDate(invoice.date)})`,
    "",
    `Hello ${invoice.vendorName} team,`,
    "",
    ...(tone === "friendly" ? ["I hope you are well.", ""] : []),
    `I'm reviewing invoice ${invoice.number} dated ${fmtDate(invoice.date)} for ${formatMoney(invoice.total, invoice.currency)}, and ${confirmed ? "found" : "noticed"} ${findings.length === 1 ? "an item" : `${findings.length} items`} I'd like to ${confirmed ? "resolve" : "understand"} before payment:`,
    "",
    ...lines.flatMap((l) => [l, ""]),
    ...(rows.length ? [...comparisonTable(rows), ...(delta ? [`Total delta: ${delta} (items can overlap)`] : []), ""] : []),
    ...(total.gt(0) ? [`The amount in question is up to ${formatMoney(total, invoice.currency)} including tax.`, ""] : []),
    ask,
    ...(tone === "firm" ? ["", `Please reply in writing within ${days} days with the agreed term or price that supports each charge.`] : []),
    ...(tone === "final" ? ["", `This is my final notice on these points. Unless I receive a written answer or a corrected invoice or credit note within ${days} days, I will treat the amounts above as disputed in full, keep withholding them, and take it further with my bank or the relevant consumer or complaints body.`] : []),
    "",
    "Thank you,",
    senderName.trim() || "[Your name]",
  ].join("\n");
}
