/** Patterns across many bills. One currency at a time; nothing here is evidence of wrongdoing, only a place to look. */
import { D, Decimal } from "./audit/money";
import { creditedByInvoice, creditedForCopies } from "./credits";
import { headlineState, dedupeCopies } from "./data/selectors";
import { isSimulated } from "./evidence";
import { billSeries } from "./series";
import type { AppState, Currency, Invoice } from "./types";

export const BENFORD_MIN = 100;
export const CENTS_MIN = 20;
/** Chi-square 5% critical values: 8 degrees of freedom (first digit) and 9 (second digit). */
const CRITICAL = { 1: 15.51, 2: 16.92 } as const;

export interface DigitRow { digit: number; count: number; observed: number; expected: number }
export interface Benford { position: 1 | 2; n: number; rows: DigitRow[]; chiSquare: number | null; verdict: "too_few" | "consistent" | "differs" }

const expectedShare = (position: 1 | 2, d: number): number =>
  position === 1 ? Math.log10(1 + 1 / d) : [1, 2, 3, 4, 5, 6, 7, 8, 9].reduce((t, k) => t + Math.log10(1 + 1 / (10 * k + d)), 0);

/** Digits are read from amounts of 10 or more, so a second digit is always a real one rather than padding. */
export function benford(amounts: Decimal[], position: 1 | 2): Benford {
  const digits = amounts.filter((a) => a.gte(10)).map((a) => Number(a.toFixed(2).replace(".", "")[position - 1]));
  const n = digits.length;
  const rows = (position === 1 ? [1, 2, 3, 4, 5, 6, 7, 8, 9] : [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]).map((digit) => {
    const count = digits.filter((d) => d === digit).length;
    return { digit, count, observed: n ? count / n : 0, expected: expectedShare(position, digit) };
  });
  if (n < BENFORD_MIN) return { position, n, rows, chiSquare: null, verdict: "too_few" };
  const chi = rows.reduce((t, r) => t + (r.count - r.expected * n) ** 2 / (r.expected * n), 0);
  return { position, n, rows, chiSquare: Number(chi.toFixed(2)), verdict: chi > CRITICAL[position] ? "differs" : "consistent" };
}

export interface CentEnding { label: string; count: number; share: number }
export interface Cents { n: number; groups: CentEnding[]; top: CentEnding[] }

export function centEndings(amounts: Decimal[]): Cents {
  const ends = amounts.map((a) => a.toFixed(2).slice(-2));
  const n = ends.length, share = (count: number) => (n ? count / n : 0);
  const group = (label: string, test: (e: string) => boolean) => { const count = ends.filter(test).length; return { label, count, share: share(count) }; };
  const counts = new Map<string, number>();
  for (const e of ends) counts.set(e, (counts.get(e) ?? 0) + 1);
  return {
    n,
    groups: [group("Whole (.00)", (e) => e === "00"), group("Half (.50)", (e) => e === "50"), group("Shop prices (.95, .99)", (e) => e === "95" || e === "99"), group("Other", (e) => !["00", "50", "95", "99"].includes(e))],
    top: [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 3).map(([e, count]) => ({ label: `.${e}`, count, share: share(count) })),
  };
}

export interface Dispersion { vendorId: string; vendorName: string; bills: number; min: string; median: string; max: string; spreadPct: number }

const median = (v: Decimal[]) => { const s = [...v].sort((a, b) => a.comparedTo(b)), m = s.length >> 1; return s.length % 2 ? s[m] : s[m - 1].plus(s[m]).div(2); };

/** Spread = average distance from the median bill, as a percentage of it (a median distance would read 0% whenever most bills match, hiding a rise). Needs 3 bills, so one odd bill cannot define "usual". */
export function priceDispersion(invoices: Invoice[]): Dispersion[] {
  const by = new Map<string, Invoice[]>();
  for (const i of invoices) by.set(i.vendorId, [...(by.get(i.vendorId) ?? []), i]);
  return [...by.values()].filter((l) => l.length >= 3).flatMap((l) => {
    const totals = l.map((i) => D(i.total)), mid = median(totals);
    if (mid.lte(0)) return [];
    const sorted = [...totals].sort((a, b) => a.comparedTo(b));
    return [{ vendorId: l[0].vendorId, vendorName: l[l.length - 1].vendorName, bills: l.length, min: sorted[0].toFixed(2), median: mid.toFixed(2), max: sorted[sorted.length - 1].toFixed(2),
      spreadPct: Number(totals.reduce((a, t) => a.plus(t.minus(mid).abs()), D(0)).div(totals.length).div(mid).times(100).toFixed(1)) }];
  }).sort((a, b) => b.spreadPct - a.spreadPct);
}

export interface Mix { recurring: string; oneOff: string; total: string; recurringBills: number; oneOffBills: number; series: { vendorId: string; vendorName: string; cadence: string; bills: number; total: string }[] }

export interface Portfolio { currency: Currency; bills: number; lines: number; first: Benford; second: Benford; cents: Cents; mix: Mix; dispersion: Dispersion[] }

/** Real bills only, re-sent copies once, less confirmed credits: the same spend the charts show. */
export function portfolio(state: Pick<AppState, "invoices" | "credits" | "settings">): Portfolio[] {
  const real = headlineState({ ...state, recovery: [] } as unknown as AppState).invoices.filter((i) => !i.isCredit && !i.voided && !isSimulated(i));
  const credited = creditedByInvoice(state);
  const unique = dedupeCopies(real).map(({ invoice, ids }) => ({ invoice, kept: D(invoice.total).minus(creditedForCopies(credited, ids, invoice.total)) }));
  const kept = new Map(unique.map((u) => [u.invoice.id, u.kept]));
  const currencies = [...new Set(unique.map((u) => u.invoice.currency))];
  return currencies.map((currency) => {
    const bills = unique.map((u) => u.invoice).filter((i) => i.currency === currency);
    const amounts = bills.flatMap((i) => i.lineItems.map((l) => D(l.total))).filter((v) => v.gt(0));
    const sum = (l: Invoice[]) => l.reduce((t, i) => t.plus(kept.get(i.id) ?? D(0)), D(0));
    const regular = billSeries(bills).filter((s) => s.cadence !== "ad-hoc");
    const inSeries = new Set(regular.flatMap((s) => s.bills.map((b) => b.id)));
    const recurring = bills.filter((i) => inSeries.has(i.id)), oneOff = bills.filter((i) => !inSeries.has(i.id));
    return {
      currency, bills: bills.length, lines: amounts.length,
      first: benford(amounts, 1), second: benford(amounts, 2), cents: centEndings(amounts),
      mix: { recurring: sum(recurring).toFixed(2), oneOff: sum(oneOff).toFixed(2), total: sum(bills).toFixed(2), recurringBills: recurring.length, oneOffBills: oneOff.length,
        series: regular.map((s) => ({ vendorId: s.vendorId, vendorName: s.bills[s.bills.length - 1].vendorName, cadence: s.cadence, bills: s.bills.length, total: sum(s.bills.filter((b) => inSeries.has(b.id))).toFixed(2) })).sort((a, b) => Number(b.total) - Number(a.total)) },
      dispersion: priceDispersion(bills),
    };
  }).sort((a, b) => Number(b.currency === state.settings.currency) - Number(a.currency === state.settings.currency) || b.bills - a.bills);
}
