import { D, Decimal } from "../audit/money";
import { baseService } from "../domain/tariff-rules";
import type { Invoice } from "../types";
import { billsByVendor, cents, dayDiff, fromCents, make, median, money, powerOfTen, type ReconFinding } from "./common";

const LABEL = /\b(k?wh|mwh|gwh|kb|mb|gb|tb|mg|g|kg|ml|cl|l|min(?:ute)?s?|h(?:ou)?rs?|hours?|m2|m3|mm|cm|m|km)\b/i;
const LABEL_G = new RegExp(LABEL.source, "gi");
/** The service a line is about, with any unit word removed, so a unit change does not look like a different service. */
const svc = (d: string) => baseService(d.replace(LABEL_G, " "));
const label = (d: string) => LABEL.exec(d)?.[1].toLowerCase().replace(/^(min(?:ute)?s?)$/, "min").replace(/^(h(?:ou)?rs?|hours?)$/, "h");

/* ───────────── unit and scale slips ───────────── */
/** A line whose total is a power of ten away from quantity x unit price (a slipped decimal), and a quantity or price that jumps by a power of ten against the earlier bills. */
export function unitScale(invoices: Invoice[]): ReconFinding[] {
  const out: ReconFinding[] = [];
  for (const bills of billsByVendor(invoices).values()) {
    for (let i = 0; i < bills.length; i++) {
      const inv = bills[i];
      // 1. Inside one line.
      for (const l of inv.lineItems) {
        if (l.kind !== "item" || D(l.total).lte(0) || D(l.quantity).lte(0) || D(l.unitPrice).lte(0)) continue;
        const calc = D(l.quantity).times(l.unitPrice), k = powerOfTen(D(l.total).div(calc), 0.005);
        if (k === null) continue;
        const over = cents(D(l.total).minus(calc));
        out.push(make(inv, { key: `${inv.id}:${l.id}:line`, kind: "unit_scale", severity: k > 0 ? "high" : "low", title: `Decimal slip on "${l.description}"`,
          detail: `${l.quantity} x ${money(l.unitPrice, inv.currency)} is ${money(calc.toFixed(2), inv.currency)}, but the line says ${money(l.total, inv.currency)}: exactly ${k > 0 ? "x" : "÷"}${10 ** Math.abs(k)}.`,
          expected: money(calc.toFixed(2), inv.currency), actual: money(l.total, inv.currency), amount: over > 0 ? fromCents(over) : "0.00", evidence: [`Line: ${l.quantity} x ${l.unitPrice} = ${l.total}`], uncertainty: "A unit the bill prints elsewhere (for example per 1,000) could explain the factor." }));
      }
      // 2. Against earlier bills (needs two to build a baseline).
      if (i < 2) continue;
      const prior = bills.slice(Math.max(0, i - 6), i), cur = new Map<string, { qty: Decimal; total: Decimal; label?: string }>();
      for (const l of inv.lineItems) if (l.kind === "item" && D(l.total).gt(0) && D(l.quantity).gt(0)) { const k = svc(l.description); if (!k) continue; const c = cur.get(k) ?? { qty: D(0), total: D(0), label: label(l.description) }; c.qty = c.qty.plus(D(l.quantity)); c.total = c.total.plus(D(l.total)); cur.set(k, c); }
      for (const [key, c] of cur) {
        const hist = prior.map((p) => { let q = D(0), t = D(0), lab: string | undefined; for (const l of p.lineItems) if (l.kind === "item" && D(l.total).gt(0) && D(l.quantity).gt(0) && svc(l.description) === key) { q = q.plus(D(l.quantity)); t = t.plus(D(l.total)); lab ??= label(l.description); } return q.gt(0) ? { q, u: t.div(q), lab } : null; }).filter((x): x is { q: Decimal; u: Decimal; lab: string | undefined } => x !== null);
        if (hist.length < 2) continue;
        const q0 = median(hist.map((h) => h.q)), u0 = median(hist.map((h) => h.u)), lab0 = hist[hist.length - 1].lab, unit = c.total.div(c.qty);
        if (q0.lte(0) || u0.lte(0)) continue;
        const kq = powerOfTen(c.qty.div(q0)), ku = powerOfTen(unit.div(u0)), steady = (r: Decimal) => r.minus(1).abs().lte(0.05);
        const ev = [`Earlier bills: about ${q0.toString()} at ${u0.toFixed(4)} a unit${lab0 ? ` (${lab0})` : ""}`, `This bill: ${c.qty.toString()} at ${unit.toFixed(4)} a unit${c.label ? ` (${c.label})` : ""}`];
        if (c.label && lab0 && c.label !== lab0) ev.push(`Unit label changed from ${lab0} to ${c.label}`);
        if (kq !== null && kq > 0 && steady(unit.div(u0))) { const extra = cents(c.total.minus(c.total.div(D(10).pow(kq)))); out.push(make(inv, { key: `${inv.id}:${key}:qty`, kind: "unit_scale", severity: "high", title: `Quantity jumped ${10 ** kq}x at the same price: ${key}`,
          detail: `${c.qty.toString()} billed against about ${q0.toString()} before, with the unit price unchanged. That is ${money(fromCents(extra), inv.currency)} more than the usual scale.`, expected: `about ${q0.toString()}`, actual: c.qty.toString(), amount: fromCents(extra), evidence: ev, uncertainty: "A genuine jump in use, or a switch to a smaller unit on the meter, would explain it." })); }
        else if (ku !== null && ku > 0 && steady(c.qty.div(q0))) { const extra = cents(c.total.minus(c.total.div(D(10).pow(ku)))); out.push(make(inv, { key: `${inv.id}:${key}:price`, kind: "unit_scale", severity: "high", title: `Unit price jumped ${10 ** ku}x at the same quantity: ${key}`,
          detail: `${money(unit.toFixed(4), inv.currency)} a unit against about ${money(u0.toFixed(4), inv.currency)} before. That is ${money(fromCents(extra), inv.currency)} more than the usual scale.`, expected: money(u0.toFixed(4), inv.currency), actual: money(unit.toFixed(4), inv.currency), amount: fromCents(extra), evidence: ev, uncertainty: "The price may now be quoted per 100 or per 1,000 units instead of per unit." })); }
        else if (kq !== null && ku !== null && kq === -ku && kq !== 0) out.push(make(inv, { key: `${inv.id}:${key}:relabel`, kind: "unit_scale", severity: "low", title: `Unit changed, total about the same: ${key}`,
          detail: `Quantity moved ${kq > 0 ? "x" : "÷"}${10 ** Math.abs(kq)} and the unit price the opposite way, so the total barely moves. Check the unit before comparing bills.`, expected: `${q0.toString()} at ${u0.toFixed(4)}`, actual: `${c.qty.toString()} at ${unit.toFixed(4)}`, amount: "0.00", evidence: ev, uncertainty: "A harmless change of unit (for example kWh to MWh) looks exactly like this." }));
      }
    }
  }
  return out;
}

/* ───────────── compressed payment window and cutoff shift ───────────── */
/** Days to pay shrinking against the vendor's usual, and a billing date arriving earlier than the usual cycle. Needs at least three earlier bills. */
export function billingWindow(invoices: Invoice[]): ReconFinding[] {
  const out: ReconFinding[] = [];
  for (const bills of billsByVendor(invoices).values()) {
    for (let i = 3; i < bills.length; i++) {
      const inv = bills[i], prior = bills.slice(Math.max(0, i - 6), i);
      const win = prior.map((p) => dayDiff(p.date, p.dueDate)).filter((d) => d >= 0), w = dayDiff(inv.date, inv.dueDate);
      if (win.length >= 3) {
        const wm = median(win.map((d) => D(d))).toNumber();
        if (wm >= 14 && w >= 0 && w <= wm * 0.6 && wm - w >= 7) out.push(make(inv, { key: `${inv.id}:window`, kind: "compressed_window", severity: w <= 7 ? "high" : "medium", title: `Payment window cut to ${w} days (usually ${Math.round(wm)})`,
          detail: `This bill is due ${w} days after its date; this vendor has usually given about ${Math.round(wm)}. A short window can trigger a late fee before you can check the bill.`, expected: `${Math.round(wm)} days to pay`, actual: `${w} days`, amount: inv.paymentStatus === "paid" ? "0.00" : fromCents(cents(inv.total)),
          evidence: [`Bill ${inv.number}: dated ${inv.date}, due ${inv.dueDate}`, `Earlier windows: ${win.join(", ")} days`], uncertainty: "Some vendors shorten terms for a promotion or a changed payment method." }));
      }
      const gaps = prior.slice(1).map((p, n) => dayDiff(prior[n].date, p.date)), g = dayDiff(bills[i - 1].date, inv.date);
      if (gaps.length >= 2) {
        const gm = median(gaps.map((d) => D(d))).toNumber();
        if (gm >= 25 && g >= 5 && g <= gm - 6) out.push(make(inv, { key: `${inv.id}:cutoff`, kind: "cutoff_shift", severity: "medium", title: `Billed ${Math.round(gm - g)} days earlier than the usual cycle`,
          detail: `The gap since the last bill is ${g} days against a usual ${Math.round(gm)}. The billing period may have been cut short, which can mean a part period is billed twice or a charge is pulled forward.`, expected: `about ${Math.round(gm)} days`, actual: `${g} days`, amount: "0.00",
          evidence: [`Bills dated ${bills[i - 1].date} and ${inv.date}`, `Earlier gaps: ${gaps.join(", ")} days`], uncertainty: "A plan change, a mid-month start or a final bill explains an early date." }));
      }
    }
  }
  return out;
}
