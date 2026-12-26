/** Turns saved records into the inputs of the frontier modules. Read-only: nothing here creates or changes a finding. */
import { invoiceExposure } from "@/lib/data/selectors";
import { isSimulated } from "@/lib/evidence";
import { normalizeVendor } from "@/lib/audit/normalize";
import { escalationFor } from "@/lib/escalation";
import { caseFigures } from "@/lib/recovery";
import { robustBaseline } from "@/lib/quant/robust";
import type { AppState, AuditFinding, Invoice } from "@/lib/types";
import { eProcess, everCrossed } from "./eValueMartingale";
import { buildComplex, decompose, type Flow } from "./hodgeLedger";
import { fisherRaoBeta, fisherRaoGaussian, fitBeta, naturalStepBeta, naturalStepGaussian } from "./infoGeometry";
import { ASSUMED, disputePlan, horizonFrom, LEVELS, sepaRefundBy, solve } from "./optimalStopping";
import { billingDrift } from "./optimalTransport";
import { bottleneck, cloud, persistence, splitBelowLimit, type Bill } from "./persistentHomology";

const real = (i: Invoice) => !i.isCredit && !i.voided && !isSimulated(i);
const inOrder = (a: Invoice, b: Invoice) => a.date.localeCompare(b.date) || a.createdAt - b.createdAt;
const lineAmounts = (i: Invoice) => i.lineItems.map((l) => Number(l.total));
const taxShare = (i: Invoice) => (Number(i.total) > 0 ? Number(i.taxAmount) / Number(i.total) : 0);

/** This vendor's bills in this currency, up to and including this one, oldest first. */
export function vendorSeries(inv: Invoice, all: Invoice[]): Invoice[] {
  return [...all.filter((i) => i.id !== inv.id && i.vendorId === inv.vendorId && i.currency === inv.currency && real(i) && inOrder(i, inv) < 0).sort(inOrder), inv];
}

export function drift(inv: Invoice, all: Invoice[]) {
  return billingDrift(lineAmounts(inv), vendorSeries(inv, all).slice(0, -1).map(lineAmounts));
}

export function wealth(inv: Invoice, all: Invoice[], alpha = 0.05) {
  const steps = eProcess(vendorSeries(inv, all).map((i) => Number(i.total)));
  return { steps, last: steps[steps.length - 1], threshold: 1 / alpha, crossedAt: everCrossed(steps, alpha) };
}

export function stopping(inv: Invoice, state: AppState, open: AuditFinding[], today: string, debitDate = "") {
  const rec = state.recovery.find((r) => r.invoiceId === inv.id && r.status !== "dismissed" && r.status !== "recovered");
  const claim = Number(rec ? rec.amount : invoiceExposure(open, inv.total).toFixed(2));
  if (!(claim > 0)) return null;
  const promised = rec ? Number(caseFigures(rec).promised ?? 0) : 0;
  const offer = LEVELS.reduce((best, f, i) => (promised / claim >= f - 1e-9 ? i : best), 0);
  const dates = [
    ...(rec?.deadline ? [{ date: rec.deadline.date, source: rec.deadline.label }] : []),
    ...(state.medicalBills?.[inv.id]?.deadlines ?? []).filter((d) => d.date >= today).map((d) => ({ date: d.date, source: d.label })),
    ...(debitDate && sepaRefundBy(debitDate) >= today ? [{ date: sepaRefundBy(debitDate), source: "SEPA 8-week refund window" }] : []),
  ];
  const horizon = horizonFrom(today, dates);
  const daysSent = (rec && escalationFor(rec, today)?.daysSinceSent) || 0;
  const model = { ...ASSUMED, claim, offer, weeks: horizon.weeks, daysSent };
  const solution = horizon.expired ? null : solve(model);
  const lastDay = dates.map((d) => d.date).filter((d) => d >= today).sort()[0] ?? null;
  return { model, horizon, hasCase: !!rec, solution, plan: solution ? disputePlan(solution, model, today, lastDay) : null };
}

/** Fee money: from you to the billing vendor, and on to any other vendor a fee line names (a pass-through). */
export function feeFlows(all: Invoice[], currency: string, names: { id: string; name: string }[]): Flow[] {
  const others = names.map((v) => ({ ...v, key: normalizeVendor(v.name) })).filter((v) => v.key.length >= 4);
  return all.filter((i) => real(i) && i.currency === currency).flatMap((i) => i.lineItems.filter((l) => l.kind === "fee" && Number(l.total) > 0).flatMap((l) => {
    const text = ` ${normalizeVendor(l.description)} `;
    const via = others.find((v) => v.id !== i.vendorId && text.includes(` ${v.key} `));
    return [{ from: "you", to: i.vendorId, amount: Number(l.total) }, ...(via ? [{ from: i.vendorId, to: via.id, amount: Number(l.total) }] : [])];
  }));
}

export function ledgerShape(inv: Invoice, state: AppState) {
  const complex = buildComplex(feeFlows(state.invoices, inv.currency, state.vendors));
  return complex.edges.length ? { complex, hodge: decompose(complex) } : null;
}

export function geometry(inv: Invoice, all: Invoice[]) {
  const series = vendorSeries(inv, all), past = series.slice(0, -1);
  const logs = past.map((i) => Math.log(Number(i.total))).filter(Number.isFinite);
  const base = robustBaseline(logs), now = Math.log(Number(inv.total));
  if (!base || !Number.isFinite(now)) return null;
  const from = { mu: base.median, sigma: base.scale }, to = naturalStepGaussian(from, [now]);
  const beta = fitBeta(past.map(taxShare)), share = taxShare(inv);
  return { from, to, distance: fisherRaoGaussian(from, to), taxDistance: beta && share > 0 && share < 1 ? fisherRaoBeta(beta, naturalStepBeta(beta, [share])) : null };
}

export const LOOP = 0.25;
export function topology(inv: Invoice, all: Invoice[], limit = 0) {
  const bills = new Map<Invoice, Bill>(vendorSeries(inv, all).map((i) => [i, { amount: Number(i.total), date: i.date, taxRatio: taxShare(i) }]));
  const list = [...bills.values()], focus = bills.get(inv)!;
  const split = splitBelowLimit(list, limit, focus);
  const points = cloud(list);
  if (points.length < 4) return { n: points.length, split, shape: null };
  const now = persistence(points), before = persistence(cloud(list.slice(0, -1)));
  return { n: points.length, split, shape: { clusters: now.h0.filter((p) => p.death > 0.5).length, loops: now.h1.filter((p) => p.death - p.birth >= LOOP).length, longest: now.h1[0] ? now.h1[0].death - now.h1[0].birth : 0, change: bottleneck(before.h1, now.h1) } };
}
