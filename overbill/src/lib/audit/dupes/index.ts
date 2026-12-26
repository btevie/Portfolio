/**
 * Well-hidden repeats: a charge that comes back inside a different-looking bill. Each check keys on something hard (a printed date or
 * ID, a quoted bill number, a payment reference, exact cents), never on looks alone. Everything is "check this", not "this is wrong".
 * Money is integer minor units. One claim per line: a line or bill another check already counts keeps the note but not the money.
 */
import { readPayDetails } from "../../ap/payee-drift";
import { toMinor, fromMinor } from "../../engine/minor";
import { EARLIER, PAID } from "../../extraction/carry-forward";
import { findPaymentReferences } from "../../payment-refs";
import type { AuditFinding, Confidence, Invoice, InvoiceLineItem, Severity } from "../../types";
import { billingPeriod } from "../billing-period";
import { earlierSameVendor, isEarlier } from "../history";
import { D, formatMoney } from "../money";
import { quantOf } from "../quant-config";
import { daysBetween, normalizeDescription, normalizeInvoiceNumber, parseISO } from "../normalize";
import { makeFinding } from "../rules/util";
import { parsePeriod } from "../tactics/util";
import type { AuditContext } from "../types";
import { digitKey, groupsClash, marksOf, vendorTwinKey } from "./guards";

const HISTORY = 60; // the most recent earlier bills each check reads
const cents = (v: string, cur: string) => toMinor(v || "0", cur);
const ZERO = BigInt(0);

interface Line { l: InvoiceLineItem; name: string; total: bigint; sig: string }
interface Read { items: InvoiceLineItem[]; lines: Line[]; byName: Map<string, Line[]>; byTotal: Map<bigint, Line[]>; sigs: Set<string>; bill: string; ids: Set<string> }
/** Every later bill reads every earlier one, so each is worked out once. Bills are replaced, never edited. */
const reads = new WeakMap<Invoice, Read>();
function read(i: Invoice): Read {
  let hit = reads.get(i);
  if (hit) return hit;
  const lines: Line[] = [], byName = new Map<string, Line[]>(), byTotal = new Map<bigint, Line[]>(), ids = new Set<string>();
  for (const l of i.lineItems) {
    const total = l.kind === "item" ? cents(l.total, i.currency) : ZERO;
    if (total <= ZERO) continue;
    const name = normalizeDescription(l.description);
    const line = { l, name, total, sig: `${name}|${D(l.quantity).toString()}|${cents(l.unitPrice, i.currency)}|${total}` };
    lines.push(line);
    const n = byName.get(name), v = byTotal.get(total);
    if (n) n.push(line); else byName.set(name, [line]);
    if (v) v.push(line); else byTotal.set(total, [line]);
    for (const id of anchorOf(l).ids) ids.add(id);
  }
  reads.set(i, (hit = { items: lines.map((x) => x.l), lines, byName, byTotal, ids, sigs: new Set(lines.map((x) => x.sig)), bill: lines.map((x) => x.sig).sort().join("\n") }));
  return hit;
}

const DATE = /\b(?:\d{4}-\d{2}-\d{2}|\d{1,2}[-/.]\d{1,2}[-/.]\d{4}|\d{1,2}\s+(?:jan|feb|mar|mrt|apr|may|mei|jun|jul|aug|sep|oct|okt|nov|dec)[a-z]*\.?\s+\d{4})\b/gi;
/** Containers, and numbers that follow their own label. Bare digit runs are never treated as an ID. */
const IDS = [/\b([A-Z]{4}\d{7})\b/g, /\b(?:imei|vin|serial|s\/n|serienummer|tracking|awb|waybill|booking|boeking|ticket|order|bestelling|work\s*order|werkorder|job|delivery\s*note|pakbon)\s*(?:no\.?|nr\.?|number|nummer|ref\.?)?\s*[:#.-]?\s*((?=[A-Z-]*\d)[A-Z0-9][A-Z0-9-]{3,30})\b/gi];
const INSTALMENT = /\b(instal?ment|termijn|part\s+\d|deel\s+\d|\d\s*(?:of|van)\s*\d|monthly|per\s+month|maandelijks|subscription|abonnement|rent|huur|lease)\b/i;

interface Anchor { ids: string[]; date: string | null }
const anchors = new WeakMap<InvoiceLineItem, Anchor>();
function anchorOf(l: InvoiceLineItem): Anchor {
  let hit = anchors.get(l);
  if (!hit) {
    const ids = IDS.flatMap((rx) => [...l.description.matchAll(rx)].map((m) => m[1].toUpperCase()));
    const dates = parsePeriod(l.description) ? [] : l.description.match(DATE) ?? [];
    anchors.set(l, (hit = { ids, date: dates.length === 1 ? dates[0].toLowerCase() : null }));
  }
  return hit;
}

const totals = new WeakMap<Invoice[], Map<string, Invoice[]>>();
function totalIndex(list: Invoice[]): Map<string, Invoice[]> {
  let hit = totals.get(list);
  if (!hit) {
    totals.set(list, (hit = new Map()));
    for (const o of list) { const k = `${o.currency}|${cents(o.total, o.currency)}`; const g = hit.get(k); if (g) g.push(o); else hit.set(k, [o]); }
  }
  return hit;
}

interface Claim {
  key: string;
  rule?: "duplicate_line" | "duplicate_invoice";
  amount: bigint;
  lines?: string[];
  title: string;
  explanation: string;
  expected: string;
  actual: string;
  evidence: string[];
  uncertainty: string;
  action: string;
  severity?: Severity;
  confidence?: Confidence;
}

export function repeatChargeFindings(inv: Invoice, ctx: AuditContext, others: AuditFinding[] = []): AuditFinding[] {
  const t = parseISO(inv.date);
  const window = quantOf(ctx.config).duplicateWindow;
  if (inv.isCredit || inv.voided || t === null || !window) return [];
  const cur = inv.currency, money = (n: bigint) => formatMoney(fromMinor(n, cur), cur);
  // A bill that was voided or fully credited back can be billed again without anything being charged twice.
  const reversed = (o: Invoice) => { const net = ctx.baseline?.adjusted.get(o.id); return !!net && cents(net.discounts, cur) >= cents(o.total, cur) + cents(o.discounts, cur); };
  const all = earlierSameVendor(inv, ctx, true).filter((o) => !o.isCredit && !o.voided && !reversed(o));
  const history = all.slice(-HISTORY);
  const gapTo = (o: Invoice) => { const u = parseISO(o.date); return u === null ? null : Math.abs(daysBetween(u, t)); };
  const within = (o: Invoice, days: number) => { const g = gapTo(o); return g !== null && g <= days; };
  const me = read(inv), mine = me.items;
  const sameNumber = (o: Invoice) => !!normalizeInvoiceNumber(inv.number) && normalizeInvoiceNumber(o.number) === normalizeInvoiceNumber(inv.number) && !groupsClash(o.number, inv.number);
  const ref = (o: Invoice) => `${o.number || "(no number)"} of ${o.date}`;
  const claims: Claim[] = [];
  const claimed = new Set<string>();
  const add = (c: Claim) => {
    if (c.lines?.some((id) => claimed.has(id))) return;
    c.lines?.forEach((id) => claimed.add(id));
    claims.push(c);
  };

  // 1. The same dated or numbered charge on a later bill, however far apart and whatever else that bill holds.
  // A year back, however many bills that is: a busy supplier must not push the first copy out of reach.
  let from = all.length;
  while (from > 0 && within(all[from - 1], 365)) from--;
  const year = all.slice(from);
  const idUse = new Map<string, number>();
  for (const o of year) for (const id of read(o).ids) idUse.set(id, (idUse.get(id) ?? 0) + 1);
  for (const l of mine) {
    const a = anchorOf(l);
    const ids = a.ids.filter((id) => (idUse.get(id) ?? 0) < 3); // on three or more bills it is a contract or account number
    if ((!a.date && !ids.length) || INSTALMENT.test(l.description)) continue;
    const total = cents(l.total, cur);
    // The same dated line on two or more earlier bills is a contract or start date printed every time, not one visit billed again.
    const name = normalizeDescription(l.description);
    if (!ids.length && year.filter((o) => read(o).byName.has(name)).length >= 2) continue;
    for (const o of year) {
      if (sameNumber(o)) continue;
      const k = read(o).byTotal.get(total)?.map((x) => x.l).find((x) => {
        const b = anchorOf(x);
        if (normalizeDescription(x.description) === name) return true;
        return ids.some((id) => b.ids.includes(id)) && marksOf([x.description.replace(DATE, "")]) === marksOf([l.description.replace(DATE, "")]) && (!a.date || !b.date || a.date === b.date);
      });
      if (!k) continue;
      const by = ids.length ? `reference ${ids[0]}` : `date ${a.date}`;
      add({
        key: `rebilled-${l.id}`, amount: total, lines: [l.id], severity: "medium", confidence: "medium",
        title: `Already billed on ${o.number || o.date}: “${l.description}”`,
        explanation: `This line carries the same ${by} and the same amount as a line on bill ${ref(o)}. The bills differ, so a whole-bill check would miss it.`,
        expected: "Each dated or numbered charge billed once", actual: `Billed on ${ref(o)} and again here`,
        evidence: [`This bill: ${l.description}, ${money(total)}`, `Bill ${ref(o)}: ${k.description}, ${money(total)}`],
        uncertainty: "A second visit, delivery or repair can carry the same reference.",
        action: "Pay this line only once, or ask for proof that it happened twice.",
      });
      break;
    }
  }

  // 2. A line that quotes an earlier bill number for that bill's full amount: the old bill charged again inside a new one.
  for (const l of inv.lineItems) {
    const total = cents(l.total, cur);
    if (total <= ZERO || PAID.test(l.description) || /\b(late|interest|reminder fee|rente|aanmaning|deposit|voorschot|credit)\b/i.test(l.description)) continue;
    const words = l.description.match(/[\p{L}\p{N}][\p{L}\p{N}./_-]*[\p{L}\p{N}]/gu) ?? [];
    const quoted = new Set(words.filter((w) => /\d/.test(w)).map(normalizeInvoiceNumber).filter((w) => w.length >= 4));
    if (!quoted.size) continue;
    const o = all.find((x) => quoted.has(normalizeInvoiceNumber(x.number)) && cents(x.total, cur) === total);
    if (!o) continue;
    const paid = o.paymentStatus === "paid";
    add({
      key: `carried-${l.id}`, amount: total, lines: [l.id], severity: paid ? "high" : "medium", confidence: "medium",
      title: paid ? `Bill ${o.number} is paid, and charged again here` : `Bill ${o.number} is charged again as a line`,
      explanation: `“${l.description}” asks for ${money(total)}, the full amount of bill ${ref(o)}${paid ? ", which is marked as paid" : ". Paying both would pay it twice"}.`,
      expected: paid ? "Nothing: it is paid" : "Paid once, on one bill", actual: money(total),
      evidence: [`This line: ${l.description}, ${money(total)}`, `Earlier bill ${ref(o)}: ${money(total)} (${o.paymentStatus})`],
      uncertainty: EARLIER.test(l.description) ? "A previous balance is normal if you have not paid the earlier bill." : "The number may refer to something else.",
      action: paid ? "Send proof of payment and ask for the line to be removed." : "Pay the earlier bill or this line, never both.",
    });
  }

  // 3. Several earlier bills re-billed as one lump sum. Only with arrears wording and only when one combination fits.
  const ARREARS = /\b(outstanding|arrears|balance|unpaid|previous|earlier|openstaand|achterstallig|restant|resterend)\b/i;
  const recent = history.filter((o) => within(o, 120) && cents(o.total, cur) > ZERO).slice(-40);
  for (const l of mine.filter((x) => ARREARS.test(x.description)).slice(0, 3)) {
    const target = cents(l.total, cur);
    if (claimed.has(l.id) || recent.some((o) => cents(o.total, cur) === target)) continue;
    const found: Invoice[][] = [];
    for (let i = 0; i < recent.length && found.length < 2; i++) for (let j = i + 1; j < recent.length && found.length < 2; j++) {
      const two = cents(recent[i].total, cur) + cents(recent[j].total, cur);
      if (two === target) found.push([recent[i], recent[j]]);
      else if (two < target) for (let k = j + 1; k < recent.length; k++) if (two + cents(recent[k].total, cur) === target) { found.push([recent[i], recent[j], recent[k]]); break; }
    }
    if (found.length !== 1) continue;
    add({
      key: `lump-${l.id}`, amount: target, lines: [l.id], severity: "medium", confidence: "low",
      title: `One lump that equals ${found[0].length} earlier bills: “${l.description}”`,
      explanation: `${money(target)} is exactly the sum of bills ${found[0].map(ref).join(", ")}. If those are paid or still open on their own, this charges them again.`,
      expected: "Each earlier bill paid once", actual: `${found[0].length} bills asked for again as one line`,
      evidence: found[0].map((o) => `Bill ${ref(o)}: ${money(cents(o.total, cur))} (${o.paymentStatus})`),
      uncertainty: "It may be a fair reminder for bills you have not paid.",
      action: "Check which of these are paid, and pay each only once.",
    });
  }

  // 4. A whole earlier bill folded into a bigger one (two or more of its lines, all of them, to the cent).
  if (mine.length >= 3) {
    const seen = new Map<string, number>();
    for (const o of history) for (const s of read(o).sigs) seen.set(s, (seen.get(s) ?? 0) + 1);
    for (const o of history) {
      const theirs = read(o).lines;
      if (theirs.length < 2 || theirs.length >= mine.length || !theirs.every((x) => me.sigs.has(x.sig)) || sameNumber(o) || !within(o, 90)) continue;
      const free = me.lines.filter((x) => !claimed.has(x.l.id));
      const hit = theirs.map((x) => { const at = free.findIndex((y) => y.sig === x.sig); return at < 0 ? null : free.splice(at, 1)[0].l; });
      // Lines that come back on every bill are a subscription, not a folded-in copy.
      if (hit.some((l) => !l) || theirs.every((x) => (seen.get(x.sig) ?? 0) >= 2)) continue;
      const lines = hit as InvoiceLineItem[], sum = lines.reduce((s, l) => s + cents(l.total, cur), ZERO);
      add({
        key: `folded-${lines[0].id}`, amount: sum, lines: lines.map((l) => l.id), severity: "medium", confidence: "medium",
        title: `All of bill ${o.number || o.date} appears again inside this one`,
        explanation: `${lines.length} lines here match every line of bill ${ref(o)}, to the cent, alongside other charges.`,
        expected: "Those lines billed once", actual: `${money(sum)} billed on both`,
        evidence: lines.map((l) => `${l.description}: ${money(cents(l.total, cur))}`),
        uncertainty: "A repeat order of the same goods looks the same.",
        action: "Ask whether this bill replaces the earlier one, and pay those lines once.",
      });
      break;
    }
  }

  // Whole-bill checks: each needs a different bill number, because a repeated number is already reported.
  const total = cents(inv.total, cur);
  if (total > ZERO && !history.some(sameNumber)) {
    // 5. The same payment reference on another number.
    const refs = (i: Invoice) => { const r = readPayDetails(i).reference ?? i.payDetails?.reference; return r ? findPaymentReferences(r).filter((x) => x.valid).map((x) => x.raw.replace(/\s/g, "").toUpperCase()) : []; };
    const myRefs = refs(inv);
    if (myRefs.length) {
      const users = history.filter((o) => refs(o).some((r) => myRefs.includes(r)));
      if (users.length === 1 && cents(users[0].total, cur) === total) add({
        key: `reference-${users[0].id}`, rule: "duplicate_invoice", amount: total, severity: "high", confidence: "medium",
        title: `Same payment reference and amount as bill ${users[0].number}`,
        explanation: `Both bills ask you to pay ${money(total)} with reference ${myRefs[0]}. A payment reference normally belongs to one bill.`,
        expected: "A reference of its own", actual: `Used on ${ref(users[0])} too`,
        evidence: [`Reference: ${myRefs[0]}`, `Bill ${ref(users[0])}: ${money(total)}`, `This bill: ${money(total)}`],
        uncertainty: "Some vendors use one fixed reference per customer.",
        action: "Pay once and ask the vendor which number is right.",
      });
    }

    const sig = me.bill;
    for (const o of history.slice().reverse()) {
      const gap = gapTo(o);
      if (gap === null) continue;
      const theirTotal = cents(o.total, cur);
      // 6. The same number written another way: "INV-2026-0042" and "2026-42".
      const dk = digitKey(inv.number);
      if (dk && gap <= 90 && theirTotal === total && dk === digitKey(o.number)) {
        add({
          key: `digits-${o.id}`, rule: "duplicate_invoice", amount: total, severity: "medium", confidence: "medium",
          title: `Same number written differently: ${o.number} and ${inv.number}`,
          explanation: `The digits of the two bill numbers are the same and so is the amount, ${money(total)}.`,
          expected: "One bill for this charge", actual: "Two bills", evidence: [`Other: ${ref(o)}`, `This: ${ref(inv)}`],
          uncertainty: "Two numbering series can collide.", action: "Pay only one, and ask which number is valid.",
        });
        break;
      }
      // 7. The same bill, once with tax and once without.
      const net = (i: Invoice) => cents(i.subtotal, cur) - cents(i.discounts, cur);
      if (gap <= 45 && theirTotal !== total && theirTotal > ZERO && (net(inv) === theirTotal || net(o) === total) && cents(inv.taxAmount, cur) !== cents(o.taxAmount, cur)
        && read(o).lines.some((x) => me.sigs.has(x.sig))) {
        const low = total < theirTotal ? total : theirTotal;
        add({
          key: `taxtwin-${o.id}`, rule: "duplicate_invoice", amount: low, severity: "medium", confidence: "medium",
          title: `Same charge with and without tax: bill ${o.number || o.date}`,
          explanation: `One bill's amount before tax is exactly the other's total, and they share a line. It looks like one charge sent twice.`,
          expected: "One bill, with the tax once", actual: `${money(theirTotal)} and ${money(total)}`, evidence: [`Other: ${ref(o)}, ${money(theirTotal)}`, `This: ${ref(inv)}, ${money(total)}`],
          uncertainty: "One may be a quote or proforma.", action: "Ask which document is the real invoice, and pay only that one.",
        });
        break;
      }
    }

    // 8. A slow re-issue: the identical bill, weeks later, seen exactly once before. A third time is a subscription.
    const twins = sig ? history.filter((o) => cents(o.total, cur) === total && read(o).bill === sig) : [];
    const window8 = twins.length === 1 ? gapTo(twins[0]) : null;
    const periods = twins.length === 1 ? [billingPeriod(twins[0]), billingPeriod(inv)] : [];
    const otherPeriod = !!periods[0] && !!periods[1] && (periods[0].start !== periods[1].start || periods[0].end !== periods[1].end);
    if (window8 !== null && window8 > quantOf(ctx.config).dupDays && window8 <= 90 && !otherPeriod && ctx.vendor?.billing !== "fixed" && !mine.some((l) => INSTALMENT.test(l.description))
      && !(window8 >= 26 && window8 <= 33) && !(window8 >= 88 && window8 <= 90) && mine.every((l) => !parsePeriod(l.description) && !/\b(jan|feb|mar|apr|may|mei|jun|jul|aug|sep|oct|okt|nov|dec)[a-z]*\b/i.test(l.description))) {
      add({
        key: `reissue-${twins[0].id}`, rule: "duplicate_invoice", amount: ZERO, severity: "low", confidence: "low",
        title: `Identical to bill ${twins[0].number || twins[0].date}, ${window8} days earlier`,
        explanation: `Every line and the total match, under a different number. This has happened only once, so it does not look like a subscription.`,
        expected: "A new order or a new service date", actual: "A word-for-word copy", evidence: [`Other: ${ref(twins[0])}`, `This: ${ref(inv)}`, `Total on both: ${money(total)}`],
        uncertainty: "You may simply have ordered the same thing again.", action: "Check that you received it twice before paying.",
      });
    }

    // 9. The same supplier under a slightly different name (look-alike letters, another company ending).
    const key = vendorTwinKey(inv.vendorName);
    const alias = (totalIndex(ctx.invoices).get(`${cur}|${total}`) ?? []).find((o) => o.id !== inv.id && !o.isCredit && !o.voided && o.vendorId !== inv.vendorId
      && isEarlier(o, inv) && vendorTwinKey(o.vendorName) === key && within(o, 90)
      && !history.some((h) => h.id === o.id)
      && (normalizeInvoiceNumber(o.number) === normalizeInvoiceNumber(inv.number) || read(o).lines.some((x) => me.byName.has(x.name))));
    if (alias) add({
      key: `twin-vendor-${alias.id}`, rule: "duplicate_invoice", amount: total, severity: "medium", confidence: "medium",
      title: `Same bill from “${alias.vendorName}” and “${inv.vendorName}”`,
      explanation: `The two names differ only by look-alike letters or a company ending, and the amount and content match.`,
      expected: "One supplier, one bill", actual: "Two vendor records charging the same", evidence: [`Other: ${alias.vendorName}, ${ref(alias)}`, `This: ${inv.vendorName}, ${ref(inv)}`, `Amount: ${money(total)}`],
      uncertainty: "Two related companies can bill separately.", action: "Confirm the account details with the vendor before paying either.",
    });
  }

  // 10. A deposit paid up front and then not taken off the final bill.
  const DEPOSIT = /\b(deposit|advance|down[ -]?payment|aanbetaling|voorschot|anzahlung|acompte)\b/i;
  const REFUNDABLE = /\b(security|refundable|borg|waarborg|kaution)\b/i;
  if (mine.some((l) => /\b(final|balance|completion|remaining|eindfactuur|slotfactuur|restant|eindafrekening)\b/i.test(l.description)) && !mine.some((l) => DEPOSIT.test(l.description))) {
    const deposits = history.filter((o) => { const x = read(o).items; return within(o, 180) && x.length > 0 && x.every((l) => DEPOSIT.test(l.description) && !REFUNDABLE.test(l.description)); });
    const paid = deposits.length === 1 ? cents(deposits[0].total, cur) : ZERO;
    const offset = cents(inv.discounts, cur) === paid || inv.lineItems.some((l) => { const v = cents(l.total, cur); return v === -paid || (v < ZERO && DEPOSIT.test(l.description)); });
    if (paid > ZERO && paid < total && !offset) add({
      key: `deposit-${deposits[0].id}`, rule: "duplicate_invoice", amount: paid, severity: "medium", confidence: "low",
      title: `Deposit of ${money(paid)} not taken off this final bill`,
      explanation: `Bill ${ref(deposits[0])} was a deposit. This bill reads as the final one and does not subtract it.`,
      expected: `The deposit subtracted: ${money(total - paid)}`, actual: money(total), evidence: [`Deposit bill: ${ref(deposits[0])}, ${money(paid)}`, "No matching minus line or discount on this bill"],
      uncertainty: "This bill may already show only the remaining part.", action: "Check the agreed total: deposit plus this bill should not exceed it.",
    });
  }

  // 11. A fee stated in the summary that is also billed as an ordinary line, with the total counting both.
  const feeLines = inv.lineItems.filter((l) => l.kind === "fee").reduce((s, l) => s + cents(l.total, cur), ZERO);
  const summaryFee = cents(inv.fees, cur) - feeLines;
  if (summaryFee > ZERO) {
    const twin = mine.find((l) => cents(l.total, cur) === summaryFee && /\b(fee|charge|delivery|shipping|admin|handling|service|kosten|toeslag|verzend)/i.test(l.description));
    const counted = inv.lineItems.reduce((s, l) => s + cents(l.total, cur), ZERO) + summaryFee - cents(inv.discounts, cur);
    if (twin && (counted === total || counted + cents(inv.taxAmount, cur) === total)) add({
      key: `fee-twice-${twin.id}`, amount: summaryFee, lines: [twin.id], severity: "medium", confidence: "medium",
      title: `Fee counted twice: “${twin.description}”`,
      explanation: `${money(summaryFee)} is billed as a line and added again as a fee under the lines. The total includes both.`,
      expected: "The fee once", actual: "The fee twice", evidence: [`Line: ${twin.description}, ${money(summaryFee)}`, `Fee in the summary: ${money(summaryFee)}`],
      uncertainty: "Two different fees can have the same price.", action: "Ask for one of the two to be removed.",
    });
  }

  // 12. Two lines that differ only by a cent or so, the usual way to get past an exact-repeat check.
  for (let i = 1; i < mine.length && i < 80; i++) {
    const b = mine[i], unit = cents(b.unitPrice, cur);
    const a = mine.slice(0, i).find((x) => {
      const u = cents(x.unitPrice, cur), diff = u > unit ? u - unit : unit - u;
      return diff > ZERO && diff * BigInt(200) <= (u > unit ? u : unit) && D(x.quantity).eq(D(b.quantity)) && normalizeDescription(x.description) === normalizeDescription(b.description);
    });
    if (a) add({
      key: `penny-${b.id}`, amount: cents(b.total, cur), lines: [b.id], severity: "low", confidence: "low",
      title: `Repeated with a slightly different price: “${b.description}”`,
      explanation: `Two lines read the same and their prices differ by less than half a percent.`,
      expected: "One line, or a clear difference between them", actual: `${money(cents(a.total, cur))} and ${money(cents(b.total, cur))}`,
      evidence: [`${a.description}: ${a.quantity} × ${a.unitPrice}`, `${b.description}: ${b.quantity} × ${b.unitPrice}`],
      uncertainty: "Two separate items can be priced a little differently.", action: "Ask what each line covers.",
    });
  }

  // 13. Utility and telecom bills print the period once, at the top. Two earlier bills that follow on from each other show it is
  // one account, so a third covering days already billed is charging them again.
  const period = billingPeriod(inv);
  if (period && !mine.some((l) => parsePeriod(l.description))) {
    const dated = history.flatMap((o) => { const p = billingPeriod(o); return p ? [{ o, p }] : []; }).sort((a, b) => a.p.start - b.p.start);
    const shared = (a: { start: number; end: number }, b: { start: number; end: number }) => daysBetween(Math.max(a.start, b.start), Math.min(a.end, b.end)) + 1;
    const backToBack = dated.length >= 2 && dated.every((d, i) => i === 0 || shared(dated[i - 1].p, d.p) <= 1);
        const hit = backToBack ? dated.find((d) => !sameNumber(d.o) && shared(d.p, period) >= 3 && !(d.p.start === period.start && d.p.end === period.end && read(d.o).bill !== me.bill) && read(d.o).lines.some((x) => me.byName.has(x.name))) : undefined;
    if (hit) {
      const days = shared(hit.p, period);
      add({
        key: `period-${hit.o.id}`, rule: "duplicate_invoice", amount: total > ZERO ? (total * BigInt(Math.min(days, period.days))) / BigInt(period.days) : ZERO, severity: "medium", confidence: "medium",
        title: `${days} days already billed on ${hit.o.number || hit.o.date}`,
        explanation: `This bill's period overlaps bill ${ref(hit.o)} by ${days} days, and your earlier bills from them followed on without overlapping.`,
        expected: "A period that starts after the last one ends", actual: `${days} days billed twice`,
        evidence: [`Overlap: ${days} of ${period.days} days`, `Earlier bill: ${ref(hit.o)}`],
        uncertainty: "A second meter, line or address has its own periods.", action: "Ask for the overlapping days to be credited.",
      });
    }
  }

  const wholeCounted =others.some((f) => f.ruleId === "duplicate_invoice" && D(f.amountAtRisk).gt(0));
  const lineCounted = (id: string) => others.some((f) => D(f.amountAtRisk).gt(0) && f.id.endsWith(`-${id}`));
  let billClaimed = wholeCounted;
  return claims.map((c) => {
    const rule = c.rule ?? "duplicate_line";
    const repeat = wholeCounted || (c.lines ? c.lines.some(lineCounted) : billClaimed);
    if (!c.lines && c.amount > ZERO) billClaimed = true;
    // A claim over several lines is one amount: only a single-line key ends in the line id the totals are deduplicated by.
    return makeFinding(inv, {
      ruleId: rule, key: c.key, classification: "REVIEW_NEEDED", severity: c.severity ?? "medium",
      title: c.title, explanation: c.explanation, expected: c.expected, actual: c.actual,
      difference: c.amount > ZERO ? money(c.amount) : "—", evidence: c.evidence,
      confidence: c.confidence ?? "low", confidenceReason: "Matched exactly on printed figures; only the vendor can say whether it was delivered twice.",
      uncertainty: c.uncertainty, recommendedAction: c.action,
      amountAtRisk: repeat ? "0.00" : fromMinor(c.amount, cur),
    });
  });
}
