import { D } from "./audit/money";
import { DAY, daysBetween, parseISO } from "./audit/normalize";
import { paymentStatusAt } from "./data/selectors";
import { cadenceOf, type Cadence } from "./subs/engine";
import { realBills } from "./parity/bills";
import type { AppState, Currency, Invoice, ISODate } from "./types";
import { vendorHref } from "./private-ref";

/**
 * Vendor and cycle coverage: for each vendor that bills on a rhythm, which months were billed, how much of each was settled,
 * which expected months have no bill, and which renewal, promo or notice dates are coming. Exact decimals, one currency per row.
 */
export type CellState = "settled" | "partial" | "unsettled" | "missing" | "none";
export interface CoverageCell { month: string; state: CellState; billed: string; settled: string; gap: string; invoiceIds: string[] }
export interface Cliff { kind: "renewal" | "notice" | "promo"; date: ISODate; daysUntil: number; label: string; href: string }
export interface CoverageRow {
  vendorId: string; vendorName: string; currency: Currency; cadence: Cadence;
  cells: CoverageCell[]; missing: string[]; billed: string; settled: string; gap: string; cliffs: Cliff[];
}

const STEP: Partial<Record<Cadence, number>> = { monthly: 1, quarterly: 3, yearly: 12 };
const mi = (month: string) => Number(month.slice(0, 4)) * 12 + Number(month.slice(5, 7)) - 1;
const monthOf = (i: number) => `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, "0")}`;
const median = (v: number[]) => { const s = [...v].sort((a, b) => a - b); return s.length ? s[s.length >> 1] : 0; };

/** What was actually paid on a bill: all of it when paid, the recorded part otherwise. */
const settledOf = (i: Invoice, asOf: string) => (paymentStatusAt(i, asOf) === "paid" ? D(i.total) : D(i.paidAmount ?? 0).clamp(0, D(i.total)));

export function coverageMap(state: AppState, asOf: ISODate, months = 12): CoverageRow[] {
  const nowIdx = mi(asOf.slice(0, 7)), from = nowIdx - months + 1;
  const bills = realBills(state.invoices);
  const rows: CoverageRow[] = [];
  for (const v of state.vendors) {
    const mine = bills.filter((i) => i.vendorId === v.id);
    // One currency per row: the one this vendor bills in most. Amounts in different currencies are never added.
    const cur = [...new Set(mine.map((i) => i.currency))].sort((a, b) => mine.filter((i) => i.currency === b).length - mine.filter((i) => i.currency === a).length)[0];
    const inCur = mine.filter((i) => i.currency === cur);
    const gaps = inCur.slice(1).map((i, k) => daysBetween(parseISO(inCur[k].date)!, parseISO(i.date)!)).filter((n) => n > 0);
    const cadence = inCur.length >= 3 ? cadenceOf(gaps) : null;
    const step = cadence ? STEP[cadence] : undefined;
    const cliffs = cliffsFor(state, v.id, asOf);
    if (!cadence || !step || !inCur.length) continue;
    const first = mi(inCur[0].date.slice(0, 7));
    const usualDay = median(inCur.map((i) => Number(i.date.slice(8, 10))));
    const cells: CoverageCell[] = [];
    for (let k = from; k <= nowIdx; k++) {
      const month = monthOf(k);
      const here = inCur.filter((i) => i.date.startsWith(month));
      const billed = here.reduce((a, i) => a.plus(D(i.total)), D(0));
      const settled = here.reduce((a, i) => a.plus(settledOf(i, asOf)), D(0));
      const expected = k >= first && (k - first) % step === 0;
      // The current month is only missing once the usual billing day has clearly passed.
      const due = expected && (k < nowIdx || Number(asOf.slice(8, 10)) > usualDay + 7);
      const state_: CellState = here.length ? (settled.gte(billed) ? "settled" : settled.gt(0) ? "partial" : "unsettled") : due ? "missing" : "none";
      cells.push({ month, state: state_, billed: billed.toFixed(2), settled: settled.toFixed(2), gap: billed.minus(settled).toFixed(2), invoiceIds: here.map((i) => i.id) });
    }
    const sum = (f: (c: CoverageCell) => string) => cells.reduce((a, c) => a.plus(D(f(c))), D(0)).toFixed(2);
    rows.push({ vendorId: v.id, vendorName: v.name, currency: cur, cadence, cells, missing: cells.filter((c) => c.state === "missing").map((c) => c.month), billed: sum((c) => c.billed), settled: sum((c) => c.settled), gap: sum((c) => c.gap), cliffs });
  }
  return rows.sort((a, b) => b.missing.length - a.missing.length || D(b.gap).comparedTo(D(a.gap)) || a.vendorName.localeCompare(b.vendorName));
}

/** Renewal, the last day to give notice, and the end of any promo price, within the next 120 days (or just past, for notice). */
export function cliffsFor(state: AppState, vendorId: string, asOf: ISODate, horizon = 120): Cliff[] {
  const v = state.vendors.find((x) => x.id === vendorId), c = v?.contract;
  if (!v || !c) return [];
  const out: Cliff[] = [];
  const push = (kind: Cliff["kind"], date: ISODate | undefined, label: string) => {
    const t = date ? parseISO(date) : null, now = parseISO(asOf);
    if (!date || t === null || now === null) return;
    const d = daysBetween(now, t);
    if (d >= 0 && d <= horizon) out.push({ kind, date, daysUntil: d, label, href: vendorHref(vendorId) });
  };
  push("renewal", c.renewalDate, `${v.name} renews`);
  if (c.renewalDate && c.noticeDays) {
    const ms = parseISO(c.renewalDate);
    if (ms !== null) push("notice", new Date(ms - c.noticeDays * DAY).toISOString().slice(0, 10), `Last day to give notice to ${v.name}`);
  }
  for (const t of c.tariffs ?? []) if (t.promoPrice) push("promo", t.promoEnds, `${v.name} promo price for “${t.match}” ends`);
  return out.sort((a, b) => a.date.localeCompare(b.date));
}

/** Every upcoming cliff across all vendors, soonest first, including vendors that do not bill on a clear rhythm. */
export function allCliffs(state: AppState, asOf: ISODate, horizon = 120): Cliff[] {
  return state.vendors.flatMap((v) => cliffsFor(state, v.id, asOf, horizon)).sort((a, b) => a.date.localeCompare(b.date));
}
