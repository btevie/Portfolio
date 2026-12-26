import type { AuditFinding, Invoice, InvoiceLineItem } from "../../types";
import { earlierSameVendor, netOf } from "../history";
import { isVerified } from "../verified";
import { D, Decimal, formatMoney, str2 } from "../money";
import { daysBetween, normalizeDescription, normalizeVendor, parseISO } from "../normalize";
import { taxFactor, withTax } from "../rules/util";
import type { AuditContext } from "../types";
import { lineIndex, median, tactic } from "./util";

const bill = (i: Invoice) => !i.isCredit && (i.recordKind ?? "bill") === "bill";
const isFee = (l: InvoiceLineItem) => l.kind === "fee" && D(l.total).gt(0);
const dayOf = (iso: string) => Number(iso.slice(8, 10));

/** Every earlier bill of the vendor in any currency, built once per list. */
const anyCurrencyIdx = new WeakMap<Invoice[], Map<string, Invoice[]>>();
function earlierAnyCurrency(inv: Invoice, ctx: AuditContext): Invoice[] {
  let m = anyCurrencyIdx.get(ctx.invoices);
  if (!m) {
    m = new Map();
    for (const o of ctx.invoices) if (bill(o) && isVerified(o)) { const k = normalizeVendor(o.vendorName); const g = m.get(k); if (g) g.push(o); else m.set(k, [o]); }
    for (const g of m.values()) g.sort((a, b) => (parseISO(a.date) ?? 0) - (parseISO(b.date) ?? 0) || a.createdAt - b.createdAt || a.id.localeCompare(b.id));
    anyCurrencyIdx.set(ctx.invoices, m);
  }
  return (m.get(normalizeVendor(inv.vendorName)) ?? []).filter((o) => o.id !== inv.id && (parseISO(o.date) ?? 0) < (parseISO(inv.date) ?? 0));
}

/** A bill's item lines with a quantity, picked out once per bill. */
const itemCache = new WeakMap<Invoice, Invoice["lineItems"]>();
const items = (i: Invoice) => itemCache.get(i) ?? (itemCache.set(i, i.lineItems.filter((l) => l.kind === "item" && D(l.quantity).gt(0))), itemCache.get(i)!);

/** Billing-regime shifts: a change of currency, billing day, pricing model, or a new fee that has turned into a monthly charge. */
export function regimeFindings(inv: Invoice, ctx: AuditContext): AuditFinding[] {
  if (inv.isCredit) return [];
  const out: AuditFinding[] = [];
  const m = (v: Decimal.Value) => formatMoney(v, inv.currency);

  // 1. Currency change: bills in the new currency have no price history at all, so every price check goes quiet.
  const all = earlierAnyCurrency(inv, ctx);
  const tail = all.slice(-2);
  if (tail.length === 2 && tail[0].currency === tail[1].currency && tail[1].currency !== inv.currency) {
    out.push(tactic(inv, {
      ruleId: "unexpected_fee", key: "regime-currency", confidence: "high", severity: "medium",
      title: `Billing currency changed from ${tail[1].currency} to ${inv.currency}`,
      explanation: `${inv.vendorName} billed in ${tail[1].currency} on ${tail[0].date} and ${tail[1].date}. This bill is in ${inv.currency}. Price checks cannot compare across currencies, so the usual comparison is off for this bill.`,
      expected: `${tail[1].currency}`, actual: inv.currency,
      evidence: [`${tail[0].number}: ${formatMoney(tail[0].total, tail[0].currency)}`, `${tail[1].number}: ${formatMoney(tail[1].total, tail[1].currency)}`, `${inv.number}: ${m(inv.total)}`],
      why: "The currency printed on the last two bills differs from this one.",
      uncertainty: "You may have moved country or plan. A card conversion spread can hide in the new currency.",
      action: "Ask the vendor to confirm the change, and compare the converted amount with your usual price.",
    }));
  }

  const prior = earlierSameVendor(inv, ctx).filter(bill);
  const date = parseISO(inv.date);
  const gaps = prior.slice(1).map((p, i) => daysBetween(parseISO(prior[i].date) ?? 0, parseISO(p.date) ?? 0));
  const monthly = prior.length >= 4 && gaps.length >= 3 && median(gaps) >= 25 && median(gaps) <= 35;

  // 2. Billing-day drift: a steady bill day that moves.
  if (monthly && date !== null) {
    const base = prior.slice(0, 4).map((p) => dayOf(p.date));
    const steady = Math.max(...base) - Math.min(...base) <= 2;
    const usual = median(base);
    const shift = dayOf(inv.date) - usual;
    if (steady && Math.abs(shift) >= 5 && Math.abs(shift) <= 20) {
      out.push(tactic(inv, {
        ruleId: "dates", key: "regime-billing-day", confidence: "medium", severity: "low",
        title: `Billing day moved from about day ${Math.round(usual)} to day ${dayOf(inv.date)}`,
        explanation: `The first four bills from ${inv.vendorName} came on day ${Math.min(...base)} to ${Math.max(...base)} of the month. This one is dated ${shift > 0 ? `${shift} days later` : `${-shift} days earlier`}.`,
        expected: `Day ${Math.round(usual)}`, actual: `Day ${dayOf(inv.date)}`,
        evidence: prior.slice(0, 4).map((p) => `${p.number}: ${p.date}`).concat(`${inv.number}: ${inv.date}`),
        why: "The bill day was steady and has moved by five days or more.",
        uncertainty: "A plan change or a month-end weekend can move the date once without any problem.",
        action: shift < 0 ? "Check you are not billed more often than before." : "Check the service period on the bill and that the move did not skip a period.",
      }));
    }
  }

  // 3. A fee line that is now a monthly charge: on the last bill too, never before it.
  const last = prior[prior.length - 1];
  if (prior.length >= 4 && last) {
    const older = prior.slice(0, -1);
    for (const l of inv.lineItems) {
      if (!isFee(l)) continue;
      const k = normalizeDescription(l.description);
      if (!lineIndex(last).has(k) || older.some((p) => lineIndex(p).has(k))) continue;
      const per = withTax(D(l.total), taxFactor(inv, l.taxRate));
      out.push(tactic(inv, {
        ruleId: "unexpected_fee", key: `regime-recurring-${l.id}`, confidence: "medium", severity: "medium",
        title: `New fee is now recurring: "${l.description}"`,
        explanation: `"${l.description}" was not on any of the ${older.length} bills before ${last.number}. It is on ${last.number} and again on this bill, so it has become part of the regular charge.`,
        expected: "No such line", actual: m(l.total),
        evidence: [`First seen on ${last.number}, ${last.date}`, `Again on ${inv.number}, ${inv.date}`, ...(monthly ? [`Over 12 bills: ${m(D(per).times(12))} including tax`] : [])],
        why: "A line absent from several bills, then on two in a row, is a new recurring charge.",
        uncertainty: "It may belong to a plan change you agreed to.",
        action: "Ask what the fee covers and when it was agreed. If you did not agree, ask for the amounts back.",
        amount: per,
      }));
    }
  }

  // 4. Pricing model: a steady flat bill turns metered, or a metered bill turns flat.
  if (prior.length >= 3) {
    const base = prior.slice(-3);
    const flat = (i: Invoice) => items(i).length > 0 && items(i).every((l) => D(l.quantity).eq(1));
    const nets = base.map((p) => netOf(p));
    if (base.every(flat) && nets.every((n) => n.eq(nets[0])) && items(inv).some((l) => !D(l.quantity).eq(1))) {
      const metered = items(inv).filter((l) => !D(l.quantity).eq(1));
      out.push(tactic(inv, {
        ruleId: "unexpected_fee", key: "regime-model-metered", confidence: "medium", severity: "medium",
        title: "Billing changed from a flat price to per-unit pricing",
        explanation: `The last 3 bills were the same flat amount (${m(nets[0])} before tax). This bill charges per unit: ${metered.map((l) => `${l.quantity} × ${m(l.unitPrice)}`).join(", ")}.`,
        expected: `Flat ${m(nets[0])}`, actual: `${m(netOf(inv))} for usage`,
        evidence: base.map((p) => `${p.number}: ${m(netOf(p))}`).concat(metered.map((l) => `"${l.description}": ${l.quantity} × ${l.unitPrice}`)),
        why: "Every earlier line had quantity 1 and an identical net total. This bill has measured quantities.",
        uncertainty: "You may have moved to a usage plan. Bills can now vary without any single line being an error.",
        action: "Ask whether you changed plan, and compare the new pricing with your contract.",
        amount: str2(Decimal.max(netOf(inv).minus(nets[0]), 0)),
      }));
    }
    const varied = (k: string) => new Set(base.map((p) => { const x = items(p).find((l) => normalizeDescription(l.description) === k); return x ? D(x.quantity).toString() : "-"; }));
    const meteredKeys = items(base[0]).map((l) => normalizeDescription(l.description)).filter((k) => { const v = varied(k); return !v.has("-") && v.size >= 2 && base.every((p) => items(p).some((l) => normalizeDescription(l.description) === k && !D(l.quantity).eq(1))); });
    if (meteredKeys.length && flat(inv) && !items(inv).some((l) => meteredKeys.includes(normalizeDescription(l.description)) && !D(l.quantity).eq(1))) {
      out.push(tactic(inv, {
        ruleId: "unexpected_fee", key: "regime-model-flat", confidence: "medium", severity: "low",
        title: "Billing changed from per-unit pricing to a flat amount",
        explanation: `The last 3 bills charged by measured quantity. This bill has only quantity-1 lines, so you can no longer see how much was used.`,
        expected: "Measured quantities", actual: `Flat ${m(netOf(inv))}`,
        evidence: base.map((p) => `${p.number}: ${items(p).map((l) => `${l.quantity} × ${l.unitPrice}`).join(", ")}`).concat(`${inv.number}: ${items(inv).map((l) => `${l.quantity} × ${l.unitPrice}`).join(", ")}`),
        why: "The quantity lines that varied each month are gone.",
        uncertainty: "A flat plan can be cheaper. Compare against what the usage would have cost.",
        action: "Ask for the usage behind the flat amount.",
      }));
    }
  }
  return out;
}
