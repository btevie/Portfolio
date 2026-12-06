import { D, Decimal, isValidDecimal, str2 } from "../audit/money";
import { normalizeDescription, parseISO } from "../audit/normalize";
import { realBills } from "../parity/bills";
import type { AppState, Deal, DealKind, Invoice, ISODate } from "../types";

/**
 * Promised vs actual: a deal stays on watch until the vendor's next bill shows it, to the exact cent.
 * The state is derived from the bills on every read, so a late import, a corrected bill or a deleted bill is always reflected.
 */
export type DealState = "waiting" | "verified" | "short" | "missed" | "lapsed";
export const DEAL_LABEL: Record<DealKind, string> = { discount: "Discount on each bill", fee_waiver: "Fee waived", credit: "Credit memo" };
export const STATE_LABEL: Record<DealState, string> = {
  waiting: "Waiting for the next bill", verified: "Landed", short: "Applied in part", missed: "Not applied", lapsed: "Applied once, then dropped",
};

export interface DealCheck {
  invoiceId: string; date: ISODate; number: string;
  /** What the deal should be worth on this bill, and what actually showed up. */
  expected: string; landed: string; shortfall: string; ok: boolean; evidence: string;
  /** The bill shows no fee line, but the fee's words were never seen on an earlier bill, so the waiver cannot be confirmed. Not counted as money kept. */
  unconfirmed?: boolean;
}
export interface DealStatus {
  deal: Deal; state: DealState; checks: DealCheck[];
  /** Total that actually showed up across checked bills, counting only what the deal promised for each. */
  landedTotal: string;
  /** True while the person still needs to act: a failed check they have not set aside. */
  open: boolean;
  /** Days since the promise with no bill to check. */
  waitingDays: number | null;
  shortfall: string;
  latest?: DealCheck;
}

/** How many bills after the promise a recurring discount is followed. A one-off is checked on the first bill only. */
const FOLLOW_BILLS = 6;
const day = (d: ISODate) => parseISO(d) ?? 0;

export function validateDeal(d: Pick<Deal, "kind" | "amount" | "currency" | "promisedOn" | "referenceTotal" | "feeMatch" | "promoMonths" | "baseMonthly" | "newMonthly" | "standardMonthly">): string | null {
  if (!["discount", "fee_waiver", "credit"].includes(d.kind)) return "Choose what was promised.";
  if (!isValidDecimal(d.amount) || !D(d.amount).gt(0)) return "Enter the promised amount as a plain number, such as 12.50.";
  if (parseISO(d.promisedOn) === null) return "Enter the day it was promised.";
  if (d.kind === "discount" && (!d.referenceTotal || !isValidDecimal(d.referenceTotal) || !D(d.referenceTotal).gt(0))) return "Enter what the last bill came to, so the next one can be compared.";
  if (d.kind === "discount" && d.referenceTotal && D(d.amount).gte(D(d.referenceTotal))) return "The cut has to be smaller than the bill.";
  if (d.kind === "fee_waiver" && !(d.feeMatch && normalizeDescription(d.feeMatch).length >= 3)) return "Enter a few words from the fee's line on the bill, so it can be found.";
  for (const [label, v] of [["old monthly price", d.baseMonthly], ["new monthly price", d.newMonthly], ["price after the promo", d.standardMonthly]] as const)
    if (v !== undefined && v !== "" && (!isValidDecimal(v) || !D(v).gte(0))) return `Enter the ${label} as a plain number.`;
  if (d.promoMonths !== undefined && (!Number.isInteger(d.promoMonths) || d.promoMonths < 0 || d.promoMonths > 120)) return "Promo length is a whole number of months.";
  return null;
}

const negLines = (b: Invoice) => b.lineItems.filter((l) => D(l.total).lt(0));
const negSum = (b: Invoice) => negLines(b).reduce((a, l) => a.plus(D(l.total).abs()), D(0));

function checkBill(deal: Deal, bill: Invoice, invoices: Invoice[]): DealCheck {
  const amount = D(deal.amount);
  let landed = D(0);
  let evidence = "";
  let unconfirmed = false;
  if (deal.kind === "discount") {
    const expectedTotal = D(deal.referenceTotal).minus(amount);
    landed = D(deal.referenceTotal).minus(D(bill.total));
    evidence = `Bill total ${str2(D(bill.total))} against ${str2(D(deal.referenceTotal))} before the deal (promised ${str2(expectedTotal)}).`;
  } else if (deal.kind === "fee_waiver") {
    const needle = normalizeDescription(deal.feeMatch ?? "");
    const fee = bill.lineItems.filter((l) => D(l.total).gt(0) && needle && normalizeDescription(l.description).includes(needle)).reduce((a, l) => a.plus(D(l.total)), D(0));
    const offset = bill.lineItems.filter((l) => D(l.total).lt(0) && needle && normalizeDescription(l.description).includes(needle)).reduce((a, l) => a.plus(D(l.total).abs()), D(0));
    const charged = Decimal.max(fee.minus(offset), 0);
    landed = amount.minus(charged);
    const seenBefore = fee.isZero() && !!needle && invoices.some((i) => !i.isCredit && i.vendorId === deal.vendorId && i.currency === deal.currency && i.date < bill.date && i.lineItems.some((l) => D(l.total).gt(0) && normalizeDescription(l.description).includes(needle)));
    unconfirmed = fee.isZero() && !seenBefore;
    evidence = unconfirmed ? `No "${deal.feeMatch}" line on this bill, but that wording was not on any earlier bill either, so check the words match the fee.` : fee.isZero() ? `No "${deal.feeMatch}" line on this bill.` : `"${deal.feeMatch}" is on the bill for ${str2(fee)}${offset.gt(0) ? `, offset by ${str2(offset)}` : ""}.`;
  } else {
    const notes = invoices.filter((i) => i.isCredit && i.vendorId === deal.vendorId && i.currency === deal.currency && i.date >= deal.promisedOn).reduce((a, i) => a.plus(D(i.total)), D(0));
    const lines = negSum(bill);
    landed = Decimal.max(notes, lines);
    evidence = lines.gt(0) ? `Credit lines on the bill add up to ${str2(lines)}.` : notes.gt(0) ? `Credit notes from this vendor add up to ${str2(notes)}.` : "No credit line or credit note.";
  }
  const capped = Decimal.min(Decimal.max(landed, 0), amount);
  // Exact cents: a bill that gives back 11.99 of a promised 12.00 is short, not "close enough".
  const ok = D(str2(landed)).gte(D(str2(amount)));
  return { invoiceId: bill.id, date: bill.date, number: bill.number, expected: str2(amount), landed: str2(capped), shortfall: str2(amount.minus(capped)), ok, evidence, ...(unconfirmed ? { unconfirmed } : {}) };
}

/** Bills that can show the deal: the vendor's real bills in the deal's currency, dated after the promise day (a bill dated the same day is usually the one the deal was struck on), oldest first. */
export function billsAfter(deal: Deal, invoices: Invoice[]): Invoice[] {
  return realBills(invoices).filter((b) => b.vendorId === deal.vendorId && b.currency === deal.currency && b.date > deal.promisedOn);
}

export function dealStatus(deal: Deal, invoices: Invoice[], asOf: ISODate): DealStatus {
  const bills = billsAfter(deal, invoices).slice(0, deal.kind === "discount" ? FOLLOW_BILLS : 1);
  const checks = bills.map((b) => checkBill(deal, b, invoices));
  const latest = checks[checks.length - 1];
  let state: DealState;
  if (!latest) state = "waiting";
  else if (latest.ok) state = "verified";
  else if (checks.slice(0, -1).some((c) => c.ok)) state = "lapsed";
  else state = D(latest.landed).gt(0) ? "short" : "missed";
  const failing = state === "short" || state === "missed" || state === "lapsed";
  const landedTotal = checks.filter((c) => !c.unconfirmed).reduce((a, c) => a.plus(D(c.landed)), D(0));
  const waitingDays = latest ? null : Math.max(0, Math.round((day(asOf) - day(deal.promisedOn)) / 86_400_000));
  return { deal, state, checks, landedTotal: str2(landedTotal), open: failing && deal.ack !== latest?.invoiceId, waitingDays, shortfall: latest && failing ? latest.shortfall : "0.00", latest };
}

export function dealStatuses(state: Pick<AppState, "invoices" | "guard">, asOf: ISODate): DealStatus[] {
  return (state.guard?.deals ?? []).map((d) => dealStatus(d, state.invoices, asOf))
    .sort((a, b) => Number(b.open) - Number(a.open) || b.deal.promisedOn.localeCompare(a.deal.promisedOn));
}

/** Deals whose alert is open: the vendor did not apply what it promised, and the person has not set that bill aside. */
export const openDealAlerts = (state: Pick<AppState, "invoices" | "guard">, asOf: ISODate) => dealStatuses(state, asOf).filter((s) => s.open);

export function dealLetter(s: DealStatus, sender: string): string {
  const d = s.deal, l = s.latest;
  const what = d.kind === "discount" ? `a reduction of ${str2(D(d.amount))} ${d.currency} on each bill` : d.kind === "fee_waiver" ? `a waiver of the "${d.feeMatch}" fee (${str2(D(d.amount))} ${d.currency})` : `a credit of ${str2(D(d.amount))} ${d.currency}`;
  return [
    `Subject: ${d.vendorName}: the agreed ${d.kind === "credit" ? "credit" : d.kind === "fee_waiver" ? "fee waiver" : "discount"} is missing from my bill`,
    "",
    `Hello,`,
    "",
    `On ${d.promisedOn} you agreed to ${what}. ${l ? `Bill ${l.number} (${l.date}) does not show it in full: ${l.evidence} The amount still owed to me is ${l.shortfall} ${d.currency}.` : "I have not yet seen it on a bill."}`,
    "",
    `Please apply it and send a corrected bill or credit note. If you disagree, send me the written record of what was agreed.`,
    "",
    `Thank you,`,
    sender || "",
  ].join("\n");
}
