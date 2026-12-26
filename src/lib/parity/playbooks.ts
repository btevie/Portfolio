import { formatMoney } from "../audit/money";
import type { AuditFinding, Invoice, RuleId } from "../types";
import type { BillCategory } from "./bills";

export type PlayTone = "forensic" | "firm" | "retention";
export const PLAY_TONES: { id: PlayTone; label: string }[] = [{ id: "forensic", label: "Calm, forensic" }, { id: "firm", label: "Firm, contract-based" }, { id: "retention", label: "Polite retention" }];
export type PlayKind = RuleId | "price_increase" | "promo_cliff" | "overlap" | "review";
/** Price talks, not errors: these letters never call anything a dispute or mention holding money. */
const TALKS: PlayKind[] = ["price_increase", "promo_cliff", "overlap", "review"];

export interface PlayContext { kind: PlayKind; category: BillCategory; vendorName: string; sender: string; detail: string; amount?: string; currency: string; invoiceNumber?: string; /** The bill is already paid, so there is nothing left to hold back. */ paid?: boolean }
export interface Playbook { subject: string; letter: string; script: string[]; cancellation: string[] }

const ASK: Record<PlayKind, string> = {
  arithmetic: "a corrected invoice whose lines and totals add up", tax: "a corrected tax calculation showing the rate applied",
  duplicate_invoice: "confirmation that this is billed only once, or a credit note", duplicate_line: "removal of the repeated line, or proof of two separate deliveries",
  dates: "confirmation of the correct invoice date, due date and service period", price_history: "the reason and notice for the price change, or the earlier price",
  contract_rate: "the invoice re-issued at the agreed rate", unexpected_fee: "the basis for this fee, or its removal",
  price_increase: "a return to the earlier price, or the written notice of the increase", promo_cliff: "an extension of the current rate or an equivalent offer",
  overlap: "removal of the plan I do not need, with any overlap credited",
  review: "a breakdown of what I pay and the best current price",
};

const REQUEST: Record<BillCategory, string> = {
  utility: "Please also send the meter readings (actual or estimated) and the tariff sheet for the period.",
  telecom: "Please also send the itemised usage and the plan terms in force on the bill date.",
  medical: "Please also send the itemised bill with codes.",
  subscription: "Please also confirm the plan, seat count and renewal terms currently on the account.",
  general: "Please also send the order, delivery note or agreement each line rests on.",
};

const BY_CATEGORY: Record<BillCategory, string> = {
  utility: "Ask for the meter readings (actual or estimated) and the tariff sheet for the period.",
  telecom: "Ask for the itemised usage and the plan terms in force on the bill date.",
  medical: "Ask for the itemised bill with codes and compare it with the insurer's statement (EOB) before paying.",
  subscription: "Ask for the plan, seat count and renewal terms currently on the account.",
  general: "Ask for the order, delivery note or agreement each line rests on.",
};

export function playbook(c: PlayContext, tone: PlayTone): Playbook {
  const ref = c.invoiceNumber ? `invoice ${c.invoiceNumber}` : "my account";
  const money = c.amount ? formatMoney(c.amount, c.currency) : null;
  const ask = ASK[c.kind];
  const talk = TALKS.includes(c.kind);
  const subject = { forensic: `Question about ${ref}`, firm: talk ? `Terms and pricing of ${ref}` : `Dispute of ${ref}`, retention: `Review of ${ref} before I decide` }[tone];
  const opening = {
    forensic: `I checked ${ref} and would like you to verify the following.\n\n${c.detail}${money ? `\nAmount in question: ${money}.` : ""}\n\nPlease send ${ask}.`,
    firm: talk ? `I am writing about the terms and pricing of ${ref}.\n\n${c.detail}\n\nPlease send the contract terms and any notice that apply, and ${ask}, within 14 days. I reserve my rights under our agreement and applicable law.` : `I dispute ${money ? `${money} on ` : ""}${ref}.\n\n${c.detail}\n\nPlease point to the contract term or legal basis for this charge, or send ${ask}, within 14 days. ${money ? (c.paid ? "As this bill is already paid, I ask for a refund or credit of that amount. " : "I intend to hold only the disputed amount and pay the rest as agreed. ") : ""}I reserve my rights under our agreement and applicable law.`,
    retention: `I have been a customer for a while and would like to stay.\n\n${c.detail}${money ? ` That is ${money}.` : ""}\n\nCould you offer ${ask}? If there is a better current plan for me, please tell me about it.`,
  }[tone];
  const script = {
    forensic: ["“I'm calling about " + ref + ". Can you open it with me?”", `“Here is what I see: ${c.detail}”`, `“Could you arrange ${ask}?”`, "“What is the reference number for this call?”"],
    firm: [talk ? `“I am calling about the terms and pricing of ${ref}.”` : `“I am disputing ${money ?? "this charge"} on ${ref}.”`, "“Which term of our agreement applies? Please send that in writing.”", `“I expect ${ask} within 14 days.”`, talk ? "“Please note this request on the account.”" : "“Please note the dispute on the account and pause collection of that amount.”", "“What is your formal complaint procedure, and the reference number?”"],
    retention: ["“I'd like to stay, but I need the price to make sense.”", `“${c.detail}”`, "“What can you offer: a discount, a better plan, or the previous rate?”", "“Is there a retention or loyalty team that can do more?”", "“Please confirm the offer, its end date and the price after that, in writing.”"],
  }[tone];
  const cancellation = [
    "Find the contract end date, notice period and any early-termination fee.",
    BY_CATEGORY[c.category],
    "Save the latest bills and your terms before access ends.",
    ...(c.category === "telecom" ? ["Arrange number porting before cancelling, and return rented equipment with proof."] : []),
    ...(c.category === "utility" ? ["Line up the new supplier and photograph the meter on the switch date."] : []),
    ...(c.category === "subscription" ? ["Export your data and remove unused seats."] : []),
    ...(c.category === "medical" ? ["Do not cancel cover without confirming new cover and open claims."] : []),
    "Send the cancellation in writing and keep proof of the date sent.",
    "Ask for written confirmation with the final date and final amount.",
    "Check the next bank statement; only then remove the direct debit if nothing is still owed.",
  ];
  return { subject, letter: `Hello ${c.vendorName} team,\n\n${opening}\n\n${REQUEST[c.category]}\n\nKind regards,\n${c.sender}`.trim(), script, cancellation };
}

export const findingContext = (inv: Invoice, f: AuditFinding, category: BillCategory, sender: string): PlayContext => ({
  kind: f.ruleId, category, vendorName: inv.vendorName, sender, invoiceNumber: inv.number, currency: inv.currency, paid: inv.paymentStatus === "paid",
  amount: Number(f.amountAtRisk) > 0 ? f.amountAtRisk : undefined, detail: `${f.title}: expected ${f.expected}, billed ${f.actual}.`,
});
