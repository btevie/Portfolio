import { humanDates } from "./format";
import { D, formatMoney } from "./audit/money";
import { parseISO } from "./audit/normalize";
import { REFUND_WINDOW_DAYS } from "./direct-debit";
import { bodyFor } from "./escalation";
import type { AuditFinding, ISODate, Invoice } from "./types";

export type Jurisdiction = "NL" | "EU" | "UK" | "US" | "OTHER";
export type Rail = "sepa_dd" | "card" | "adr" | "medical_itemised";
export type CardNetwork = "visa" | "mastercard";
export const JURISDICTIONS: { id: Jurisdiction; label: string }[] = [{ id: "NL", label: "Netherlands" }, { id: "EU", label: "Other EU country" }, { id: "UK", label: "United Kingdom" }, { id: "US", label: "United States" }, { id: "OTHER", label: "Somewhere else" }];
export const RAIL_LABEL: Record<Rail, string> = { sepa_dd: "SEPA direct debit refund (8 weeks)", card: "Card chargeback", adr: "Consumer dispute body notice", medical_itemised: "Itemised medical bill request" };

export function railsFor(j: Jurisdiction, medical: boolean): Rail[] {
  const rails: Rail[] = [...(j === "NL" || j === "EU" ? (["sepa_dd"] as const) : []), "card", "adr"];
  return medical ? ["medical_itemised", ...rails] : rails;
}

export function reasonCode(findings: AuditFinding[], network: CardNetwork): { code: string; label: string } {
  const duplicate = findings.some((f) => f.ruleId === "duplicate_invoice" || (f.ruleId === "duplicate_line" && !f.id.includes(":dom-unbundle")));
  const undelivered = findings.some((f) => f.id.includes(":dom-phantom"));
  if (network === "mastercard") return undelivered ? { code: "4853", label: "Cardholder dispute: goods or services not provided" } : { code: "4834", label: duplicate ? "Point-of-interaction error: duplicate transaction" : "Point-of-interaction error: incorrect amount" };
  if (undelivered) return { code: "13.1", label: "Merchandise or services not received" };
  return duplicate ? { code: "12.6.1", label: "Duplicate processing" } : { code: "12.5", label: "Incorrect amount" };
}

export interface RailInput {
  rail: Rail; jurisdiction: Jurisdiction; invoice: Invoice; findings: AuditFinding[];
  /** Cents in dispute, from the same overlap rules as the headline figure. */
  disputedCents: number;
  sender: string; today: ISODate; debitDate?: ISODate; network?: CardNetwork; cardLast4?: string;
  /** Dated steps from the evidence timeline, with their SHA-256 hashes. Added to the letter as a record of what the person already did. */
  timeline?: string[];
}
export interface Letter { to: string; subject: string; body: string; notes: string[]; deadline?: ISODate }

export function buildRailLetter(i: RailInput): Letter | { error: string } {
  const inv = i.invoice, cur = inv.currency;
  if (!railsFor(i.jurisdiction, !!inv.medical).includes(i.rail)) return { error: "That route doesn't apply here." };
  const cited = i.findings.filter((f) => !f.informational);
  const amount = formatMoney(D(i.disputedCents).div(100).toFixed(2), cur), total = formatMoney(inv.total, cur);
  if (i.rail !== "medical_itemised" && (!cited.length || i.disputedCents <= 0)) return { error: "There is no open amount to dispute on this bill." };
  const ref = `invoice ${inv.number} dated ${inv.date}, total ${total}`;
  const evidence = cited.flatMap((f, n) => [`[E${n + 1}] ${f.title}${D(f.amountAtRisk).gt(0) ? ` (${formatMoney(f.amountAtRisk, cur)})` : ""}`, `     Expected: ${f.expected}. Billed: ${f.actual}.`, ...f.evidence.slice(0, 4).map((e) => `     - ${e}`)]);
  const money = [`Amount billed: ${total} (${inv.total} ${cur})`, `Amount in dispute: ${amount} (${D(i.disputedCents).div(100).toFixed(2)} ${cur})`, `Amount not in dispute: ${formatMoney(D(inv.total).minus(D(i.disputedCents).div(100)).toFixed(2), cur)}`];
  const sign = `Kind regards,\n${i.sender || "[your name]"}`;
  const letter = (to: string, subject: string, paragraphs: string[], notes: string[], deadline?: ISODate): Letter => ({ to, subject, body: [`Dear ${to.startsWith("your ") ? "Sir or Madam" : to},`, ...paragraphs.map(humanDates), ...(i.timeline?.length ? [`Record of my steps so far (each is hash-chained on my device):\n${i.timeline.join("\n")}`] : []), sign].join("\n\n"), notes: [...notes, "A draft to check and send yourself. It is not legal advice, and rules and time limits can change."], ...(deadline ? { deadline } : {}) });

  if (i.rail === "sepa_dd") {
    const debit = i.debitDate ? parseISO(i.debitDate) : null, now = parseISO(i.today);
    if (debit === null || now === null) return { error: "Enter the date the money was debited." };
    if (debit > now) return { error: "The debit date is in the future." };
    const deadline = new Date(debit + REFUND_WINDOW_DAYS * 86_400_000).toISOString().slice(0, 10);
    if (i.today > deadline) return { error: `The 8-week no-questions refund ended on ${deadline}. A debit you never authorised can still be disputed with your bank for up to 13 months.` };
    return letter("your bank's payments team", `SEPA direct debit refund request: ${inv.vendorName}, ${inv.number}`, [
      `I request a refund of the SEPA Core direct debit collected by ${inv.vendorName} on ${i.debitDate} for ${ref}. IBAN debited: [your IBAN]. Debit amount: [amount on your statement].`,
      `I make this request within the 8-week refund period for authorised SEPA Core direct debits, which ends on ${deadline}.`,
      [...money].join("\n"), `Why I disagree with the bill:\n${evidence.join("\n")}`,
    ], ["The bank refunds the whole debit, not only the disputed part. You still owe what you agree is correct, so pay that to the vendor.", "Business-to-business (SEPA B2B) mandates have no 8-week refund right."], deadline);
  }
  if (i.rail === "card") {
    const code = reasonCode(cited, i.network ?? "visa");
    if (i.cardLast4 && !/^\d{4}$/.test(i.cardLast4)) return { error: "Enter only the last 4 digits of the card." };
    return letter("your card issuer", `Chargeback request (${i.network === "mastercard" ? "Mastercard" : "Visa"} ${code.code}): ${inv.vendorName}, ${amount}`, [
      `I dispute part of a card payment to ${inv.vendorName} for ${ref}. Card ending: ${i.cardLast4 || "[last 4 digits]"}. Transaction date: ${i.debitDate || "[date]"}.`,
      `Suggested reason code: ${code.code}, ${code.label}.`, money.join("\n"), `Evidence:\n${evidence.join("\n")}`, "I have tried, or am trying, to resolve this with the merchant. Please credit the disputed amount and tell me what else you need.",
    ], ["The issuer picks the final reason code. Time limits are often about 120 days, and shorter for some reasons: ask your issuer.", ...(i.jurisdiction === "US" ? ["US credit cards: send a written billing-error notice within 60 days of the statement."] : []), ...(i.jurisdiction === "UK" ? ["UK credit cards: for single items over £100, Section 75 may also apply."] : []), "Never send a full card number."]);
  }
  if (i.rail === "medical_itemised") {
    const right = i.jurisdiction === "US" ? "This is also a request for access to my billing records under the HIPAA right of access (45 CFR 164.524)." : i.jurisdiction === "NL" || i.jurisdiction === "EU" ? "This is also a request for access to my personal data, including billing records, under Article 15 of the GDPR." : i.jurisdiction === "UK" ? "This is also a subject access request under Article 15 of the UK GDPR." : "Please treat this as a formal request for my billing records.";
    return letter(inv.vendorName, `Request for an itemised bill: ${inv.number}`, [
      `Concerning ${ref}. My patient or account reference is [reference].`, "Please send an itemised bill showing for each charge: date of service, billing code, description, quantity, unit price, any insurer payment or adjustment, and what remains for me.", right,
      ...(cited.length ? [money.join("\n"), `Points I want explained:\n${evidence.join("\n")}`] : []), "Please place the account on hold and do not pass it to collections while you respond.",
    ], ["A hold is a request: it does not move the due date.", "Check the draft contains nothing about your health that you do not want to send."]);
  }
  const body = i.jurisdiction === "NL" ? bodyFor(inv.vendorName).name : i.jurisdiction === "EU" ? "the competent alternative dispute resolution (ADR) body in my country (Directive 2013/11/EU), or the European Consumer Centre for a cross-border case" : i.jurisdiction === "UK" ? "the relevant ombudsman or approved ADR scheme" : i.jurisdiction === "US" ? "my state attorney general's consumer protection office" : "the relevant consumer dispute body";
  const reply = new Date((parseISO(i.today) ?? 0) + 14 * 86_400_000).toISOString().slice(0, 10);
  return letter(inv.vendorName, `Formal notice before external dispute: ${inv.number}, ${amount}`, [
    `I dispute ${amount} of ${ref}.`, money.join("\n"), `Evidence:\n${evidence.join("\n")}`,
    `Please correct the bill or refund ${amount} by ${reply}. If this is not resolved, I intend to take the matter to ${body}.`,
  ], ["Dispute bodies usually require that you complained to the company first and that it had reasonable time to answer.", ...(i.jurisdiction === "EU" || i.jurisdiction === "NL" ? ["The EU online dispute resolution (ODR) platform has closed, so this draft does not refer to it."] : [])], reply);
}
