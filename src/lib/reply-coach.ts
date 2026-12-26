import { formatMoney } from "./audit/money";
import type { RecoveryRecord } from "./types";

export type ReplyKind = "refund" | "partial" | "rejected" | "stalling" | "info_request" | "unclear";
export interface ReplyReading { kind: ReplyKind; label: string; advice: string; draft?: { subject: string; body: string } }

const T = (re: RegExp, s: string) => re.test(s);

/** Rule-based reading of a vendor's reply (Dutch/English). A suggestion to check, never a legal judgement. */
export function readReply(reply: string, r: RecoveryRecord, sender = ""): ReplyReading {
  const s = reply.toLowerCase();
  const amount = formatMoney(r.amount, r.currency);
  const sign = sender ? `\n\nKind regards,\n${sender}` : "\n\nKind regards";
  const re = `Re: ${r.title}`;
  if (s.trim().length < 5) return { kind: "unclear", label: "Nothing to read yet", advice: "Paste the vendor's reply to get a suggested next step." };

  const partial = T(/(gedeeltelijk|partial(ly)?|only .{0,20}(refund|credit)|deel van)/, s);
  if (!partial && T(/(terugbetal|refund|credit(note|nota)?|creditfactuur|crediteren|teruggestort|we hebben .{0,30}(aangepast|gecorrigeerd)|corrected|adjusted)/, s) && !T(/(niet|cannot|can't|unable|geen)\s+.{0,25}(terugbetal|refund|credit)/, s))
    return { kind: "refund", label: "They agree to put it right", advice: "Record the promised amount and when it should arrive, then check your bank or next invoice.", draft: { subject: re, body: `Hello ${r.vendorName} team,\n\nThank you for your reply. Please confirm the exact amount and the date I can expect the refund or credit note for ${amount}.${sign}` } };
  if (partial) return { kind: "partial", label: "Partial offer", advice: "Ask for the basis of the difference, and don't accept as full settlement if you don't agree.", draft: { subject: re, body: `Hello ${r.vendorName} team,\n\nThank you for your offer. I do not accept it as full settlement of the ${amount} in dispute. Please explain on what basis the remainder is not refunded, with reference to the contract terms or tariff.${sign}` } };
  if (T(/(niet gegrond|ongegrond|afgewezen|wijzen .{0,20}af|reject|denied|declined|not eligible|no refund|geen terugbetaling|conform (de )?(voorwaarden|overeenkomst)|in accordance with (our|the) (terms|contract))/, s))
    return { kind: "rejected", label: "They rejected it", advice: "Ask which clause they rely on. If it is not resolved, the ladder moves to a formal notice and then an external dispute body.", draft: { subject: re, body: `Hello ${r.vendorName} team,\n\nI have read your reply but I disagree. Please state exactly which contract clause or published tariff supports the charge of ${amount}, and attach it. Without that I will treat the matter as unresolved and escalate it.${sign}` } };
  if (T(/(meer informatie|aanvullende gegevens|please (provide|send)|kunt u .{0,30}(sturen|toelichten)|klantnummer|customer number|attach|bijlage)/, s))
    return { kind: "info_request", label: "They want more information", advice: "Send what they ask for once, in writing, and keep a copy.", draft: { subject: re, body: `Hello ${r.vendorName} team,\n\nAs requested, I enclose the information on my dispute about ${r.title} (${amount}). Please confirm receipt and when I can expect your decision.${sign}` } };
  if (T(/(in behandeling|wij nemen contact|we are looking into|we will get back|binnen \d+ (werk)?dagen|within \d+ (working )?days|ontvangstbevestiging|received your)/, s))
    return { kind: "stalling", label: "Holding reply", advice: "Note the date and any deadline they give. If it passes with no answer, the day-14 formal notice applies.", draft: { subject: re, body: `Hello ${r.vendorName} team,\n\nThank you for acknowledging my message. Please give me a decision on my dispute about ${r.title} (${amount}) within 14 days of today.${sign}` } };
  return { kind: "unclear", label: "Couldn't tell", advice: "Read it yourself and record what they said. Overbill only recognises common phrases." };
}
