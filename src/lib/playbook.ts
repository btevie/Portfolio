/** Cancellation coach and refund claims: drafts only. Nothing is sent, and no entitlement is asserted as certain. */
import { D, formatMoney, isValidDecimal, str2 } from "./audit/money";
import { parseISO } from "./audit/normalize";
import { addDays } from "./subs";
import type { Currency, ISODate } from "./types";

export interface Notice { sendBy: ISODate; daysLeft: number; late: boolean }
/** Latest day to send notice, keeping `buffer` days for delivery. */
export function noticePlan(renewal: ISODate, noticeDays: number, today: ISODate, buffer = 2): Notice | null {
  if (parseISO(renewal) === null || !Number.isInteger(noticeDays) || noticeDays < 0 || noticeDays > 730) return null;
  const sendBy = addDays(renewal, -(noticeDays + buffer));
  const daysLeft = Math.round((parseISO(sendBy)! - parseISO(today)!) / 86_400_000);
  return { sendBy, daysLeft, late: daysLeft < 0 };
}

export const cancelLetter = (vendor: string, sender: string, today: ISODate) =>
  `Subject: Cancellation of my contract\n\nHello ${vendor},\n\nI cancel my contract with you as of the earliest date the terms allow. Please confirm the end date and the final amount in writing.\n\nDate: ${today}\n${sender || "[Your name]"}\nCustomer number: [your customer number]`;

export const sepaRevocation = (vendor: string, sender: string, today: ISODate) =>
  `Subject: Withdrawal of SEPA direct debit mandate\n\nHello ${vendor},\n\nI withdraw my direct debit mandate (reference: [mandate reference]) with immediate effect. Please collect nothing further from account [your IBAN] and confirm in writing. Withdrawing the mandate does not by itself end the contract or cancel amounts properly owed.\n\nDate: ${today}\n${sender || "[Your name]"}`;

export const BATTLE_CARDS: { they: string; you: string }[] = [
  { they: "“We can offer you a discount if you stay.”", you: "Please send the offer in writing with the monthly price, how long it lasts and the notice period. I am not agreeing to anything on this call." },
  { they: "“There is an early termination fee.”", you: "Please show me the clause, and the calculation of the fee. If the price or terms changed, I want to know whether that lets me leave without it." },
  { they: "“You have to call another department.”", you: "I am giving notice now. Please record today's date and give me a reference number." },
  { they: "“You can only cancel online / by post.”", you: "Please note that I told you today, and tell me exactly where to send it. I will send it in writing as well." },
  { they: "“Your notice period has passed.”", you: "Please confirm the renewal date and notice period from my contract, and the earliest date I can leave." },
];

export type ClaimKind = "fee_waiver" | "outage" | "price_adjustment";
export const CLAIM_LABEL: Record<ClaimKind, string> = { fee_waiver: "Bank or late fee waiver", outage: "Service outage credit", price_adjustment: "Price drop after purchase" };
export interface ClaimInput { kind: ClaimKind; company: string; sender: string; currency: Currency; today: ISODate; amount?: string; paid?: string; now?: string; monthly?: string; hours?: string; when?: string }

/** Pro-rata of a 30-day month, in exact decimals. */
export const outageCredit = (monthly: string, hours: string) => str2(D(monthly).times(D(hours)).div(720));

export function buildClaim(i: ClaimInput): { amount: string; text: string } | { error: string } {
  const num = (v?: string) => (v && isValidDecimal(v.trim()) && D(v.trim()).gt(0) ? v.trim() : null);
  const m = (v: string) => formatMoney(v, i.currency);
  if (!i.company.trim()) return { error: "Enter the company." };
  let amount: string, ask: string;
  if (i.kind === "fee_waiver") {
    const a = num(i.amount); if (!a) return { error: "Enter the fee." };
    amount = str2(D(a)); ask = `I was charged a fee of ${m(amount)}${i.when ? ` on ${i.when}` : ""}. I would be grateful if you would waive and refund it as a goodwill gesture.`;
  } else if (i.kind === "outage") {
    const month = num(i.monthly), h = num(i.hours); if (!month || !h) return { error: "Enter the monthly price and hours without service." };
    if (D(h).gt(720)) return { error: "Enter at most 720 hours." };
    amount = outageCredit(month, h); ask = `The service was unavailable for about ${h} hours${i.when ? ` from ${i.when}` : ""}. A pro-rata share of my monthly ${m(str2(D(month)))} is ${m(amount)}. Please credit at least this, plus any compensation your terms provide.`;
  } else {
    const was = num(i.paid), now = num(i.now); if (!was || !now) return { error: "Enter what you paid and the new price." };
    if (D(now).gte(D(was))) return { error: "The new price is not lower." };
    amount = str2(D(was).minus(D(now))); ask = `I paid ${m(str2(D(was)))}${i.when ? ` on ${i.when}` : ""} and the price is now ${m(str2(D(now)))}. If you offer price adjustments, please refund the difference of ${m(amount)}.`;
  }
  return { amount, text: `Subject: ${CLAIM_LABEL[i.kind]}\n\nHello ${i.company.trim()},\n\n${ask}\n\nDate: ${i.today}\nThank you,\n${i.sender || "[Your name]"}` };
}
