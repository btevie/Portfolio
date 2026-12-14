import { D, str2 } from "../audit/money";
import { parseISO } from "../audit/normalize";
import { realBills } from "../parity/bills";
import type { AppState, Invoice, ISODate, Rail } from "../types";

/**
 * Billing-channel router. Cancelling at the vendor does nothing when the money moves through Apple, Google, PayPal or a bank mandate:
 * each rail has its own off switch and its own way to get a charge back. Overbill never contacts anyone; it writes the steps and the notice.
 */
export const RAILS: Rail[] = ["apple", "google", "paypal", "direct_debit", "card", "other"];
export const RAIL_LABEL: Record<Rail, string> = { apple: "Apple App Store", google: "Google Play", paypal: "PayPal", direct_debit: "Direct debit (bank)", card: "Card", other: "Other / direct" };
export type DebitScheme = "sepa" | "ach" | "bacs" | "other";

export interface RailGuess { rail: Rail; why: string }
interface Signals { vendorName?: string; text?: string; payMethod?: string; hasIban?: boolean }

/** A best guess from what a bill or statement says. Null when nothing points one way: the person then picks. */
export function detectRail(s: Signals): RailGuess | null {
  const t = `${s.vendorName ?? ""} ${s.text ?? ""}`.toLowerCase();
  if (/apple\.com\/bill|itunes|app ?store|apple services|\bapple\b.*\b(subscription|receipt)|in-app/.test(t)) return { rail: "apple", why: "mentions Apple billing" };
  if (/google ?play|google\s*\*|play store|googleplay/.test(t)) return { rail: "google", why: "mentions Google Play" };
  if (/paypal|\bpp\s*\*/.test(t)) return { rail: "paypal", why: "mentions PayPal" };
  if (s.payMethod === "direct_debit" || /\b(sepa|incasso|direct debit|autopay|ach debit|lastschrift|bacs)\b/.test(t)) return { rail: "direct_debit", why: "paid by direct debit" };
  if (s.payMethod === "card" || /\b(visa|mastercard|amex|credit card|debit card)\b/.test(t)) return { rail: "card", why: "paid by card" };
  if (s.hasIban) return { rail: "direct_debit", why: "a bank account is on the bill" };
  return null;
}

export function detectRailForInvoice(inv: Invoice | undefined): RailGuess | null {
  if (!inv) return null;
  return detectRail({ vendorName: inv.vendorName, text: `${inv.number} ${inv.lineItems.map((l) => l.description).join(" ")}`, payMethod: inv.payDetails?.method, hasIban: !!inv.payDetails?.iban });
}

export const schemeFor = (currency: string): DebitScheme => (currency === "EUR" ? "sepa" : currency === "USD" ? "ach" : currency === "GBP" ? "bacs" : "other");

export interface RailGuide {
  rail: Rail; title: string;
  /** Steps to switch the subscription off, in order. */
  cancel: string[];
  /** What to do so the payment route itself stops working. */
  revoke: string[];
  /** Days from the charge in which a dispute is usually still open. A typical figure: the provider's own terms decide. */
  windowDays: number;
  /** Where a charge after cancelling is challenged. */
  chargeback: string;
}

export function railGuide(rail: Rail, name: string, currency: string, scheme: DebitScheme = schemeFor(currency)): RailGuide {
  switch (rail) {
    case "apple": return { rail, title: "Cancel through Apple", windowDays: 90,
      cancel: ["On the iPhone: Settings, your name, Subscriptions, then " + name + ", then Cancel Subscription. Or on a Mac: App Store, your name, Account Settings, Subscriptions.", "Cancelling in the " + name + " app or on its website does not stop Apple charging you.", "Keep the confirmation email from Apple. Access runs until the paid period ends."],
      revoke: ["No mandate to revoke: Apple bills the card or balance on your Apple account. Check Settings, your name, Payment & Shipping if you want to remove the card."],
      chargeback: "Open reportaproblem.apple.com, sign in, choose the charge, then Report a Problem. If Apple refuses, ask your card issuer to dispute the Apple charge." };
    case "google": return { rail, title: "Cancel through Google Play", windowDays: 60,
      cancel: ["In the Play Store app: your profile picture, Payments & subscriptions, Subscriptions, then " + name + ", then Cancel subscription.", "Cancelling inside the " + name + " app does not stop Google Play charging you.", "Keep the cancellation email. Access runs until the paid period ends."],
      revoke: ["No mandate to revoke: Google bills the payment method on your Google account. Remove it under Payments & subscriptions, Payment methods, if you want a hard stop."],
      chargeback: "Request a refund at support.google.com/googleplay (Request a refund for a subscription). If Google refuses, ask your card issuer or bank to dispute the Google charge." };
    case "paypal": return { rail, title: "Cancel through PayPal", windowDays: 180,
      cancel: ["Log in to PayPal: Settings (gear icon), Payments, Manage automatic payments, then " + name + ", then Cancel automatic payments.", "Cancelling at " + name + " alone can leave the PayPal billing agreement active."],
      revoke: ["Cancelling the automatic payment ends the billing agreement. Check that " + name + " no longer shows as active."],
      chargeback: "Open the Resolution Center in PayPal and report the transaction as unauthorized or as a payment after cancelling. If PayPal declines, the funding card or bank can still be asked to dispute it." };
    case "direct_debit": {
      if (scheme === "sepa") return { rail, title: "Stop a SEPA direct debit", windowDays: 56,
        cancel: ["Cancel with " + name + " in writing and keep the confirmation.", "Tell your bank to block the mandate: most banks let you do this in the app or by phone, and some let you block a creditor by name."],
        revoke: ["Revoke the SEPA mandate with " + name + " and with your bank, in writing, before the next collection date.", "Ask the bank to refuse further collections by this creditor."],
        chargeback: "An authorised SEPA Core debit can be refunded within 8 weeks, no reason needed. An unauthorised one, or one taken after you revoked the mandate, can be refunded for up to 13 months. Ask your bank for a refund (terugboeking / Rückgabe)." };
      if (scheme === "ach") return { rail, title: "Stop an ACH debit", windowDays: 60,
        cancel: ["Cancel with " + name + " in writing and keep the confirmation.", "Send your bank a stop-payment request for the debits. Under Regulation E, tell the bank at least 3 business days before the debit is due."],
        revoke: ["Revoke the authorization with " + name + " in writing and send a copy to your bank.", "Ask the bank to block further debits from " + name + "."],
        chargeback: "Tell your bank within 60 days of the statement that shows the debit: a debit taken after you revoked it is unauthorized and must be investigated." };
      if (scheme === "bacs") return { rail, title: "Cancel a Direct Debit (UK)", windowDays: 60,
        cancel: ["Cancel with " + name + " and ask for written confirmation.", "Then tell your bank to cancel the Direct Debit instruction. The bank must act on your request."],
        revoke: ["Cancelling the instruction with the bank is enough; do it before the next collection date."],
        chargeback: "Under the Direct Debit Guarantee, ask your bank for an immediate refund of any payment taken in error or after you cancelled. Do it as soon as you see it." };
      return { rail, title: "Stop a bank direct debit", windowDays: 56,
        cancel: ["Cancel with " + name + " in writing and keep the confirmation.", "Tell your bank to stop collections by " + name + "."],
        revoke: ["Revoke the debit authorization with " + name + " and your bank, in writing, before the next collection date."],
        chargeback: "Ask your bank for a refund of any debit taken after you cancelled. Rules and time limits differ by country; act within weeks, not months." };
    }
    case "card": return { rail, title: "Cancel a card subscription", windowDays: 120,
      cancel: ["Cancel with " + name + " and keep the confirmation: a screenshot, an email or a reference number.", "Ask in writing that it stops charging the card, and that it confirms the end date."],
      revoke: ["Withdraw the recurring-payment authorization with " + name + " in writing.", "If charges continue, ask your card issuer to stop payments to this merchant. Many issuers can block a merchant or issue a new card number."],
      chargeback: "Ask your card issuer to dispute a charge taken after you cancelled. Give the cancellation proof and the date. Card networks commonly allow about 120 days from the charge; your issuer's own limit may be shorter." };
    default: return { rail, title: "Cancel with the provider", windowDays: 60,
      cancel: ["Cancel with " + name + " in writing and keep the confirmation.", "Ask for the end date and confirm no further charge will be taken."],
      revoke: ["If you pay by bank transfer or standing order, cancel that with your bank too."],
      chargeback: "If a charge is taken after you cancelled, send the cancellation proof to " + name + " first, then to whoever moved the money (your bank or card issuer)." };
  }
}

/** A plain-text notice that withdraws permission to charge, to send to the vendor and the bank or card issuer. Nothing is sent by Overbill. */
export function revocationNotice(p: { rail: Rail; name: string; sender: string; date: ISODate; amount?: string; currency: string; reference?: string; scheme?: DebitScheme }): string {
  const g = railGuide(p.rail, p.name, p.currency, p.scheme);
  const amount = p.amount ? ` of ${str2(D(p.amount))} ${p.currency}` : "";
  const via = p.rail === "apple" || p.rail === "google" || p.rail === "paypal" ? ` ${RAIL_LABEL[p.rail]}` : "";
  return [
    `Subject: Withdrawal of authorisation: ${p.name}`,
    "",
    "Hello,",
    "",
    `With effect from ${p.date} I cancel my subscription to ${p.name} and withdraw my authorisation for any further recurring payment${amount}${via ? ` through${via}` : ""}.${p.reference ? ` Reference: ${p.reference}.` : ""}`,
    "",
    g.revoke.join(" "),
    "",
    "Please confirm in writing that no further charges will be taken. Any charge dated after this notice is unauthorised, and I will dispute it.",
    "",
    "Regards,",
    p.sender || "",
  ].join("\n");
}

export interface ChargeAlert {
  key: string; name: string; rail: Rail; invoiceId: string; invoiceNumber: string; date: ISODate; amount: string; currency: string; cancelledOn: ISODate;
  windowDays: number; deadline: ISODate; daysLeft: number; expired: boolean; chargeback: string;
}
const addDays = (d: ISODate, n: number): ISODate => new Date((parseISO(d) ?? 0) + n * 86_400_000).toISOString().slice(0, 10);

/**
 * Bills dated after the cancellation day (the day the person marked the plan Cancelled) for a subscription the person cancelled. Only subscriptions detected from saved bills can be checked:
 * a plan typed in by hand has no bills to look at.
 */
export function postCancelCharges(state: Pick<AppState, "invoices" | "guard">, subs: { key: string; name: string; vendorId?: string; currency: string }[], cancelledOn: Record<string, ISODate>, asOf: ISODate): ChargeAlert[] {
  const out: ChargeAlert[] = [];
  const now = parseISO(asOf) ?? 0;
  for (const s of subs) {
    const on = cancelledOn[s.key];
    if (!on || !s.vendorId || parseISO(on) === null) continue;
    const saved = state.guard?.rails?.[s.key];
    for (const b of realBills(state.invoices)) {
      if (b.vendorId !== s.vendorId || b.currency !== s.currency || b.date <= on || !D(b.total).gt(0)) continue;
      const rail: Rail = saved ?? detectRailForInvoice(b)?.rail ?? "other";
      const g = railGuide(rail, s.name, s.currency);
      const deadline = addDays(b.date, g.windowDays);
      const daysLeft = Math.round(((parseISO(deadline) ?? 0) - now) / 86_400_000);
      out.push({ key: s.key, name: s.name, rail, invoiceId: b.id, invoiceNumber: b.number, date: b.date, amount: str2(D(b.total)), currency: b.currency, cancelledOn: on, windowDays: g.windowDays, deadline, daysLeft, expired: daysLeft < 0, chargeback: g.chargeback });
    }
  }
  return out.sort((a, b) => Number(a.expired) - Number(b.expired) || a.daysLeft - b.daysLeft);
}
