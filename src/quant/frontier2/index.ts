/** Turns saved bills into the inputs of the level-2 modules. Read-only: nothing here creates or changes a finding. */
import { netOf } from "@/lib/audit/history";
import { normalizeDescription } from "@/lib/audit/normalize";
import { median } from "@/lib/quant/extreme/core";
import { robustBaseline } from "@/lib/quant/robust";
import type { AppState, Invoice } from "@/lib/types";
import { vendorSeries } from "@/quant/frontier";
import { ASSUMED } from "@/quant/frontier/optimalStopping";
import { greeks } from "./pathGreeks";
import { leadLag, signature, signatureMmd, type Path } from "./pathSignatures";
import { mmdTest } from "./rkhsMmd";
import { leakage } from "./schrodingerBridge";
import { switchingConformal } from "./switchingConformal";
import { hinge, worstCase } from "./wassersteinDro";

export const WINDOW = 4, RECENT = 3, HALF_LIFE = 180;
const MAX_BILLS = 40;
const DAY = 86_400_000;
const total = (i: Invoice) => Number(i.total);
const taxShare = (i: Invoice) => (total(i) > 0 ? Number(i.taxAmount) / total(i) : 0);
// Every adapter reads the last entry as `inv` itself, so a bill with no positive total has no series at all.
const series = (inv: Invoice, all: Invoice[]) => (total(inv) > 0 ? vendorSeries(inv, all).filter((i) => total(i) > 0).slice(-MAX_BILLS) : []);

/** (time, log amount, tax share, log line count). Time runs 0..1 inside each window. */
export function billPath(bills: Invoice[]): Path {
  const at = bills.map((i) => Date.parse(i.date) / DAY), span = at[at.length - 1] - at[0] || 1;
  return bills.map((i, n) => [(at[n] - at[0]) / span, Math.log(total(i)), taxShare(i), Math.log1p(i.lineItems.length)]);
}

export function pathShape(inv: Invoice, all: Invoice[]) {
  const s = series(inv, all);
  const fees = (i: Invoice) => i.lineItems.filter((l) => l.kind === "fee").reduce((t, l) => t + Number(l.total), 0);
  const area = s.length >= 3 ? leadLag(s.map((i) => Math.log1p(Math.max(0, total(i) - Number(i.taxAmount) - fees(i)))), s.map((i) => Math.log1p(Math.max(0, fees(i))))) : null;
  const past = s.slice(0, -1);
  const normal = Array.from({ length: Math.max(0, past.length - WINDOW + 1) }, (_, i) => signature(billPath(past.slice(i, i + WINDOW))));
  if (normal.length < 3) return { area, mmd: null };
  const distance = signatureMmd([signature(billPath(s.slice(-WINDOW)))], normal);
  const limit = Math.max(0.05, ...normal.map((w, k) => signatureMmd([w], normal.filter((_, n) => n !== k))));
  return { area, mmd: { distance, limit, unusual: distance > limit } };
}

export function conformalBand(inv: Invoice, all: Invoice[]) {
  const logs = series(inv, all).map((i) => Math.log(total(i)));
  const run = switchingConformal(logs), step = run.steps[run.steps.length - 1];
  if (!step || !Number.isFinite(step.hi) || !Number.isFinite(step.lo)) return null;
  return { lo: Math.exp(step.lo), hi: Math.exp(step.hi), miss: step.miss, regimes: run.alphas.length };
}

export function stressBound(inv: Invoice, all: Invoice[]) {
  const s = series(inv, all), values = s.map(total), base = robustBaseline(values.slice(0, -1).map(Math.log));
  if (!base) return null;
  const usual = Math.exp(base.median), epsilon = (usual * base.scale) / Math.sqrt(values.length);
  return { ...worstCase(values, hinge(usual, 2 * Math.max(...values)), epsilon), usual, epsilon, n: values.length };
}

export function lineLeakage(inv: Invoice, all: Invoice[]) {
  const prev = series(inv, all).at(-2);
  const amounts = (i: Invoice) => i.lineItems.map((l) => Number(l.total)).filter((v) => v > 0);
  const out = prev ? leakage(amounts(prev), amounts(inv)) : null;
  return out && prev ? { ...out, against: prev.date } : null;
}

export function kernelShift(inv: Invoice, state: AppState) {
  const s = series(inv, state.invoices), recent = s.slice(-RECENT);
  const disputed = new Set(state.recovery.filter((r) => r.status !== "dismissed").map((r) => r.invoiceId));
  const base = s.slice(0, -RECENT).filter((i) => !disputed.has(i.id));
  if (recent.length < RECENT || base.length < 5) return null;
  const raw = (i: Invoice) => [Math.log(total(i)), taxShare(i), Math.log1p(i.lineItems.length)];
  const cols = base.map(raw), floors = [0.05, 0.02, 0.2];
  const scale = floors.map((floor, k) => { const v = cols.map((c) => c[k]), m = v.reduce((a, b) => a + b, 0) / v.length; return { m, sd: Math.max(floor, Math.sqrt(v.reduce((a, b) => a + (b - m) ** 2, 0) / v.length)) }; });
  const z = (i: Invoice) => raw(i).map((v, k) => (v - scale[k].m) / scale[k].sd);
  const test = mmdTest(recent.map(z), base.map(z));
  return test && { ...test, recent: recent.length, baseline: base.length };
}

/** Usual unit price per line description from earlier bills; a line never seen before counts as usual. */
export function sensitivity(inv: Invoice, all: Invoice[], daysSent = 0) {
  const past = series(inv, all).slice(0, -1);
  if (!past.length) return null;
  const prices = new Map<string, number[]>();
  for (const l of past.flatMap((i) => i.lineItems)) { const key = normalizeDescription(l.description); prices.set(key, [...(prices.get(key) ?? []), Number(l.unitPrice)]); }
  let billed = 0, usual = 0;
  for (const l of inv.lineItems) { const seen = prices.get(normalizeDescription(l.description)); billed += Number(l.total); usual += seen ? median(seen) * Number(l.quantity) : Number(l.total); }
  // The charge is the invoice's net after invoice-level discounts, not just the sum of its lines.
  const net = Number(netOf(inv));
  if (net > 0 && Math.abs(net - billed) > 0.005) billed = net;
  if (!(billed > 0)) return null;
  const rate = (i: Invoice) => { const net = total(i) - Number(i.taxAmount); return net > 0 ? Number(i.taxAmount) / net : 0; };
  return greeks({ billed, usual, taxRate: rate(inv), usualTaxRate: median(past.map(rate)), winProb: ASSUMED.winProb, halfLifeDays: HALF_LIFE, delayDays: daysSent });
}
