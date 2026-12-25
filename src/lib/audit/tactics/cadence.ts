import type { AuditFinding, Invoice } from "../../types";
import { earlierSameVendor, isDuplicateCopy, isEarlier, priorInvoices } from "../history";
import { D, Decimal, formatMoney, round2, str2 } from "../money";
import { daysBetween, normalizeInvoiceNumber, normalizeVendor, parseISO } from "../normalize";
import { taxFactor, withTax } from "../rules/util";
import type { AuditContext } from "../types";
import { billPaymentDays, paymentStartDay, timeliness } from "../../timing";
import { addDays, isoOf, median, periodsOf, tactic } from "./util";

const LATE_FEE = /\b(late (payment )?(fee|charge|interest|penalty)|overdue (fee|charge|interest)|interest on arrears|default interest|reminder (fee|charge)|dunning|herinneringskosten|aanmaningskosten|achterstandsrente|wettelijke rente|betalingsachterstand)\b/i;
const GENERIC = new Set(["payment", "paypal", "stripe", "card", "invoice", "billing", "services", "service", "group", "holding", "online", "europe", "international", "limited", "company", "the", "and", "pos", "sumup", "mollie", "adyen", "ideal", "debit", "credit"]);

const tokens = (name: string) => new Set(normalizeVendor(name).split(" ").filter((t) => t.length >= 4 && !GENERIC.has(t)));
const related = (a: string, b: string) => { const x = tokens(a); return [...tokens(b)].some((t) => x.has(t)); };
const totalIdx = new WeakMap<Invoice[], Map<string, Invoice[]>>();
/** Bills and records grouped by exact total, built once per list, so the double-record check only meets bills of the same amount. */
function byTotal(list: Invoice[]): Map<string, Invoice[]> {
  let m = totalIdx.get(list);
  if (!m) { m = new Map(); for (const i of list) { const k = D(i.total).toString(); const g = m.get(k); if (g) g.push(i); else m.set(k, [i]); } totalIdx.set(list, m); }
  return m;
}

/** Overlapping windows, shortened cycles, late fees despite timely payment, and the same charge recorded twice. */
export function cadenceFindings(inv: Invoice, ctx: AuditContext): AuditFinding[] {
  if (inv.isCredit) return [];
  const out: AuditFinding[] = [];
  const m = (v: Decimal.Value) => formatMoney(v, inv.currency);
  const earlier = earlierSameVendor(inv, ctx).filter((p) => !p.isCredit);
  const date = parseISO(inv.date);

  const label = (d: string) => (d.match(/\([^)\d]*[a-z][^)]*\)/gi) ?? []).filter((x) => !/pro[- ]?rat|upgrade|downgrade|promo|part/i.test(x)).join(" ").toLowerCase();

  // 1. Overlapping billing windows: the same service billed twice for the same days.
  const mine = periodsOf(inv);
  for (const { l, p, key } of mine) {
    let worst: { prior: Invoice; days: number; lines: number } | null = null;
    for (const prior of earlier) {
      for (const { l: theirs, p: pp, key: pk } of periodsOf(prior)) {
        if (pk !== key || ((theirs.description.includes("(") || l.description.includes("(")) && label(theirs.description) !== label(l.description))) continue; // "(Server A)" and "(Server B)" are two services
        const days = daysBetween(Math.max(p.start, pp.start), Math.min(p.end, pp.end)) + 1;
        if (days >= 2 && (!worst || days > worst.days)) worst = { prior, days, lines: 1 };
      }
    }
    if (!worst) continue;
    const total = D(l.total);
    const share = round2(total.times(Math.min(worst.days, p.days)).div(p.days));
    out.push(tactic(inv, {
      ruleId: "dates", key: `overlap-${l.id}`, confidence: "high", likelyError: true,
      title: `Billing period overlaps bill ${worst.prior.number} by ${worst.days} days: "${l.description}"`,
      explanation: `This line covers ${isoOf(p.start)} to ${isoOf(p.end)}. Bill ${worst.prior.number} already charged the same service for ${worst.days} of those days.`,
      expected: m(total.minus(share)), actual: m(total),
      evidence: [`This bill: ${isoOf(p.start)} to ${isoOf(p.end)} (${p.days} days)`, `Bill ${worst.prior.number} charged the same service in the overlapping window`, `${worst.days}/${p.days} of ${m(total)} = ${m(share)}`],
      why: "Two bills for the same service cannot both cover the same day; the dates are printed on the lines.",
      uncertainty: "A credit for the earlier period on another bill would settle it.",
      action: "Ask for the overlapping days to be credited.",
      amount: withTax(share, taxFactor(inv, l.taxRate)),
    }));
  }

  // 2. Shortened cycle: bills come earlier than the account's usual rhythm, so you pay more times a year.
  const hist = priorInvoices(inv, ctx).filter((p) => !p.isCredit).map((p) => ({ p, t: parseISO(p.date) })).filter((x): x is { p: Invoice; t: number } => x.t !== null).sort((a, b) => a.t - b.t);
  if (date !== null && hist.length >= 3) {
    const gaps = hist.slice(1).map((h, i) => daysBetween(hist[i].t, h.t));
    const usual = median(gaps), spread = Math.max(...gaps) - Math.min(...gaps);
    const gap = daysBetween(hist[hist.length - 1].t, date);
    const last = D(hist[hist.length - 1].p.total), total = D(inv.total);
    if (usual >= 7 && spread <= 4 && gap >= usual * 0.4 && !earlier.some((e) => isDuplicateCopy(e, inv)) && usual - gap >= Math.max(3, usual * 0.1) && total.gte(last.times("0.97"))) {
      const share = Decimal.min(total, round2(total.times(usual - gap).div(usual)));
      out.push(tactic(inv, {
        ruleId: "dates", key: "short-cycle", confidence: "medium",
        title: `Billing cycle shortened to ${gap} days (usually ${usual})`,
        explanation: `Bills from ${inv.vendorName} came every ${usual} days. This one follows the last after ${gap} days at the same price, which means ${(365 / gap).toFixed(1)} bills a year instead of ${(365 / usual).toFixed(1)}.`,
        expected: `${usual} days between bills`, actual: `${gap} days`,
        evidence: [`Gaps between earlier bills: ${gaps.join(", ")} days`, `Last bill ${hist[hist.length - 1].p.date}, this bill ${inv.date}`, `Amount ${m(total)} against ${m(last)} last time`],
        why: "A steady rhythm that suddenly shortens, with no change in price, bills part of a cycle twice.",
        uncertainty: "A plan change, an extra order or a catch-up bill can explain a short gap.",
        action: "Ask whether the cycle was changed and for the service period this bill covers.",
        amount: str2(share),
      }));
    }
  }
  // Same price for a shorter service window, when the lines print their dates.
  if (mine.length) {
    for (const { l, p, key } of mine) {
      const before = earlier.flatMap((pr) => periodsOf(pr).filter((x) => x.key === key).map((x) => ({ days: x.p.days, total: D(x.l.total) })));
      if (before.length < 2) continue;
      const usual = median(before.map((b) => b.days)), price = median(before.map((b) => b.total.toNumber()));
      if (usual >= 25 && p.days <= usual - 3 && D(l.total).gte(D(price).times("0.97")) && !out.some((f) => f.id.endsWith(`overlap-${l.id}`))) {
        const share = round2(D(l.total).times(usual - p.days).div(usual));
        out.push(tactic(inv, {
          ruleId: "dates", key: `short-window-${l.id}`, confidence: "medium",
          title: `Full price for a ${p.days}-day window (usually ${usual}): "${l.description}"`,
          explanation: `Earlier bills charged ${m(D(price).toFixed(2))} for about ${usual} days. This line covers ${p.days} days at ${m(l.total)}.`,
          expected: m(D(l.total).minus(share)), actual: m(l.total),
          evidence: [`This line: ${isoOf(p.start)} to ${isoOf(p.end)}`, `Earlier windows: ${before.map((b) => b.days).join(", ")} days`],
          why: "The price did not follow the shorter window.",
          uncertainty: "A first or last bill may legitimately be priced in full.",
          action: "Ask for a pro-rata price for the shorter window.",
          amount: withTax(share, taxFactor(inv, l.taxRate)),
        }));
      }
    }
  }

  // 3. Late fee despite timely payment, or billed inside the due date and grace window.
  const grace = ctx.vendor?.contract?.graceDays ?? 0;
  for (const l of inv.lineItems) {
    const total = D(l.total);
    if (total.lte(0) || !LATE_FEE.test(l.description)) continue;
    const bill = [...earlier].reverse().find((p) => { const due = parseISO(p.dueDate); return due !== null && date !== null && due < date; });
    const due = bill ? parseISO(bill.dueDate) : null;
    const limit = due === null ? null : addDays(due, grace);
    const days = bill ? billPaymentDays(bill) : {};
    const paid = bill ? paymentStartDay(days) : null; // sent or posted day; settlement alone does not show when it left
    const tl = bill ? timeliness(bill.dueDate, days, grace) : "unknown";
    const amount = withTax(total, taxFactor(inv, l.taxRate));
    const base = { ruleId: "unexpected_fee" as const, key: `late-fee-${l.id}`, expected: m(0), actual: m(total), amount };
    if (bill && limit !== null && date !== null && date <= limit) {
      out.push(tactic(inv, { ...base, confidence: "high", likelyError: true, title: `Late fee before the grace window ended: "${l.description}"`, explanation: `Bill ${bill.number} was due ${bill.dueDate}${grace ? ` with ${grace} days of grace (to ${isoOf(limit)})` : ""}. This bill is dated ${inv.date}, so it was not late yet.`, evidence: [`Bill ${bill.number} due ${bill.dueDate}`, `Late fee billed ${inv.date}`], why: "The dates alone show the fee came too early.", uncertainty: "An earlier unrelated overdue bill could be the cause.", action: "Ask for the fee to be removed." }));
    } else if (bill && limit !== null && paid !== null && (tl === "on_time" || tl === "lag_only")) {
      out.push(tactic(inv, { ...base, confidence: "high", likelyError: true, title: `Late fee although bill ${bill.number} was paid on time: "${l.description}"`, explanation: `You recorded bill ${bill.number} as ${bill.paidOn ? `paid on ${bill.paidOn}` : `posted on ${bill.postedOn}`}${tl === "lag_only" && (bill.settledOn ?? "") ? `; it cleared ${bill.settledOn}, a settlement lag and not a late payment` : ""}; it was due ${bill.dueDate}${grace ? ` (grace to ${isoOf(limit)})` : ""}.`, evidence: [bill.paidOn ? `Paid ${bill.paidOn}` : `Posted ${bill.postedOn}`, ...(bill.settledOn ? [`Cleared ${bill.settledOn}`] : []), `Due ${bill.dueDate}${grace ? `, grace ${grace} days` : ""}`, `Late fee: ${m(total)}`], why: "Your recorded payment date is inside the payment window.", uncertainty: "The payment may have reached the vendor later than you sent it.", action: "Send your payment proof and ask for the fee to be removed." }));
    } else if (bill && bill.paymentStatus === "paid" && paid === null) {
      out.push(tactic(inv, { ...base, confidence: "low", severity: "low", title: `Late fee on a bill marked paid: "${l.description}"`, explanation: `Bill ${bill.number} is marked paid but has no payment date, so Overbill cannot tell whether it was late.`, evidence: [`Bill ${bill.number} due ${bill.dueDate}, marked paid`, `Late fee: ${m(total)}`], why: "No payment date was recorded.", uncertainty: "It may have been paid late.", action: "Check your bank for the payment date and keep the proof." }));
    } else if (!bill && earlier.length > 0) {
      out.push(tactic(inv, { ...base, confidence: "low", severity: "low", title: `Late fee with no overdue bill on record: "${l.description}"`, explanation: `No earlier bill from ${inv.vendorName} was due before ${inv.date}, so nothing here can have been late.`, evidence: [`Late fee: ${m(total)}`, "No earlier bill due before this one"], why: "There is no bill on record that the fee can refer to.", uncertainty: "The overdue bill may be one you never saved.", action: "Ask which bill the fee is for." }));
    }
  }

  // 4. The same charge recorded twice: bill versus card, store or statement record, or two names of one supplier.
  if (date !== null && D(inv.total).gt(0)) {
    const myNum = normalizeInvoiceNumber(inv.number), myKind = inv.recordKind ?? "bill";
    const names = normalizeVendor(inv.vendorName);
    for (const peer of byTotal(ctx.invoices).get(D(inv.total).toString()) ?? []) {
      if (peer.id === inv.id || peer.isCredit || peer.extraction === "mock" || peer.currency !== inv.currency || !isEarlier(peer, inv)) continue;
      const pd = parseISO(peer.date);
      if (pd === null || Math.abs(daysBetween(pd, date)) > 10) continue;
      const peerKind = peer.recordKind ?? "bill", sameName = normalizeVendor(peer.vendorName) === names;
      const kindsDiffer = (myKind !== "bill" || peerKind !== "bill") && myKind !== peerKind;
      const peerNum = normalizeInvoiceNumber(peer.number);
      if (myNum && peerNum && myNum === peerNum && sameName) continue; // an exact copy: the duplicate-invoice rule owns it
      if (!(kindsDiffer && (sameName || related(peer.vendorName, inv.vendorName))) && !(!sameName && related(peer.vendorName, inv.vendorName) && myKind === peerKind)) continue;
      if (!sameName && !kindsDiffer && myNum && peerNum && myNum !== peerNum && myKind === "bill") continue; // two real bills with their own numbers
      out.push(tactic(inv, {
        ruleId: "duplicate_invoice", key: `cross-record-${peer.id}`, confidence: kindsDiffer && sameName ? "high" : "medium",
        title: `Same ${m(inv.total)} charge is already recorded${kindsDiffer ? ` as a ${peerKind === "bill" ? "bill" : peerKind + " record"}` : ""}`,
        explanation: `${inv.vendorName} (${myKind}, ${inv.date}) and ${peer.vendorName} (${peerKind}, ${peer.date}) show exactly ${m(inv.total)} within ${Math.abs(daysBetween(pd, date))} days.`,
        expected: "One record per charge", actual: "Two records of the same amount",
        evidence: [`${peer.vendorName} · ${peerKind} · #${peer.number || "no number"} · ${peer.date} · ${m(peer.total)}`, `${inv.vendorName} · ${myKind} · #${inv.number || "no number"} · ${inv.date} · ${m(inv.total)}`],
        why: "Identical cents within days, from a bill and a card or statement record or from two names of one supplier.",
        uncertainty: "A card line is the payment of the bill, not a second charge, if you paid once. Check that you were charged twice.",
        action: "Compare with your bank statement. If you paid twice, ask for a refund of one payment.",
        amount: str2(D(inv.total)),
      }));
      break;
    }
  }
  return out;
}
