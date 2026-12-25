import { bestLink } from "../linkage/fellegi-sunter";
import { toAmount, toDate } from "../payments/match";
import { D } from "../audit/money";
import { governing } from "../engine/interval";
import { normalizeDescription, normalizeInvoiceNumber } from "../audit/normalize";
import { splitCsv } from "../extraction/parsers";
import { canonicalizeText } from "../extraction/sanitize";
import { realBills } from "../parity/bills";
import type { Invoice, ISODate } from "../types";
import { billPaymentDays, paymentStartDay, postingFitsBill, SETTLEMENT_LAG_DAYS } from "../timing";
import { addDays, cents, dayDiff, fromCents, make, money, type ReconFinding } from "./common";
import { groupFindings, type StatementLink } from "./grouping";
import { matchItems } from "../engine/assign";

/* ───────────── quote / contract baselines ───────────── */
/** What was agreed before billing: a quote or contract line. `qty` is the agreed quantity when there is one. */
export interface Quote { id: string; vendorId: string; label: string; match: string; unitPrice: string; qty?: string; unit?: string; currency: string; validFrom?: ISODate; validTo?: ISODate }

/**
 * Billed against agreed. The overrun splits exactly in two: price above the quote on every unit billed, and units above the agreed quantity at the quoted price.
 * (qty x unit) - (quoteQty x quoteUnit) = (unit - quoteUnit) x qty + (qty - quoteQty) x quoteUnit, so the two amounts add up to the whole difference.
 */
export function quoteDrift(inv: Invoice, quotes: Quote[]): ReconFinding[] {
  if (inv.isCredit || inv.extraction === "mock") return [];
  const out: ReconFinding[] = [];
  // Each line is judged against one quote: overlapping terms must not report the same money twice.
  const terms = quotes.filter((q) => q.vendorId === inv.vendorId && q.currency === inv.currency).map((q) => ({ ...q, match: normalizeDescription(q.match), quote: q })).filter((t) => t.match);
  const byQuote = new Map<Quote, Invoice["lineItems"]>();
  for (const l of inv.lineItems) {
    if (l.kind !== "item" || !D(l.total).gt(0)) continue;
    const desc = normalizeDescription(l.description), t = governing(terms.filter((x) => desc.includes(x.match)), inv.date);
    if (t) byQuote.set(t.quote, [...(byQuote.get(t.quote) ?? []), l]);
  }
  for (const [q, lines] of byQuote) {
    const qty = lines.reduce((a, l) => a.plus(D(l.quantity)), D(0)), total = lines.reduce((a, l) => a.plus(D(l.total)), D(0));
    if (qty.lte(0)) continue;
    const unit = total.div(qty), qUnit = D(q.unitPrice);
    const ev = [`Quote "${q.label || q.match}": ${money(q.unitPrice, q.currency)} per ${q.unit || "unit"}${q.qty ? `, ${q.qty} agreed` : ""}`, `Bill ${inv.number}: ${qty.toString()} billed, ${money(total.toFixed(2), inv.currency)}`];
    const rateC = cents(unit.minus(qUnit).times(qty));
    if (unit.minus(qUnit).gt("0.005") && rateC >= 1) out.push(make(inv, { key: `${inv.id}:${q.id}:rate`, kind: "quote_rate_drift", severity: rateC >= 5000 ? "high" : "medium",
      title: `Billed above the quoted price: ${q.label || q.match}`, detail: `You were quoted ${money(q.unitPrice, q.currency)} a unit and this bill works out at ${money(unit.toFixed(4).replace(/0+$/, "").replace(/\.$/, ""), inv.currency)}.`,
      expected: `${money(q.unitPrice, q.currency)} a unit`, actual: `${unit.toFixed(4).replace(/0+$/, "").replace(/\.$/, "")} a unit`, amount: fromCents(rateC), evidence: ev, uncertainty: "A later written change to the quote, a price band it did not show, or prices that include tax when the quote does not, would explain this." }));
    if (q.qty && D(q.qty).gt(0) && qty.gt(q.qty)) {
      const qtyC = cents(qty.minus(q.qty).times(qUnit));
      if (qtyC >= 1) out.push(make(inv, { key: `${inv.id}:${q.id}:qty`, kind: "quote_qty_drift", severity: qtyC >= 5000 ? "high" : "medium",
        title: `More units than quoted: ${q.label || q.match}`, detail: `${qty.minus(q.qty).toString()} more than the ${q.qty} agreed, which is ${money(fromCents(qtyC), inv.currency)} at the quoted price.`,
        expected: `${q.qty} units`, actual: `${qty.toString()} units`, amount: fromCents(qtyC), evidence: ev, uncertainty: "Extra work or a variation order you approved would explain this." }));
    }
  }
  return out;
}

/* ───────────── statements ───────────── */
export interface StatementLine { id: string; date: ISODate; ref: string; description: string; amount: string; kind: "charge" | "payment" | "credit"; /** The day the row cleared, when the statement gives one. `date` is the day it posted. */ settled?: ISODate }
/** `opening` and `closing` are the balances the statement prints, signed: positive is owed to the vendor, negative is a credit in your favour. */
export interface Statement { id: string; vendorId: string; label: string; currency: string; lines: StatementLine[]; opening?: string; closing?: string }

const CREDITISH = /\b(credit|refund|reversal|storno|korting|adjustment|waiver|goodwill)\b/i;
/** Rows of "date, reference, description, amount". A negative amount is a payment or a credit. */
const BALANCE_ROW = /^\s*((?:opening|closing)\s+balance|(?:opening|closing)\s*$|balance\s+(?:b\/?f|c\/?f|brought|carried)|brought\s+forward|carried\s+forward|previous\s+balance|new\s+balance)\b/i;
const OPENING_WORD = /^\s*(opening|balance\s+(?:b\/?f|brought)|brought\s+forward|previous)/i;
export function parseStatement(text: string): { lines: StatementLine[]; error?: string; opening?: string; closing?: string } {
  text = canonicalizeText(text); // invisible characters must not reach the parser
  const rows = splitCsv(text.trim(), text.includes(";") ? ";" : text.includes("\t") ? "\t" : ",").filter((r) => r.some((c) => c.trim()));
  if (rows[0] && /^(date|datum)$/i.test(rows[0][0].trim())) rows.shift();
  if (!rows.length) return { lines: [], error: "Paste rows like: 2026-10-05, INV-1001, Hosting October, 120.00" };
  if (rows.length > 500) return { lines: [], error: "Keep a statement under 500 rows." };
  const lines: StatementLine[] = [];
  let opening: string | undefined, closing: string | undefined;
  for (const [n, r] of rows.entries()) {
    const [date = "", ref = "", description = "", amount = "", settled = ""] = r.map((c) => c.trim());
    // "Opening balance" / "Closing balance" rows carry the printed balances, not a charge. A zero balance is allowed.
    const read = /^(-?)(\d{1,10}(?:\.\d{1,2})?)$/.exec(toAmount(amount) ?? ""); // 1.234,56 and 1,234.56 both read
    const bal = BALANCE_ROW.test(description) || BALANCE_ROW.test(ref) ? read : null;
    if (bal) { const v = `${bal[1] && !D(bal[2]).isZero() ? "-" : ""}${bal[2]}`; if (OPENING_WORD.test(description) || OPENING_WORD.test(ref)) opening = v; else closing = v; continue; }
    const m = read, day = toDate(date);
    if (!day || !m || D(m[2]).isZero()) return { lines: [], error: `Row ${n + 1} should be: date, reference, description, amount (negative for a payment or credit).` };
    lines.push({ id: `l${n + 1}`, date: day, ref: ref.slice(0, 60), description: description.slice(0, 120), amount: m[2], kind: m[1] ? (CREDITISH.test(description) ? "credit" : "payment") : "charge", ...(settled && toDate(settled) ? { settled: toDate(settled) } : {}) });
  }
  if (!lines.length) return { lines: [], error: "Paste rows like: 2026-10-05, INV-1001, Hosting October, 120.00" };
  return { lines, ...(opening !== undefined ? { opening } : {}), ...(closing !== undefined ? { closing } : {}) };
}

/** Every currency a vendor has billed in, newest first. */
export const vendorCurrencies = (invoices: Invoice[], vendorId: string): string[] =>
  [...new Set(invoices.filter((i) => i.vendorId === vendorId).sort((a, b) => b.date.localeCompare(a.date)).map((i) => i.currency))];

/** A vendor's quotes and statements are in the currency its bills are in; your own setting only when it has none. */
export function vendorCurrency(invoices: Invoice[], vendorId: string, fallback: string): string {
  let best: Invoice | undefined;
  for (const i of invoices) if (i.vendorId === vendorId && (!best || i.date > best.date)) best = i;
  return best?.currency ?? fallback;
}

/** Statement against the bills you saved: orphan charges, amounts that differ, payments that do not match, and credits that do not match. */
export function reconcileStatement(st: Statement, invoices: Invoice[], links: StatementLink[] = []): ReconFinding[] {
  // A saved group only counts while its bills still exist, belong to this vendor and share the statement's currency; otherwise its rows are matched like any other.
  const byId = new Map(invoices.map((i) => [i.id, i]));
  const mine = links.filter((l) => l.statementId === st.id && l.invoiceIds.every((id) => { const b = byId.get(id); return !!b && !b.isCredit && b.vendorId === st.vendorId && b.currency === st.currency; }));
  if (!mine.length) return matchStatement(st, invoices);
  // Rows and bills you grouped are compared as a group; everything else is matched as before. The whole statement still sets the period for credits,
  // and a grouped bill keeps its payment and credit checks.
  const rows = new Set(mine.flatMap((l) => l.lineIds)), bills = new Set(mine.flatMap((l) => l.invoiceIds));
  const days = st.lines.map((l) => l.date).sort();
  return [...matchStatement({ ...st, lines: st.lines.filter((l) => !rows.has(l.id)) }, invoices, { grouped: bills, from: days[0], to: days[days.length - 1] }), ...groupFindings(st, mine, invoices)];
}

function matchStatement(st: Statement, invoices: Invoice[], opt: { grouped?: Set<string>; from?: string; to?: string } = {}): ReconFinding[] {
  const out: ReconFinding[] = [];
  const mine = realBills(invoices).filter((i) => i.vendorId === st.vendorId && i.currency === st.currency);
  const creditNotes = invoices.filter((i) => i.isCredit && i.extraction !== "mock" && i.vendorId === st.vendorId && i.currency === st.currency);
  const vendor = mine[0] ?? creditNotes[0], head = { id: "", vendorId: st.vendorId, vendorName: vendor?.vendorName ?? "", date: "", currency: st.currency };
  const byRef = (ref: string, list: Invoice[]) => { const k = normalizeInvoiceNumber(ref); return k ? list.find((i) => normalizeInvoiceNumber(i.number) === k) : undefined; };
  const claimed = new Set<string>();
  const src = (l: StatementLine) => `Statement "${st.label}": ${l.date} ${l.ref || "no reference"} ${l.description} ${l.kind === "charge" ? "" : "-"}${money(l.amount, st.currency)}`;
  const o = (inv: Invoice | null, b: Parameters<typeof make>[1], date?: ISODate) => { const f = make(inv ?? { ...head }, b); if (date && !f.date) f.date = date; out.push(f); };
  const dates = st.lines.map((l) => l.date).sort(), from = opt.from ?? dates[0], to = opt.to ?? dates[dates.length - 1];
  const charged = mine.filter((i) => !opt.grouped?.has(i.id)); // bills in a confirmed group are not matched to single charge rows

  const matchedInv = new Map<string, Invoice>(), chargedOn = new Map<string, { sum: number; n: number; line: StatementLine }>();
  // Lines that carry a reference go first, so a line without one can never take the bill another line names.
  const charges = st.lines.filter((x) => x.kind === "charge").sort((a, b) => Number(!!byRef(b.ref, charged)) - Number(!!byRef(a.ref, charged)));
  // Rows without a reference are matched to the bills no row names, all at once, so the order of the rows cannot decide who goes without.
  const named = new Set(charges.map((l) => byRef(l.ref, charged)?.id));
  const loose = charges.filter((l) => !normalizeInvoiceNumber(l.ref)), open = charged.filter((i) => !named.has(i.id));
  const rowsById = new Map(loose.map((l) => [l.id, l])), bills = new Map(open.map((i) => [i.id, i]));
  const matching = matchItems(
    loose.map((l) => ({ id: l.id, minor: cents(l.amount), date: l.date })),
    open.map((i) => ({ id: i.id, minor: cents(i.total), date: i.date })),
    (l, r) => postingFitsBill(bills.get(r.id)!, rowsById.get(l.id)!.date),
  );
  const byRow = new Map(matching.pairs.filter((p) => p.diff === 0).map((p) => [p.left, p.right]));
  /** Said on an unmatched row that is the sum of several bills, or one part of a bill: it is still reported, with the likely reason. */
  const splitNote = (rowId: string) => {
    const hit = matching.splits.find((x) => !x.ambiguous && (x.side === "left" ? x.one === rowId : x.parts.includes(rowId)));
    if (!hit) return "";
    const numbers = (hit.side === "left" ? hit.parts : [hit.one]).map((id) => bills.get(id)!.number);
    return hit.side === "left" ? ` The amount equals bills ${numbers.join(" and ")} added together.` : ` With other rows it adds up to bill ${numbers[0]} exactly, so it may be that bill in parts.`;
  };
  for (const l of charges) {
    let inv = byRef(l.ref, charged);
    if (!inv && byRow.has(l.id)) inv = bills.get(byRow.get(l.id)!);
    if (!inv) {
      // A saved bill that may be this charge under a misread reference: named for you to check, never linked for you, and the money stays
      // flagged. Same amount within three days only, so a monthly charge is never mistaken for last month's bill.
      const near = bestLink({ amountMinor: BigInt(cents(l.amount)), date: l.date, ref: l.ref, text: l.description }, charged.filter((i) => !claimed.has(i.id) && cents(i.total) === cents(l.amount) && Math.abs(dayDiff(i.date, l.date)) <= 3),
        (i) => ({ amountMinor: BigInt(cents(i.total)), date: i.date, ref: i.number, text: i.lineItems.map((x) => x.description).join(" ") }));
      o(null, { key: `${st.id}:${l.id}`, kind: "orphan_charge", severity: cents(l.amount) >= 5000 ? "high" : "medium", title: near ? `Statement charge may be bill ${near.item.number}: ${l.description || l.ref}` : `Statement charge with no bill: ${l.description || l.ref}`,
        detail: `The statement lists ${money(l.amount, st.currency)} on ${l.date} that ${near ? `${near.region === "match" ? "very likely is" : "could be"} bill ${near.item.number}, which does not carry this reference. Same amount and within three days: check this first.` : "matches none of your saved bills."}`,
        expected: "A bill for this charge", actual: money(l.amount, st.currency), amount: fromCents(cents(l.amount)), evidence: [src(l), ...(near ? [`Compared with bill ${near.item.number} (${near.region === "match" ? "match" : "review"} band): ${near.reasons.join(", ")}`] : [])], uncertainty: (near ? "Two similar charges can look alike; the reference is what settles it." : "The bill may simply not be saved here yet.") + splitNote(l.id) }, l.date);
      continue;
    }
    claimed.add(inv.id); matchedInv.set(inv.id, inv);
    const tally = chargedOn.get(inv.id); if (tally) { tally.sum += cents(l.amount); tally.n++; } else chargedOn.set(inv.id, { sum: cents(l.amount), n: 1, line: l });
  }
  // A bill charged more than once is compared on what the statement took in total, so a repeated 120.00 is not hidden by each row matching alone.
  for (const [invId, { sum, n, line: l }] of chargedOn) {
    const inv = matchedInv.get(invId)!, diff = sum - cents(inv.total);
    if (diff !== 0) o(inv, { key: `${st.id}:${l.id}`, kind: "statement_amount", severity: Math.abs(diff) >= 5000 ? "high" : "medium", title: `Statement and bill disagree on ${inv.number}`, detail: `The statement charges ${money(fromCents(sum), st.currency)}${n > 1 ? ` (${n} charges)` : ""}, the bill says ${money(inv.total, st.currency)}: ${diff > 0 ? "the statement is higher by" : "the statement is lower by"} ${money(fromCents(Math.abs(diff)), st.currency)}.`,
      expected: money(inv.total, st.currency), actual: money(fromCents(sum), st.currency), amount: diff > 0 ? fromCents(diff) : "0.00", evidence: [src(l), `Bill ${inv.number}: ${money(inv.total, st.currency)}`], uncertainty: "Tax, rounding or a re-issued bill could explain a small gap." });
  }
  // Payments per bill, matched by reference.
  const paid = new Map<string, number>();
  for (const l of st.lines.filter((x) => x.kind === "payment")) { const inv = byRef(l.ref, mine); if (inv) paid.set(inv.id, (paid.get(inv.id) ?? 0) + cents(l.amount)); }
  for (const inv of mine) {
    const got = paid.get(inv.id) ?? 0;
    if (!got && !matchedInv.has(inv.id)) continue;
    const total = cents(inv.total), claimedPaid = inv.paymentStatus === "paid" ? total : inv.paidAmount ? cents(inv.paidAmount) : 0;
    // A payment sent in the last days of the period may not have posted yet: that is timing, not a shortfall.
    const sentDay = paymentStartDay(billPaymentDays(inv)), transit = !!sentDay && !!to && sentDay >= addDays(to, -SETTLEMENT_LAG_DAYS);
    if (got && got < total && claimedPaid > got && transit) o(inv, { key: `${st.id}:${inv.id}:transit`, kind: "payment_mismatch", severity: "low", title: `Payment may still be in transit: ${inv.number}`, detail: `You sent it on ${sentDay}, within ${SETTLEMENT_LAG_DAYS} days of the statement's last day (${to}). The statement shows ${money(fromCents(got), st.currency)} so far. Check the next statement before treating it as short.`,
      expected: money(fromCents(claimedPaid), st.currency), actual: money(fromCents(got), st.currency), amount: "0.00", evidence: [`Bill ${inv.number} sent ${sentDay}`, `Statement runs to ${to}`], uncertainty: "If it is still missing on the next statement, it is short." });
    else if (got && got < total && claimedPaid > got) o(inv, { key: `${st.id}:${inv.id}:short`, kind: "payment_mismatch", severity: "high", title: `Paid in full here, short on the statement: ${inv.number}`, detail: `Your records show ${money(fromCents(claimedPaid), st.currency)} paid, the statement received ${money(fromCents(got), st.currency)}. ${money(fromCents(claimedPaid - got), st.currency)} is unaccounted for.`,
      expected: money(fromCents(claimedPaid), st.currency), actual: money(fromCents(got), st.currency), amount: fromCents(claimedPaid - got), evidence: [`Bill ${inv.number} total ${money(inv.total, st.currency)}`, `Payments on statement: ${money(fromCents(got), st.currency)}`], uncertainty: "A payment still in transit, or sent without the reference, would explain this." });
    else if (got > total) o(inv, { key: `${st.id}:${inv.id}:over`, kind: "payment_mismatch", severity: "medium", title: `Overpaid on the statement: ${inv.number}`, detail: `The statement received ${money(fromCents(got), st.currency)} against a ${money(inv.total, st.currency)} bill. ${money(fromCents(got - total), st.currency)} should be credited or refunded.`,
      expected: money(inv.total, st.currency), actual: money(fromCents(got), st.currency), amount: fromCents(got - total), evidence: [`Payments on statement: ${money(fromCents(got), st.currency)}`], uncertainty: "The extra may already be a credit on the account." });
    else if (got >= total && claimedPaid === 0 && inv.paymentStatus !== "paid") o(inv, { key: `${st.id}:${inv.id}:open`, kind: "payment_mismatch", severity: "low", title: `Shown unpaid here, paid on the statement: ${inv.number}`, detail: "The statement shows the full amount received, but this bill is still open in your list.",
      expected: "Paid", actual: "Unpaid", amount: "0.00", evidence: [`Payments on statement: ${money(fromCents(got), st.currency)}`], uncertainty: "You may have paid it and not marked it." });
  }
  // Credits both ways.
  const usedNotes = new Set<string>(), appliedTo = new Map<string, { note: Invoice; sum: number; line: StatementLine }>();
  for (const l of st.lines.filter((x) => x.kind === "credit")) {
    const note = byRef(l.ref, creditNotes) ?? creditNotes.find((c) => !usedNotes.has(c.id) && cents(c.total) === cents(l.amount) && Math.abs(dayDiff(c.date, l.date)) <= 14);
    if (!note) { o(null, { key: `${st.id}:${l.id}`, kind: "credit_mismatch", severity: "low", title: `Credit on the statement with no credit note: ${l.description || l.ref}`, detail: `${money(l.amount, st.currency)} was credited on ${l.date}. Save the credit note so it can be tracked.`, expected: "A credit note", actual: money(l.amount, st.currency), amount: "0.00", evidence: [src(l)], uncertainty: "It may be a payment adjustment rather than a credit note." }); continue; }
    usedNotes.add(note.id);
    const got = appliedTo.get(note.id); if (got) got.sum += cents(l.amount); else appliedTo.set(note.id, { note, sum: cents(l.amount), line: l });
  }
  for (const { note, sum, line: l } of appliedTo.values()) {
    if (sum !== cents(note.total)) o(note, { key: `${st.id}:${l.id}`, kind: "credit_mismatch", severity: "medium", title: `Credit applied for a different amount: ${note.number}`, detail: `The credit note says ${money(note.total, st.currency)}; the statement applied ${money(fromCents(sum), st.currency)}. ${sum < cents(note.total) ? `${money(fromCents(cents(note.total) - sum), st.currency)} is still owed to you.` : "The statement gave more than the note."}`,
      expected: money(note.total, st.currency), actual: money(fromCents(sum), st.currency), amount: sum < cents(note.total) ? fromCents(cents(note.total) - sum) : "0.00", evidence: [src(l)], uncertainty: "Part of the credit may already have been used on an earlier statement." });
  }
  for (const c of creditNotes) if (!usedNotes.has(c.id) && from && c.date >= from && c.date <= addDays(to, 0))
    o(c, { key: `${st.id}:${c.id}:unapplied`, kind: "credit_mismatch", severity: "high", title: `Credit note not on the statement: ${c.number}`, detail: `A ${money(c.total, st.currency)} credit note dated ${c.date} falls inside this statement period but was not applied.`, expected: `-${money(c.total, st.currency)}`, actual: "Not shown", amount: fromCents(cents(c.total)),
      evidence: [`Credit note ${c.number}: ${money(c.total, st.currency)}`, `Statement runs ${from} to ${to}`], uncertainty: "It may appear on the next statement." });
  return out;
}
