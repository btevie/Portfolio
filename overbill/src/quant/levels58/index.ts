/** Turns saved bills and cases into the inputs of levels 5 to 8. Read-only: nothing here creates or changes a finding. Only bills dated up to this one count. */
import { D } from "../../lib/audit/money";
import { normalizeDescription } from "../../lib/audit/normalize";
import { dedupeCopies, invoiceExposure } from "../../lib/data/selectors";
import { disputeOutcome } from "../../lib/dispute-outcome";
import { isSimulated } from "../../lib/evidence";
import { concedeRate } from "../../lib/quant/ev-rank";
import { digitTest, lineAmountsByCurrency } from "../../lib/quant/digits";
import { caseFigures } from "../../lib/recovery";
import type { AppState, AuditFinding, Invoice } from "../../lib/types";
import { bootstrapCents } from "../level5/bootstrap";
import { nigPrior, nigSummary, nigUpdate } from "../level5/normalInverseGamma";
import { mannWhitney, signedRank } from "../level5/rankTests";
import { decompose, monthIndex, type MonthPoint } from "../level6/decompose";
import { scoreForecasts } from "../level6/forecastError";
import { volatilityBand, walkForward } from "../level6/volatility";
import { testLines } from "../level7/lineFdr";
import { roundingProfile } from "../level7/rounding";
import { billShock, type Obligation } from "../level7/shortfall";
import { recoveryValue } from "../level8/recoveryValue";
import { feeCreep } from "../level8/regimeSwitch";
import { chiSquareP, median } from "./core";

export function cents(v: string | undefined): number {
  const n = D(v).times(100).toDecimalPlaces(0).toNumber();
  return Number.isSafeInteger(n) ? n : 0;
}
const counts = (i: Invoice) => !i.isCredit && !i.voided && !isSimulated(i);
const inOrder = (a: Invoice, b: Invoice) => a.date.localeCompare(b.date) || a.createdAt - b.createdAt;

/** This vendor's earlier bills in the same currency, oldest first, re-sent copies counted once and one-offs left out. */
export function history(inv: Invoice, all: Invoice[]): Invoice[] {
  const past = all.filter((i) => i.id !== inv.id && i.vendorId === inv.vendorId && i.currency === inv.currency && counts(i) && !i.excludeFromHistory && inOrder(i, inv) < 0);
  return dedupeCopies([...past, inv]).filter((g) => !g.ids.includes(inv.id)).map((g) => g.invoice).sort(inOrder);
}

function monthly(bills: Invoice[], of: (i: Invoice) => number): MonthPoint[] {
  const by = new Map<string, number>();
  for (const b of bills) by.set(b.date.slice(0, 7), (by.get(b.date.slice(0, 7)) ?? 0) + of(b));
  return [...by].sort(([a], [b]) => a.localeCompare(b)).map(([month, c]) => ({ month, cents: c }));
}
const total = (i: Invoice) => cents(i.total);
const feeCents = (i: Invoice) => i.lineItems.filter((l) => l.kind === "fee").reduce((s, l) => s + cents(l.total), 0);

export function inference(inv: Invoice, all: Invoice[]) {
  const past = history(inv, all).map(total), current = total(inv), values = [...past, current];
  const boot = bootstrapCents(past, { seed: `boot:${inv.id}` });
  // Recent against earlier: the last six bills (or the newer half when there are fewer than twelve) including this one.
  const cut = Math.min(6, Math.floor(values.length / 2)), recent = values.slice(values.length - cut), earlier = values.slice(0, values.length - cut);
  const shift = cut >= 3 ? mannWhitney(recent, earlier) : null;
  const months = monthly([...history(inv, all), inv], total), at = new Map(months.map((m) => [monthIndex(m.month), m.cents]));
  const diffs = months.flatMap((m) => { const was = at.get(monthIndex(m.month) - 12); return was === undefined ? [] : [m.cents - was]; }).slice(-12);
  const nig = past.length >= 2 ? nigSummary(nigUpdate(nigPrior(past[0]), past.slice(1))) : null;
  return { n: past.length, current, boot, shift, recent: cut ? Math.round(median(recent)) : 0, earlier: cut ? Math.round(median(earlier)) : 0, pairs: diffs.length, yearly: diffs.length >= 5 ? signedRank(diffs) : null, nig };
}

export function timeSeries(inv: Invoice, all: Invoice[]) {
  const series = monthly([...history(inv, all), inv], total).slice(-60);
  return { months: series.length, seasonal: !!decompose(series.slice(0, -1)), band: volatilityBand(series), score: scoreForecasts(walkForward(series).rows) };
}

/** The next bill of every vendor that bills regularly (3+ bills, about one to three months apart, not gone quiet). */
export function obligations(inv: Invoice, all: Invoice[]): Obligation[] {
  const by = new Map<string, Invoice[]>();
  for (const { invoice } of dedupeCopies(all.filter((i) => i.currency === inv.currency && counts(i) && i.date <= inv.date))) by.set(invoice.vendorId, [...(by.get(invoice.vendorId) ?? []), invoice]);
  const day = (d: string) => Date.parse(d) / 86_400_000;
  return [...by].flatMap(([id, bills]) => {
    const b = bills.sort(inOrder).filter((i) => !i.excludeFromHistory).slice(-24);
    if (b.length < 3) return [];
    const gap = median(b.slice(1).map((i, k) => day(i.date) - day(b[k].date)));
    return gap >= 20 && gap <= 100 && day(inv.date) - day(b[b.length - 1].date) <= 2 * gap ? [{ name: id, history: b.map(total) }] : [];
  });
}

export function tailAndForensics(inv: Invoice, all: Invoice[]) {
  const past = history(inv, all), key = (l: Invoice["lineItems"][number]) => `${l.kind}|${normalizeDescription(l.description)}`;
  const seen = new Map<string, number[]>();
  for (const b of past) {
    const sums = new Map<string, number>();
    for (const l of b.lineItems) sums.set(key(l), (sums.get(key(l)) ?? 0) + cents(l.total));
    for (const [k, v] of sums) seen.set(k, [...(seen.get(k) ?? []), v]);
  }
  const now = new Map<string, { label: string; cents: number }>();
  for (const l of inv.lineItems) now.set(key(l), { label: now.get(key(l))?.label ?? l.description, cents: (now.get(key(l))?.cents ?? 0) + cents(l.total) });
  const lines = testLines([...now].map(([k, v]) => ({ ...v, history: (seen.get(k) ?? []).slice(-24) })));
  const own = [...past, inv], amounts = lineAmountsByCurrency(own).find((x) => x.currency === inv.currency)?.amounts ?? [];
  const benford = digitTest(amounts, "first");
  const fees = own.flatMap((b) => b.lineItems.filter((l) => l.kind === "fee").map((l) => cents(l.total)));
  return { lines, untested: now.size - lines.length, amounts: amounts.length, benford: benford && { ...benford, p: chiSquareP(benford.chi2, 8) }, rounding: roundingProfile(fees), shock: billShock(obligations(inv, all), { seed: `shock:${inv.currency}:${inv.date}` }) };
}

export function regimeAndRecovery(inv: Invoice, state: AppState, open: AuditFinding[], today: string) {
  const own = [...history(inv, state.invoices), inv];
  // Fees when most bills carry them, else the whole total.
  const useFees = own.filter((b) => feeCents(b) > 0).length * 2 > own.length;
  const regime = feeCreep(monthly(own, useFees ? feeCents : total).slice(-36).map((m) => m.cents));

  const live = state.recovery.find((r) => r.invoiceId === inv.id && r.status !== "dismissed" && r.status !== "recovered" && r.currency === inv.currency);
  const claimCents = cents(live ? live.amount : invoiceExposure(open, inv.total).toFixed(2));
  let wins = 0, losses = 0;
  const shares: number[] = [];
  for (const r of state.recovery.filter((r) => r.vendorId === inv.vendorId && r.id !== live?.id)) {
    const out = disputeOutcome(r, today), f = caseFigures(r);
    if (out === "rejected" && f.resolved.lte(0)) losses++;
    else if ((out === "settled" || out === "partial") && f.resolved.gt(0) && f.claimed.gt(0)) { wins++; shares.push(f.resolved.div(f.claimed).toNumber()); }
  }
  const biggest = open.filter((f) => !f.informational).sort((a, b) => D(b.amountAtRisk).cmp(D(a.amountAtRisk)))[0];
  const value = recoveryValue({ claimCents, wins, losses, shares, priorWin: biggest ? concedeRate(biggest.ruleId) : 0.5, seed: `ev:${inv.id}` });
  return { useFees, months: monthly(own, total).length, regime, value };
}
