import { formatMoney } from "./audit/money";
import { invoiceExposure } from "./data/selectors";
import { fmtDate } from "./format";
import { vendorExplanation, vendorTitle } from "./vendor-voice";
import { compareRow, comparisonTable, deltaTotal } from "./dispute-table";
import { TONE_DAYS, type DisputeTone } from "./dispute-kit";
import type { AuditFinding, FindingDecision, Invoice } from "./types";

/**
 * What we ask the vendor, in words addressed to them. A finding's `recommendedAction` is advice to the person reading the
 * app ("check the original document…") and must never go into a letter.
 */
export function vendorRequest(f: AuditFinding, invoice: Invoice): string {
  const m = (v: string) => formatMoney(v, invoice.currency);
  const key = f.id.split(":")[2] ?? "";
  switch (f.ruleId) {
    case "arithmetic":
      if (key === "subtotal") return `Please provide a breakdown showing how the line items add up to the subtotal of ${m(invoice.subtotal)}, or send a corrected invoice.`;
      if (key === "total") return `Please show how the total of ${m(invoice.total)} follows from the subtotal, discounts, tax and fees, or send a corrected invoice.`;
      if (key === "fees") return `Please provide a breakdown of the fees of ${m(invoice.fees)}, or send a corrected invoice.`;
      if (key === "no-breakdown") return `Please send an itemised breakdown of the total of ${m(invoice.total)}.`;
      return "Please show how this amount was calculated, or send a corrected invoice.";
    case "tax": return "Please confirm the tax rate applied and how the tax amount was calculated, and correct it if it is wrong.";
    case "duplicate_invoice": return "Please confirm whether this is a separate charge. If it repeats an earlier invoice, please cancel it or issue a credit note.";
    case "duplicate_line": return "Please confirm that each of these charges was supplied separately, or remove the repeated one.";
    case "contract_rate": return "Please bill this at the agreed rate, or show where the new price was agreed.";
    case "price_history": return "Please explain what changed this price and where that change was agreed.";
    case "unexpected_fee": return "Please explain what this charge covers and where it was agreed, or remove it.";
    case "dates": return "Please confirm the invoice date, due date and payment terms, and correct any that are wrong.";
    default: return "Please explain this charge, or send a corrected invoice.";
  }
}

/**
 * Drafts a clarification/dispute note for the whole invoice. Nothing is ever sent: the user edits and copies it.
 * Wording is deliberately hedged for unconfirmed anomalies and firmer only after the user confirms. The tone picks the
 * register (Friendly, Firm, Final Notice); the Billed / Expected / Difference table is the same in all of them.
 */
export function draftNote(invoice: Invoice, findings: AuditFinding[], decisions: Record<string, FindingDecision>, senderName: string, tone: DisputeTone = "friendly"): string {
  const confirmed = findings.some((f) => decisions[f.id] === "confirmed");
  const total = invoiceExposure(findings, invoice.total);
  const rows = findings.filter((f) => f.expected && f.actual).map((f) => compareRow(f, invoice.currency));
  const delta = rows.length > 1 ? deltaTotal(rows, invoice.currency) : null;
  const lines = findings.map((f, i) => {
    const firm = decisions[f.id] === "confirmed";
    return [
      `${i + 1}. ${vendorTitle(f)}`,
      `   ${firm ? "Our records show" : "It appears that"}: ${vendorExplanation(f)}`,
      `   Request: ${vendorRequest(f, invoice)}`,
    ].join("\n");
  });
  const days = TONE_DAYS[tone];
  const ask = `Could you please ${confirmed ? "review these points and issue a corrected invoice or credit note where appropriate" : "confirm whether these are correct, and share a corrected invoice if they are not"}? I'll hold payment of the disputed amount until I hear back, and I'm happy to share my records.`;
  return [
    `Subject: ${tone === "final" ? "Final notice: disputed" : confirmed ? "Query on" : "Clarification requested for"} invoice ${invoice.number} (${fmtDate(invoice.date)})`,
    "",
    tone === "final" ? `Dear ${invoice.vendorName},` : `Hello ${invoice.vendorName} team,`,
    "",
    ...(tone === "friendly" ? ["I hope you are well.", ""] : []),
    `I'm reviewing invoice ${invoice.number} dated ${fmtDate(invoice.date)} for ${formatMoney(invoice.total, invoice.currency)}, and ${confirmed ? "found" : "noticed"} ${findings.length === 1 ? "an item" : `${findings.length} items`} I'd like to ${confirmed ? "resolve" : "understand"} before payment:`,
    "",
    ...lines.flatMap((l) => [l, ""]),
    ...(rows.length ? [...comparisonTable(rows), ...(delta ? [`Total difference: ${delta} (items can overlap)`] : []), ""] : []),
    ...(total.gt(0) ? [`The amount in question is up to ${formatMoney(total, invoice.currency)} including tax.`, ""] : []),
    ask,
    ...(tone === "firm" ? ["", `Please reply in writing within ${days} days with the agreed term or price that supports each charge.`] : []),
    ...(tone === "final" ? ["", `This is my final notice on these points. Unless I receive a written answer or a corrected invoice or credit note within ${days} days, I will treat the amounts above as disputed in full, keep withholding them, and take it further with my bank or the relevant consumer or complaints body.`] : []),
    "",
    "Thank you,",
    senderName.trim() || "[Your name]",
  ].join("\n");
}
