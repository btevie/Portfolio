import { normalizeDescription, parseISO } from "../audit/normalize";
import { isSimulated } from "../evidence";
import { baseService } from "../domain/tariff-rules";
import type { Invoice, Vendor } from "../types";

export type BillCategory = "utility" | "telecom" | "medical" | "subscription" | "general";
export const CATEGORY_LABEL: Record<BillCategory, string> = { utility: "Utility", telecom: "Telecom", medical: "Medical / EOB", subscription: "Subscription", general: "General invoice" };

const UTILITY = /\b(kwh|electricity|elektriciteit|stroom|gas|water|energy|energie|netbeheer|heating|warmte|sewer)\b/i;
const TELECOM = /\b(mobile|mobiel|broadband|internet|fib(re|er)|glasvezel|sim|roaming|telecom|data bundle|static ip)\b/i;
const SUBSCRIPTION = /\b(subscription|abonnement|plan|membership|licen[cs]es?|seats?|pro-? ?plan|monthly fee)\b/i;

export function billCategory(inv: Invoice, vendor?: Vendor): BillCategory {
  if (inv.medical || vendor?.category === "Medical") return "medical";
  const text = `${inv.vendorName} ${inv.lineItems.map((l) => l.description).join(" ")}`;
  if (vendor?.category === "Telecom") return "telecom";
  if (UTILITY.test(text)) return "utility";
  if (TELECOM.test(text)) return "telecom";
  if (vendor?.category === "Software" || vendor?.category === "Workspace" || SUBSCRIPTION.test(text)) return "subscription";
  return "general";
}

/** Real bills only: no credit notes, no simulated reads. Oldest first. */
export const realBills = (invoices: Invoice[]) => invoices
  .filter((i) => !i.isCredit && !isSimulated(i) && !i.voided && parseISO(i.date) !== null)
  .sort((a, b) => a.date.localeCompare(b.date) || a.createdAt - b.createdAt);

export const earlierBills = (inv: Invoice, invoices: Invoice[]) => realBills(invoices).filter((i) => i.id !== inv.id && i.vendorId === inv.vendorId && i.currency === inv.currency
  && (i.date < inv.date || (i.date === inv.date && i.createdAt < inv.createdAt)));

export const serviceKey = (description: string) => baseService(description) || normalizeDescription(description);
