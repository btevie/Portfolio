import { D } from "../audit/money";
import { allCreditPositions } from "../credits";
import { isSimulated } from "../evidence";
import { caseFigures } from "../recovery";
import type { AppState, Currency, Invoice } from "../types";
import { normalizeVendor } from "../audit/normalize";
import { numberInMemo, shortHash, vendorInMemo, type BankTx } from "./match";

/** Matches statement rows to what is still open: unpaid bills, disputes awaiting money, unsettled credit notes. Suggestions only; nothing is recorded until the person confirms. */
export interface Settlement {
  id: string;
  kind: "bill" | "case" | "credit";
  strength: "strong" | "medium";
  tx: BankTx;
  /** Invoice, recovery case or credit note id. */
  targetId: string;
  label: string;
  currency: Currency;
  /** Evidence stored with a recorded refund, so the same statement row is not offered twice. */
  reference: string;
  reason: string;
  warning?: string;
}

const CLOSED = new Set(["recovered", "dismissed"]);

/** One reference per statement row, stable across re-exports (no line numbers). Identical rows are counted apart. */
function references(txs: BankTx[], withCurrency = true, canonical = true): Map<BankTx, string> {
  const seen = new Map<string, number>();
  return new Map(txs.map((t) => {
    // The currency is part of the identity; rows recorded before that (legacy references) are still recognised via `withCurrency = false`.
    const base = `bank:${t.date} ${canonical ? D(t.amount).toString() : t.amount}${withCurrency && t.currency ? ` ${t.currency}` : ""} ${shortHash(t.description)}`;
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    return [t, n > 1 ? `${base} #${n}` : base];
  }));
}

export function matchSettlements(outgoing: BankTx[], incoming: BankTx[], state: AppState): Settlement[] {
  const out: Settlement[] = [];
  const claimed = new Set<string>();
  const real = state.invoices.filter((i) => !isSimulated(i));
  const bills = real.filter((i) => !i.isCredit);
  const byTotal = new Map<string, number>();
  const totalKey = (i: Invoice) => JSON.stringify([normalizeVendor(i.vendorName), i.currency, D(i.total).toString()]);
  for (const b of bills) byTotal.set(totalKey(b), (byTotal.get(totalKey(b)) ?? 0) + 1);

  const due = new Map<string, Invoice[]>();
  for (const b of bills) {
    if (b.paymentStatus === "paid") continue;
    const rest = D(b.total).minus(D(b.paidAmount ?? 0));
    if (!rest.gt(0)) continue;
    const k = rest.toString(), list = due.get(k);
    if (list) list.push(b); else due.set(k, [b]);
  }
  const disputed = new Set(state.recovery.filter((r) => r.invoiceId && !CLOSED.has(r.status)).map((r) => r.invoiceId));
  const outRefs = references(outgoing);
  const pay = (t: BankTx, inv: Invoice, strength: Settlement["strength"], reason: string) => {
    claimed.add(inv.id);
    out.push({ id: `bill:${inv.id}`, kind: "bill", strength, tx: t, targetId: inv.id, label: `${inv.vendorName} ${inv.number}`, currency: inv.currency, reference: outRefs.get(t)!, reason,
      ...(disputed.has(inv.id) ? { warning: "You have an open dispute on this bill." } : {}) });
  };
  // Claimed targets stay in the candidate set: identity and ambiguity are judged first, then a claimed target is skipped.
  const open = (t: BankTx) => (due.get(D(t.amount).toString()) ?? []).filter((i) => !t.currency || t.currency === i.currency);
  // Everything a row could be naming, paid or not: identity is settled here, and only then is the named bill checked for being payable.
  const payable = (i: Invoice) => i.paymentStatus !== "paid" && D(i.total).minus(D(i.paidAmount ?? 0)).gt(0);
  const everyNamed = (t: BankTx) => bills.filter((i) => (!t.currency || t.currency === i.currency) && (D(i.total).eq(t.amount) || (payable(i) && D(i.total).minus(D(i.paidAmount ?? 0)).eq(t.amount))));
  const used = new Set<BankTx>();
  // Quoted invoice numbers go first, so a vague row cannot take a bill that a precise row names.
  for (const t of outgoing) {
    let c = everyNamed(t).filter((i) => numberInMemo(t, i));
    if (c.length > 1) c = c.filter((i) => vendorInMemo(t, i));
    if (c.length === 1) { used.add(t); if (payable(c[0]) && !claimed.has(c[0].id) && open(t).includes(c[0])) pay(t, c[0], "strong", "Same amount, and the description quotes the invoice number."); }
  }
  for (const t of outgoing) {
    if (used.has(t)) continue;
    // Only when that vendor has exactly one bill of this amount, paid or not: otherwise the payment could belong to another month.
    // A part-paid bill is matched on its remainder, so no other bill of that vendor may carry the paid amount as its total either.
    const rivals = (i: Invoice) => byTotal.get(JSON.stringify([normalizeVendor(i.vendorName), i.currency, D(t.amount).toString()])) ?? 0;
    const c = open(t).filter((i) => vendorInMemo(t, i) && t.date >= i.date && byTotal.get(totalKey(i)) === 1 && rivals(i) === (D(i.total).eq(t.amount) ? 1 : 0));
    if (c.length === 1 && !claimed.has(c[0].id)) pay(t, c[0], "medium", "Same amount and vendor; no invoice number quoted.");
  }

  // The amount in a stored reference may be spelled "40.20" or "40.2": both are the same row.
  const canon = (ref: string) => ref.replace(/^(bank:\S+ )(\S+)/, (_m, head: string, amt: string) => { try { return head + D(amt).toString(); } catch { return head + amt; } });
  const recorded = new Set([
    ...state.recovery.flatMap((r) => (r.events ?? []).map((e) => canon(e.reference ?? ""))),
    ...state.credits.flatMap((c) => c.events.map((e) => canon(e.reference ?? ""))),
  ]);
  const byId = new Map(real.map((i) => [i.id, i]));
  const cases = state.recovery.filter((r) => !CLOSED.has(r.status) && r.source !== "demo").map((r) => ({ r, left: caseFigures(r).outstanding, inv: r.invoiceId ? byId.get(r.invoiceId) : undefined }));
  const credits = allCreditPositions({ invoices: real, credits: state.credits }).filter((p) => p.remaining.gt(0));
  // Rows recorded earlier may carry the raw amount text and/or no currency: every older spelling still counts as the same row.
  const inRefs = references(incoming), olderRefs = [references(incoming, true, false), references(incoming, false, true), references(incoming, false, false)];
  const named = (t: BankTx, vendorName: string) => vendorInMemo(t, { vendorName });
  // A row exported without a currency may have been recorded earlier with one: try every currency a target could have.
  const currencies = [...new Set([...state.recovery.map((r) => r.currency), ...state.invoices.filter((i) => i.isCredit).map((i) => i.currency)])];
  const qualified = currencies.map((c) => [...references(incoming.map((x) => (x.currency ? x : { ...x, currency: c }))).values()]);
  const seenBefore = (t: BankTx, reference: string, at: number) =>
    recorded.has(canon(reference)) || olderRefs.some((m) => recorded.has(canon(m.get(t)!))) || (!t.currency && qualified.some((list) => recorded.has(canon(list[at]))));
  for (const [at, t] of incoming.entries()) {
    const reference = inRefs.get(t)!;
    if (seenBefore(t, reference, at)) continue;
    const amount = D(t.amount), fits = (cur: Currency) => !t.currency || t.currency === cur;
    const note = credits.filter((p) => fits(p.credit.currency) && amount.eq(p.remaining) && numberInMemo(t, p.credit));
    const hits = cases.filter(({ r, left, inv }) => fits(r.currency) && amount.lte(left)
      && ((inv && numberInMemo(t, inv)) || (amount.eq(left) && named(t, r.vendorName))));
    const addCredit = (p: (typeof credits)[number], strength: Settlement["strength"], reason: string) => {
      claimed.add(p.credit.id);
      out.push({ id: `credit:${p.credit.id}`, kind: "credit", strength, tx: t, targetId: p.credit.id, label: `Credit note ${p.credit.vendorName} ${p.credit.number}`, currency: p.credit.currency, reference, reason });
    };
    if (note.length === 1) { if (!claimed.has(note[0].credit.id)) addCredit(note[0], "strong", "Same amount as the unsettled credit, and the description quotes its number."); continue; }
    if (hits.length === 1) {
      const { r, left, inv } = hits[0];
      if (claimed.has(r.id)) continue;
      claimed.add(r.id);
      const quoted = !!inv && numberInMemo(t, inv);
      out.push({ id: `case:${r.id}`, kind: "case", strength: quoted && amount.eq(left) ? "strong" : "medium", tx: t, targetId: r.id, label: `${r.vendorName}: ${r.title}`, currency: r.currency, reference,
        reason: amount.eq(left) ? `Money in equals what this dispute is still waiting for${quoted ? ", and quotes the invoice number" : ""}.` : "Money in quotes the disputed invoice number but covers only part of the amount." });
      continue;
    }
    if (hits.length) continue; // two disputes fit equally well: never guess
    const loose = credits.filter((p) => fits(p.credit.currency) && amount.eq(p.remaining) && named(t, p.credit.vendorName));
    if (loose.length === 1 && !claimed.has(loose[0].credit.id)) addCredit(loose[0], "medium", "Same amount and vendor as an unsettled credit note.");
  }
  return out;
}
