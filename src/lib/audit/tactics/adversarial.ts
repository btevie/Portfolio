import type { AuditFinding, Invoice, InvoiceLineItem } from "../../types";
import { earlierSameVendor, isDuplicateCopy, isEarlier, netOf } from "../history";
import { isVerified } from "../verified";
import { D, Decimal, formatMoney, str2, sum } from "../money";
import { daysBetween, normalizeDescription, normalizeInvoiceNumber, normalizeVendor, parseISO } from "../normalize";
import { taxFactor, withTax } from "../rules/util";
import type { AuditContext } from "../types";
import { lineIndex, parsePeriod, tactic } from "./util";

const TRIAL = /\b(trial|proef(periode)?|free|gratis|intro(ductory)?|test(periode)?)\b/i;
const ANNUAL = /\b(annual(ly)?|yearly|per year|twelve[- ]months?|12[- ]months?|jaar(lijks)?|per jaar)\b/i;
const WAIVE = /\b(waive[dr]?|kwijtschelding|kwijtgescholden)\b/i;
const NEW_FEE = /\b(set[- ]?up|activation|activatie|connection|aansluit\w*|admin\w*|handling|processing|service|onboarding)\b/i;
const NUM = String.raw`(\d+(?:[.,]\d{1,2})?)`;
const WAS_RX = new RegExp(String.raw`~~\s*${NUM}\s*~~|\b(?:was|instead of|normally|regular(?: price)?|rrp|list price|voorheen|normaal)\b\s*[:€$£]?\s*${NUM}`, "gi");

const amountOf = (raw: string): Decimal => D(raw.replace(",", "."));
const medianD = (v: Decimal[]): Decimal => { const s = [...v].sort((a, b) => a.cmp(b)); const h = s.length >> 1; return s.length % 2 ? s[h] : s[h - 1].plus(s[h]).div(2); };
const bill = (i: Invoice) => !i.isCredit && (i.recordKind ?? "bill") === "bill";

/** Cached lookup of every bill of a vendor on one day, built once per invoice list. */
const dayIdx = new WeakMap<Invoice[], Map<string, Invoice[]>>();
function sameDayBills(inv: Invoice, ctx: AuditContext): Invoice[] {
  let m = dayIdx.get(ctx.invoices);
  if (!m) {
    m = new Map();
    for (const o of ctx.invoices) {
      if (!isVerified(o)) continue;
      if (!bill(o)) continue;
      const k = `${normalizeVendor(o.vendorName)}|${o.currency}|${o.date}`;
      const g = m.get(k); if (g) g.push(o); else m.set(k, [o]);
    }
    dayIdx.set(ctx.invoices, m);
  }
  return m.get(`${normalizeVendor(inv.vendorName)}|${inv.currency}|${inv.date}`) ?? [];
}

const seqOf = (number: string): { prefix: string; num: number } | null => {
  const m = /^(.*?)(\d{3,12})$/.exec(number.normalize("NFKC").toUpperCase().replace(/\s+/g, ""));
  return m ? { prefix: m[1], num: Number(m[2]) } : null;
};

/** Adversarial billing: trial-to-annual lump sums, salami-sliced same-day splits, illusory "was" prices and credits, and invoice numbers that run backwards. */
export function adversarialFindings(inv: Invoice, ctx: AuditContext): AuditFinding[] {
  if (inv.isCredit) return [];
  const out: AuditFinding[] = [];
  const m = (v: Decimal.Value) => formatMoney(v, inv.currency);
  const earlier = earlierSameVendor(inv, ctx).filter(bill);

  // 1. Trial-to-annual: only trial-sized bills so far, then one lump sum for a year.
  const recent = earlier.slice(-3);
  const last = recent[recent.length - 1];
  const lastT = last ? parseISO(last.date) : null, nowT = parseISO(inv.date);
  const trialOnly = recent.length > 0 && recent.every((p) => D(p.total).lte(1) || p.lineItems.some((l) => TRIAL.test(l.description)));
  if (trialOnly && lastT !== null && nowT !== null && daysBetween(lastT, nowT) <= 60) {
    const priorMax = recent.reduce((a, p) => Decimal.max(a, netOf(p)), D(0));
    for (const l of inv.lineItems) {
      if (l.kind !== "item" || !D(l.total).gt(0)) continue;
      const period = parsePeriod(l.description);
      if (!(ANNUAL.test(l.description) || (period && period.days >= 300))) continue;
      if (!D(l.total).gte(Decimal.max(priorMax.times(10), 10))) continue;
      const amt = withTax(D(l.total), taxFactor(inv, l.taxRate));
      out.push(tactic(inv, {
        ruleId: "unexpected_fee", key: `trial-annual-${l.id}`, confidence: "medium", severity: "high",
        title: `Trial converted to a full-year charge: "${l.description}"`,
        explanation: `Earlier bills from ${inv.vendorName} were trial-sized (at most ${m(priorMax)} before tax). This one bills ${m(l.total)} for a year in one go.`,
        expected: `${m(priorMax)} or a reminder before the first full charge`, actual: m(l.total),
        evidence: [`Last trial-sized bill: ${last.number} on ${last.date}, ${m(last.total)}`, `This line: "${l.description}", ${m(l.total)} before tax`, "A trial normally ends with a notice before the first full charge."],
        why: "The bill history shows only trial amounts and the line itself says it covers a year.",
        uncertainty: "If you chose the annual plan when the trial ended, this is expected.",
        action: "If you did not choose annual billing, ask for a refund as a cancelled trial and ask for monthly billing.",
        amount: amt,
      }));
    }
  }

  // 2. Salami slicing: one vendor splits a bigger charge into several small bills on the same day.
  const group = sameDayBills(inv, ctx).filter((o) => o.id === inv.id || (!isDuplicateCopy(o, inv) && normalizeInvoiceNumber(o.number) !== normalizeInvoiceNumber(inv.number)));
  const history = earlier.filter((p) => p.date < inv.date);
  if (group.length >= 3 && history.length >= 2 && group.every((o) => o.id === inv.id || isEarlier(o, inv))) {
    const med = medianD(history.map((p) => D(p.total)));
    const combined = sum(group.map((o) => D(o.total)));
    if (med.gt(0) && group.every((o) => D(o.total).lt(med.times("0.6"))) && combined.gte(med.times("1.5"))) {
      out.push(tactic(inv, {
        ruleId: "duplicate_invoice", key: "salami", confidence: "medium", severity: "medium",
        title: `${group.length} separate bills from ${inv.vendorName} on ${inv.date} add up to ${m(combined)}`,
        explanation: `Your usual bill from this vendor is about ${m(med)}. Here ${group.length} smaller bills arrive on one day, each well under that, together ${m(combined)}.`,
        expected: `One bill of about ${m(med)}`, actual: `${group.length} bills totalling ${m(combined)}`,
        evidence: group.map((o) => `${o.number}: ${m(o.total)}`).concat(`Median of ${history.length} earlier bills: ${m(med)}`),
        why: "Several small bills on one day, each under the usual size, can slip past a per-bill check.",
        uncertainty: "A genuine batch of separate orders looks the same. Check each bill against what you ordered.",
        action: "Ask for one itemised statement for that day and compare it with what you ordered.",
        amount: str2(combined.minus(med)),
      }));
    }
  }

  // 3. Illusory strikethrough price: a "was" price that earlier bills never charged.
  for (const l of inv.lineItems) {
    if (l.kind !== "item" || !D(l.quantity).gt(0)) continue;
    WAS_RX.lastIndex = 0;
    const hit = WAS_RX.exec(l.description);
    if (!hit) continue;
    const was = amountOf(hit[1] ?? hit[2]);
    const unit = D(l.unitPrice);
    if (!was.gt(unit)) continue;
    const key = normalizeDescription(l.description.replace(WAS_RX, " "));
    let before: InvoiceLineItem | undefined;
    for (let i = earlier.length - 1; i >= 0 && !before; i--) before = earlier[i].lineItems.find((x) => x.kind === "item" && normalizeDescription(x.description.replace(WAS_RX, " ")) === key) ?? lineIndex(earlier[i]).get(key);
    if (!before || !was.gt(D(before.unitPrice).times("1.05"))) continue;
    out.push(tactic(inv, {
      ruleId: "unexpected_fee", key: `fake-was-${l.id}`, confidence: "medium", severity: "medium",
      title: `"Was" price was never charged: "${l.description}"`,
      explanation: `The line shows a crossed-out price of ${m(was)}, so ${m(was.minus(unit))} looks like a saving. Earlier bills charged ${m(before.unitPrice)}, so the real change is ${formatMoney(unit.minus(D(before.unitPrice)), inv.currency, { signed: true })}.`,
      expected: `Reference price ${m(before.unitPrice)}`, actual: `Reference price shown ${m(was)}`,
      evidence: [`Shown: was ${m(was)}, now ${m(unit)}`, `Earlier bill ${lastBillNumber(earlier, before)}: ${m(before.unitPrice)} per unit`],
      why: "A saving measured against a price you never paid is not a saving.",
      uncertainty: "The vendor may have a list price that was never billed to you.",
      action: "Compare the unit price with your earlier bills, not with the crossed-out one.",
    }));
  }

  // 4. Illusory credit: a discount that exactly cancels a fee added on the same bill.
  if (earlier.length >= 2) {
    const known = (l: InvoiceLineItem) => earlier.some((p) => lineIndex(p).has(normalizeDescription(l.description)));
    const credits = inv.lineItems.filter((l) => D(l.total).lt(0) && !WAIVE.test(l.description)).map((l) => ({ id: l.id, label: l.description, amt: D(l.total).abs() }));
    if (D(inv.discounts).gt(0) && !credits.length) credits.push({ id: "discounts", label: "Discounts", amt: D(inv.discounts) });
    for (const c of credits) {
      const fee = inv.lineItems.find((l) => D(l.total).gt(0) && (l.kind === "fee" || NEW_FEE.test(l.description)) && D(l.total).eq(c.amt) && !known(l));
      if (!fee) continue;
      out.push(tactic(inv, {
        ruleId: "unexpected_fee", key: `fake-credit-${c.id}`, confidence: "medium", severity: "low",
        title: `Discount only cancels a new fee: "${c.label}" against "${fee.description}"`,
        explanation: `A discount of ${m(c.amt)} exactly offsets the new line "${fee.description}" (${m(fee.total)}). The bill shows a saving, but you pay the same as without both.`,
        expected: "A discount on the usual price", actual: `Fee and discount of ${m(c.amt)} that net to zero`,
        evidence: [`Fee line: "${fee.description}", ${m(fee.total)}`, `Credit line: "${c.label}", ${m(c.amt)}`, "The fee did not appear on earlier bills."],
        why: "The two amounts are equal to the cent and the fee is new.",
        uncertainty: "It may be a real promotion that waives a one-off fee. Nothing extra is charged.",
        action: "Do not count this as a saving; check that the fee does not return next month.",
      }));
    }
  }

  // 5. Invoice numbers that run backwards while the dates move forward.
  const mine = seqOf(inv.number);
  if (mine) {
    const own = normalizeInvoiceNumber(inv.number);
    const worse = earlier
      .filter((o) => o.date < inv.date && !isDuplicateCopy(o, inv) && normalizeInvoiceNumber(o.number) !== own)
      .map((o) => ({ o, s: seqOf(o.number) }))
      .filter((x): x is { o: Invoice; s: { prefix: string; num: number } } => x.s !== null && x.s.prefix === mine.prefix && x.s.num > mine.num)
      .sort((a, b) => b.s.num - a.s.num)[0];
    if (worse) {
      out.push(tactic(inv, {
        ruleId: "dates", key: "sequence", confidence: "low", severity: "low",
        title: `Invoice number ${inv.number} is lower than ${worse.o.number}, but dated later`,
        explanation: `${inv.vendorName} numbered ${worse.o.number} on ${worse.o.date}. This bill is dated ${inv.date} and has a lower number, so numbering and dates disagree.`,
        expected: `A number above ${worse.o.number}`, actual: inv.number,
        evidence: [`Earlier: ${worse.o.number}, ${worse.o.date}`, `This bill: ${inv.number}, ${inv.date}`],
        why: "Numbers normally rise with the date. A lower number on a later date can mean a back-dated or re-issued bill.",
        uncertainty: "Vendors reset numbering each year or run several series. Compare with the other bills first.",
        action: "Ask the vendor whether this bill replaces an earlier one or belongs to another numbering series.",
      }));
    }
  }
  return out;
}

const lastBillNumber = (bills: Invoice[], l: InvoiceLineItem): string => bills.find((b) => b.lineItems.includes(l))?.number ?? "earlier";
