/**
 * One net open balance per bill that every offset agrees with: credit notes, a voided bill, and a short-payment that deducts a disputed credit.
 * Built on `billPosition` (which already nets credits, part payments and recorded recoveries) and kept in integer minor units, so each
 * offset is counted once and the balance can be proved:  billed − credited − shortPaid − cash paid + overpaid = open.
 * A credit that is already applied through a credit note is never deducted a second time just because a short-payment names it.
 */
import { fromMinor, toMinor } from "../engine/minor";
import { normalizeInvoiceNumber } from "../audit/normalize";
import { billPosition } from "./position";
import type { ShortPay } from "../short-pay";
import type { AppState, Invoice } from "../types";

const ZERO = BigInt(0);
const min = (a: bigint, b: bigint) => (a < b ? a : b);

export interface NetOpen {
  invoiceId: string; currency: string;
  /** Exact decimal strings in the bill's currency. */
  billed: string; credited: string; shortPaid: string; cash: string; open: string; overpaid: string;
  /** Money paid on a voided bill: owed back, or to be moved to its replacement. */
  owedBack: string;
  voided: boolean;
  /** billed − credited − shortPaid − cash + overpaid = open, in minor units. */
  balanced: boolean;
  /** A short-payment deducted more than was open, or named a credit that was already applied. Plain sentences. */
  notes: string[];
}

type Src = Pick<AppState, "invoices" | "credits" | "recovery">;

export function netOpen(state: Src, inv: Invoice, shortPays: readonly ShortPay[] = []): NetOpen {
  const cur = inv.currency, m = (v: string) => toMinor(v, cur), f = (n: bigint) => fromMinor(n, cur), notes: string[] = [];
  const paid = inv.paymentStatus === "paid" ? m(inv.total) : m(inv.paidAmount ?? "0");
  if (inv.voided) {
    const owed = paid > ZERO ? paid : ZERO;
    if (owed > ZERO) notes.push(inv.voided.supersededBy ? "This bill was replaced after a payment was recorded: move the payment to the replacement or ask for it back." : "This bill was voided after a payment was recorded: ask for it back.");
    return { invoiceId: inv.id, currency: cur, billed: f(ZERO), credited: f(ZERO), shortPaid: f(ZERO), cash: f(owed), open: f(ZERO), overpaid: f(ZERO), owedBack: f(owed), voided: true, balanced: true, notes };
  }
  const pos = billPosition(state, inv);
  const billed = m(pos.billed), credited = m(pos.credited), cash = m(pos.paid) - m(pos.returned), outstanding = m(pos.outstanding), overpaid = m(pos.overpaid);

  // Credit references already applied through a credit note on this bill: a short-payment must not deduct them again.
  const applied = new Set(pos.creditIds.map((id) => state.invoices.find((i) => i.id === id)).filter((i): i is Invoice => !!i).map((i) => normalizeInvoiceNumber(i.number)));
  let offset = ZERO;
  for (const sp of shortPays) {
    if (sp.invoiceId !== inv.id && !pos.copyIds.includes(sp.invoiceId)) continue;
    if (sp.currency !== cur) { notes.push("A short-payment in another currency was left out."); continue; }
    for (const c of sp.credits) {
      const used = m(c.used);
      if (used <= ZERO) continue;
      if (applied.has(normalizeInvoiceNumber(c.ref))) { notes.push(`Credit ${c.ref} is already applied to this bill, so the short-payment does not deduct it again.`); continue; }
      offset += used;
    }
  }
  const shortPaid = min(offset, outstanding);
  if (offset > shortPaid) notes.push(`A short-payment deducts ${f(offset)}, but only ${f(outstanding)} was open.`);
  const open = outstanding - shortPaid;
  return {
    invoiceId: inv.id, currency: cur, billed: f(billed), credited: f(credited), shortPaid: f(shortPaid), cash: f(cash), open: f(open), overpaid: f(overpaid), owedBack: f(ZERO), voided: false,
    balanced: billed - credited - shortPaid - cash + overpaid === open, notes,
  };
}

/** Net open balance per currency over every live bill. A currency is never added to another. */
export function openByCurrency(state: Src, shortPays: readonly ShortPay[] = []): Record<string, string> {
  const by = new Map<string, bigint>(), seen = new Set<string>();
  for (const inv of [...state.invoices].sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id))) {
    if (inv.isCredit || inv.voided || inv.extraction === "mock" || seen.has(inv.id)) continue;
    const n = netOpen(state, inv, shortPays), pos = billPosition(state, inv);
    pos.copyIds.forEach((id) => seen.add(id));
    by.set(inv.currency, (by.get(inv.currency) ?? ZERO) + toMinor(n.open, inv.currency));
  }
  return Object.fromEntries([...by].map(([c, v]) => [c, fromMinor(v, c)]));
}
