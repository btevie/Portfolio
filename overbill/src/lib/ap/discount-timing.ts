import Decimal from "decimal.js";
import { D, round2, str2 } from "../audit/money";
import { parseISO } from "../audit/normalize";
import { balanceDue } from "../bill-ops";
import type { Invoice, ISODate } from "../types";

export type TimingAction = "Capture discount" | "Pay on due date" | "Hold disputed amount";

export interface DiscountTerm { pct: string; days: number; netDays: number | null; source: string }
export type LateFee =
  | { kind: "flat"; amount: string; source: string }
  | { kind: "pct_once"; pct: string; source: string }
  | { kind: "pct_per_month"; pct: string; source: string }
  | { kind: "pct_per_day"; pct: string; source: string };
export interface Terms { discount?: DiscountTerm; lateFee?: LateFee }

const num = (s: string) => s.replace(",", ".");
const DISCOUNT = /(\d{1,2}(?:[.,]\d{1,2})?)\s*%\s*(?:betalingskorting|korting|skonto|early[- ]payment\s+discount|prompt[- ]payment\s+discount|cash\s+discount|discount)\D{0,30}?(\d{1,3})\s*(?:dag|dagen|day|days|tage|tagen)/i;
const SLASH = /\b(\d{1,2}(?:[.,]\d{1,2})?)\s*%?\s*\/\s*(\d{1,3})\s*(?:days?\s*)?[,;]?\s*(?:net|netto|n)\s*[/:]?\s*(\d{1,3})\b/i;
/** "2% 10 days, net 30" and "2% 10, net 30". */
const PCT_DAYS_NET = /\b(\d{1,2}(?:[.,]\d{1,2})?)\s*%\s*(\d{1,3})\s*(?:days?|tage[n]?|dagen)?\s*[,;]?\s*(?:net|netto|n)\s*[/:]?\s*(\d{1,3})\b/i;
/** "Skonto 2% bei Zahlung innerhalb von 10 Tagen", "discount of 2% within 10 days". */
const WORD_FIRST = /(?:skonto|discount|korting|betalingskorting|escompte)\D{0,25}?(\d{1,2}(?:[.,]\d{1,2})?)\s*%\D{0,50}?(\d{1,3})\s*(?:tage[n]?|days?|dag(?:en)?|jours?)/i;
/** "within 10 days 2% discount": only when the text says discount, so a late-fee line is never read as one. */
const DAYS_FIRST = /(?:within|innerhalb(?:\s+von)?|binnen)\s*(\d{1,3})\s*(?:tage[n]?|days?|dag(?:en)?)\D{0,30}?(\d{1,2}(?:[.,]\d{1,2})?)\s*%/i;
const DISC_WORD = /discount|skonto|korting|escompte|sconto|descuento/i;
const LATE_KW = /\b(?:late|overdue|interest|penalty|rente|verzuim|achterstallig|aanmaning|verzug|mahngeb)/i;
const CLAUSES = /[;|]|\.(?=\s)|,\s*(?=late|overdue|interest|penalty|verzug|rente|mahngeb)/i;
const NO_DISCOUNT = /\b(?:no|not|none|without|geen|kein\w*|ohne|sans)\b[^.;|]{0,25}?(?:discount|skonto|korting|escompte|sconto|descuento)|(?:discounts?|skonto|korting)\s+(?:is\s+|are\s+)?(?:not|n't)\b/i;
const PCT = /(\d{1,2}(?:[.,]\d{1,2})?)\s*%/;
const FLAT = /(?:€|\$|£|eur|usd|gbp)\s*(\d{1,6}(?:[.,]\d{1,2})?)|\b(\d{1,6}(?:[.,]\d{1,2})?)\s*(?:€|eur|usd|gbp)\b/i;
const MONTH = /\b(?:per|a|each|every|\/)\s*month\b|\bmonthly\b|per\s+maand|maandelijks|pro\s+monat/i;
const DAY = /\b(?:per|a|each|every|\/)\s*day\b|\bdaily\b|per\s+dag|dagelijks|pro\s+tag/i;

/** The early-payment discount stated in one piece of text, or undefined. Nothing is assumed: a percentage without a number of days is not a discount term. */
export function parseDiscountText(raw: string): DiscountTerm | undefined {
  const src = raw.trim().slice(0, 120);
  const s = SLASH.exec(raw) ?? PCT_DAYS_NET.exec(raw);
  if (s) return { pct: num(s[1]), days: Number(s[2]), netDays: Number(s[3]), source: src };
  const m = DISCOUNT.exec(raw) ?? WORD_FIRST.exec(raw);
  if (m) return { pct: num(m[1]), days: Number(m[2]), netDays: null, source: src };
  // "Within 10 days 2% discount": the discount word, the days and the percentage must sit in one clause, and not be denied ("no discount").
  const r = raw.split(CLAUSES).map((c) => (DISC_WORD.test(c) && !NO_DISCOUNT.test(c) ? DAYS_FIRST.exec(c) : null)).find(Boolean) ?? null;
  return r ? { pct: num(r[2]), days: Number(r[1]), netDays: null, source: src } : undefined;
}

/** Early-payment discount and late-fee rules printed on a bill (line text or the number field). Only what is stated is returned; nothing is assumed. */
export function parseTerms(inv: Invoice): Terms {
  const out: Terms = {};
  const lines = [inv.number, ...(inv.paymentTerms ? [inv.paymentTerms] : []), ...inv.lineItems.map((l) => l.description)];
  for (const raw of lines) {
    if (!out.discount) out.discount = parseDiscountText(raw);
    // A line can carry both terms ("2% within 10 days; late fee 1.5% per month"): read the late-fee clause on its own.
    for (const clause of raw.split(CLAUSES)) {
      if (out.lateFee || !LATE_KW.test(clause) || DISCOUNT.test(clause)) continue;
      const src = clause.trim().slice(0, 120), pct = PCT.exec(clause), flat = FLAT.exec(clause);
      if (pct) out.lateFee = MONTH.test(clause) ? { kind: "pct_per_month", pct: num(pct[1]), source: src } : DAY.test(clause) ? { kind: "pct_per_day", pct: num(pct[1]), source: src } : { kind: "pct_once", pct: num(pct[1]), source: src };
      else if (flat) out.lateFee = { kind: "flat", amount: num(flat[1] ?? flat[2]), source: src };
    }
  }
  return out;
}

const DAY_MS = 86_400_000;
export const addDays = (d: ISODate, n: number): ISODate => new Date(Date.parse(`${d}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
const daysBetween = (a: ISODate, b: ISODate) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY_MS);

/** The late charge on `base` if it is paid `daysLate` days after the due date (0 or less: nothing). A month is each started 30 days. Exact decimals, rounded once to cents. */
export function lateFeeAt(fee: LateFee | undefined, base: Decimal.Value, daysLate: number): string {
  if (!fee || daysLate <= 0) return "0.00";
  const b = D(base as string | Decimal);
  switch (fee.kind) {
    case "flat": return str2(D(fee.amount));
    case "pct_once": return str2(b.times(D(fee.pct)).div(100));
    case "pct_per_month": return str2(b.times(D(fee.pct)).div(100).times(Math.ceil(daysLate / 30)));
    case "pct_per_day": return str2(b.times(D(fee.pct)).div(100).times(daysLate));
  }
}

export interface TimingPlan {
  invoiceId: string;
  action: TimingAction;
  /** The day to pay, or null when a disputed bill should not be paid in full yet. */
  payOn: ISODate | null;
  /** What to pay on that day: the balance less the discount, or just the undisputed part. */
  payAmount: string;
  /** Exact discount kept by paying by `discountEnds`, to the cent. "0.00" when there is none or it is missed. */
  savings: string;
  /** The late charge already due today. */
  penaltyNow: string;
  /** The late charge if the bill is paid 30 days after its due date. */
  penaltyIfLate: string;
  impliedApr: string | null;
  disputed: string;
  discountEnds: ISODate | null;
  terms: Terms;
  reasons: string[];
}

export interface TimingOptions {
  /** Cash on hand and the floor to keep. Without them cash is not considered. */
  cash?: { available: string; buffer: string };
  /** Amounts under open dispute per invoice id (from recovery cases), added to any lines marked hold or dispute. */
  disputedByInvoice?: Record<string, string>;
  /** Yearly return below which a discount is not worth rushing for (percent). */
  hurdleApr?: string;
}

/** The recommended timing for one bill, or null when nothing is left to pay. Pure and deterministic. */
export function planTiming(inv: Invoice, today: ISODate, opts: TimingOptions = {}): TimingPlan | null {
  if (inv.isCredit || inv.paymentStatus === "paid") return null;
  const balance = D(balanceDue(inv));
  if (balance.lte(0)) return null;
  const terms = parseTerms(inv);
  const reasons: string[] = [];
  const lineHeld = inv.lineItems.filter((l) => l.action === "hold" || l.action === "dispute").reduce((a, l) => a.plus(D(l.total)), D(0));
  const disputed = Decimal.min(balance, lineHeld.plus(D(opts.disputedByInvoice?.[inv.id])));
  const payable = balance.minus(disputed);
  const due = parseISO(inv.dueDate) !== null ? inv.dueDate : null;
  const daysPastDue = due ? daysBetween(due, today) : 0;
  const penaltyNow = lateFeeAt(terms.lateFee, payable, daysPastDue);
  const penaltyIfLate = lateFeeAt(terms.lateFee, payable, Math.max(daysPastDue, 30));

  let discountEnds: ISODate | null = null, savings = D(0), apr: Decimal | null = null, open = false;
  const t = terms.discount;
  if (t && D(t.pct).gt(0) && D(t.pct).lte(25) && parseISO(inv.date) !== null) {
    discountEnds = addDays(inv.date, t.days);
    const net = t.netDays ?? (due ? daysBetween(inv.date, due) : null);
    const spread = net !== null ? net - t.days : null;
    const d = D(t.pct).div(100);
    if (spread !== null && spread > 0) apr = d.div(D("1").minus(d)).times(365).div(spread).times(100);
    open = today <= discountEnds && (spread === null || spread > 0);
    savings = round2(payable.times(d));
  }
  const base = { invoiceId: inv.id, penaltyNow, penaltyIfLate, impliedApr: apr ? apr.toFixed(1) : null, disputed: str2(disputed), discountEnds, terms };

  if (disputed.gt(0)) {
    reasons.push(`${str2(disputed)} is held or disputed: pay only the undisputed ${str2(payable)} until it is settled.`);
    if (open && savings.gt(0)) reasons.push(`The ${t!.pct}% discount would be ${str2(savings)} on the undisputed part, if the vendor allows a part payment (ends ${discountEnds}).`);
    if (D(penaltyNow).gt(0)) reasons.push(`A late charge of ${penaltyNow} may already apply. Say in writing that the rest is disputed.`);
    return { ...base, action: "Hold disputed amount", payOn: payable.gt(0) ? (due && due > today ? due : today) : null, payAmount: str2(payable), savings: "0.00", reasons }; // the discount is only conditional here, so no saving is promised
  }

  if (open && savings.gt(0)) {
    const hurdle = D(opts.hurdleApr ?? "5");
    const after = payable.minus(savings);
    if (apr && apr.lt(hurdle)) reasons.push(`The discount is worth only ${apr.toFixed(1)}% a year, below your ${hurdle.toFixed(0)}% bar.`);
    else if (opts.cash && D(opts.cash.available).minus(after).lt(D(opts.cash.buffer))) reasons.push(`Paying ${str2(after)} now would take cash below your ${str2(D(opts.cash.buffer))} buffer.`);
    else {
      reasons.push(`Pay ${str2(after)} by ${discountEnds} to keep ${str2(savings)} (${t!.pct}% off${apr ? `, ${apr.toFixed(1)}% a year` : ""}).`);
      return { ...base, action: "Capture discount", payOn: discountEnds && discountEnds > today ? discountEnds : today, payAmount: str2(after), savings: str2(savings), reasons };
    }
  } else if (t && discountEnds && today > discountEnds) reasons.push(`The ${t.pct}% discount ended ${discountEnds}.`);

  if (daysPastDue > 0) reasons.push(D(penaltyNow).gt(0) ? `Overdue by ${daysPastDue} day${daysPastDue === 1 ? "" : "s"}: a late charge of ${penaltyNow} applies. Pay now.` : `Overdue by ${daysPastDue} day${daysPastDue === 1 ? "" : "s"}. Pay now.`);
  else if (due) reasons.push(`Pay on ${due}, the due date.${D(penaltyIfLate).gt(0) ? ` Paying 30 days late would add ${penaltyIfLate}.` : ""}`);
  else reasons.push("No due date on this bill: check it.");
  return { ...base, action: "Pay on due date", payOn: daysPastDue > 0 || !due ? today : due, payAmount: str2(payable), savings: "0.00", reasons };
}

/** Plans for every unpaid bill: most money first (savings or penalty), then by day. Currencies are never added together. */
export function planAll(invoices: Invoice[], today: ISODate, opts: TimingOptions = {}): { plan: TimingPlan; invoice: Invoice }[] {
  const rows = invoices.flatMap((invoice) => { const plan = planTiming(invoice, today, opts); return plan ? [{ plan, invoice }] : []; });
  const weight = (r: { plan: TimingPlan }) => D(r.plan.savings).plus(D(r.plan.penaltyNow));
  return rows.sort((a, b) => weight(b).comparedTo(weight(a)) || (a.plan.payOn ?? "9999").localeCompare(b.plan.payOn ?? "9999") || a.invoice.id.localeCompare(b.invoice.id));
}

/** Total savings available per currency, exact. */
export function totalsByCurrency(rows: { plan: TimingPlan; invoice: Invoice }[], pick: "savings" | "penaltyNow"): Record<string, string> {
  const m: Record<string, Decimal> = {};
  for (const r of rows) m[r.invoice.currency] = (m[r.invoice.currency] ?? D(0)).plus(D(r.plan[pick]));
  return Object.fromEntries(Object.entries(m).filter(([, v]) => v.gt(0)).map(([c, v]) => [c, str2(v)]));
}
