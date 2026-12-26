import { normalizeInvoiceNumber } from "../audit/normalize";
import { realBills } from "../parity/bills";
import type { Invoice } from "../types";
import { cents, dayDiff, fromCents } from "./common";
import { groupId, type StatementLink } from "./grouping";
import type { Statement, StatementLine } from "./reconcile";

/**
 * A statement charge that matches no bill exactly but sits close to one: the card or bank added a small fee, or the amount was converted and
 * landed a little off. Overbill only suggests it. Accepting saves an ordinary link, and the remaining gap is then reported as the gap it is.
 */
export interface NearMatch {
  id: string; statementId: string; lineId: string; invoiceId: string;
  /** "fee": the statement is above the bill by a small amount. "fx": a small gap either way, the kind a currency conversion leaves. */
  reason: "fee" | "fx";
  /** Statement minus bill, in cents. Positive = the statement charged more. */
  gapCents: number;
  /** The gap as a share of the bill, one decimal. */
  gapPct: string;
  days: number;
}

/** Widest gap that is still "near": 4% of the bill, and at most 50.00. A bigger one is a real disagreement, not a fee. */
const MAX_PCT = 0.04, MAX_CENTS = 5000, FEE_CEILING = 1000, WINDOW_DAYS = 14;

export function proposeNearMatches(st: Statement, invoices: Invoice[], links: StatementLink[] = [], rejected: string[] = []): NearMatch[] {
  const used = links.filter((l) => l.statementId === st.id), usedLines = new Set(used.flatMap((l) => l.lineIds)), usedBills = new Set(used.flatMap((l) => l.invoiceIds));
  const free = realBills(invoices).filter((i) => i.vendorId === st.vendorId && i.currency === st.currency && !usedBills.has(i.id));
  const named = (ref: string) => { const k = normalizeInvoiceNumber(ref); return !!k && free.some((i) => normalizeInvoiceNumber(i.number) === k); };
  // A row that names a bill, or equals one to the cent, is already matched by the normal reconciliation.
  const exact = (l: StatementLine) => named(l.ref) || free.some((i) => cents(i.total) === cents(l.amount) && Math.abs(dayDiff(i.date, l.date)) <= 7);
  // A bill that another row already matches exactly is not on offer to a different row.
  const taken = new Set<string>();
  for (const l of st.lines.filter((x) => x.kind === "charge" && !usedLines.has(x.id))) {
    const k = normalizeInvoiceNumber(l.ref);
    for (const b of free) if ((k && normalizeInvoiceNumber(b.number) === k) || (!k && cents(b.total) === cents(l.amount) && Math.abs(dayDiff(b.date, l.date)) <= 7)) taken.add(b.id);
  }
  const rows = st.lines.filter((l) => l.kind === "charge" && !usedLines.has(l.id) && !exact(l));
  const out: NearMatch[] = [], claimed = new Set<string>();
  for (const l of rows) {
    const fits = free.filter((b) => {
      if (claimed.has(b.id) || taken.has(b.id)) return false;
      const gap = Math.abs(cents(l.amount) - cents(b.total)), total = cents(b.total);
      return total > 0 && gap > 0 && gap <= MAX_CENTS && gap / total <= MAX_PCT && Math.abs(dayDiff(b.date, l.date)) <= WINDOW_DAYS;
    });
    // Two bills fit the same row equally well: that is a choice for the person, not a suggestion.
    if (fits.length !== 1) continue;
    const bill = fits[0], gap = cents(l.amount) - cents(bill.total), id = groupId(st.id, [l.id], [bill.id]);
    if (rejected.includes(id)) continue;
    claimed.add(bill.id);
    out.push({
      id, statementId: st.id, lineId: l.id, invoiceId: bill.id,
      reason: gap > 0 && gap <= FEE_CEILING ? "fee" : "fx",
      gapCents: gap, gapPct: ((Math.abs(gap) / cents(bill.total)) * 100).toFixed(1), days: Math.abs(dayDiff(bill.date, l.date)),
    });
  }
  return out;
}

/** The link to save when a suggestion is accepted. */
export const linkFor = (m: NearMatch): Omit<StatementLink, "id"> & { id: string } => ({ id: m.id, statementId: m.statementId, lineIds: [m.lineId], invoiceIds: [m.invoiceId], manual: false });

/** One plain sentence for the suggestion, with the gap spelled out. */
export function nearMatchText(m: NearMatch, bill: Pick<Invoice, "number">, line: Pick<StatementLine, "amount" | "date">, money: (v: string) => string): string {
  const gap = money(fromCents(Math.abs(m.gapCents)));
  return m.reason === "fee"
    ? `${line.date} charge of ${money(line.amount)} looks like bill ${bill.number} plus a ${gap} fee (${m.gapPct}%), ${m.days} day${m.days === 1 ? "" : "s"} apart.`
    : `${line.date} charge of ${money(line.amount)} is ${gap} (${m.gapPct}%) ${m.gapCents > 0 ? "above" : "below"} bill ${bill.number}, the size of a currency conversion or rounding gap.`;
}
