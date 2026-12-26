import { D, formatMoney, str2, sum } from "./audit/money";
import type { AuditFinding, Currency } from "./types";

export type Tone = "polite" | "firm" | "formal";
export const TONES: { id: Tone; label: string }[] = [{ id: "polite", label: "Polite" }, { id: "firm", label: "Firm" }, { id: "formal", label: "Formal / SEPA" }];

/** A letter plus the evidence behind it. Plain text; nothing is sent. */
export function toneLetter(tone: Tone, c: { vendorName: string; title: string; amount: string; currency: Currency; invoiceNumber?: string }, findings: AuditFinding[] = [], sender = ""): string {
  const amount = formatMoney(str2(D(c.amount)), c.currency), ref = c.invoiceNumber ? `invoice ${c.invoiceNumber}` : "your recent bill";
  const body = {
    polite: `I was checking ${ref} and noticed something I'd like to understand: ${c.title} (${amount}). Could you take a look and let me know?`,
    firm: `I dispute ${amount} on ${ref}: ${c.title}. Please send a corrected invoice or credit note within 14 days. I am withholding only the disputed amount.`,
    formal: `Formal dispute of ${ref}: ${c.title}, amount ${amount}. Please correct this within 14 days. If the amount has been collected by SEPA direct debit, I reserve my right to have my bank refund it (within 8 weeks for an authorised debit, up to 13 months for an unauthorised one).`,
  }[tone];
  const evidence = findings.flatMap((f) => [`- ${f.title}: expected ${f.expected}, billed ${f.actual}`, ...f.evidence.map((e) => `    ${e}`)]);
  const total = findings.length > 1 ? [`Amounts listed per finding may overlap (sum ${formatMoney(str2(sum(findings.map((f) => D(f.amountAtRisk)))), c.currency)}).`] : [];
  return [tone === "formal" ? `Dear ${c.vendorName},` : `Hello ${c.vendorName} team,`, "", body, ...(evidence.length ? ["", "Evidence:", ...evidence, ...total] : []), "", "Kind regards,", sender].join("\n").trim();
}
