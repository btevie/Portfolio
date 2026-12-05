/** Turns saved bills into the inputs of the level-3 modules. Read-only: nothing here creates or changes a finding. */
import { normalizeDescription } from "@/lib/audit/normalize";
import { invoiceExposure } from "@/lib/data/selectors";
import { centsToString, median, toCents } from "@/lib/quant/extreme/core";
import type { AppState, AuditFinding, Invoice } from "@/lib/types";
import { isSimulated } from "@/lib/evidence";
import { vendorSeries } from "@/quant/frontier";
import { fitHawkes, type Event } from "./hawkesProcess";
import { sirFilter } from "./particleFilter";
import { rpca } from "./rpcaDecomp";
import { components, fiedler } from "./spectralConductance";
import { solveStackelberg } from "./stackelbergDispute";
import { fitPair } from "./tailCopula";

const MAX_ROWS = 60, MAX_COLS = 30, MAX_NODES = 120, DAY = 86_400_000;
const usable = (all: Invoice[], currency: string) => all.filter((i) => !i.isCredit && !isSimulated(i) && i.currency === currency);
const oldest = (a: Invoice, b: Invoice) => a.date.localeCompare(b.date) || a.createdAt - b.createdAt;
const sum = (v: number[]) => v.reduce((a, b) => a + b, 0);
const kindCents = (i: Invoice, kind: "item" | "fee") => sum(i.lineItems.filter((l) => l.kind === kind).map((l) => toCents(l.total)));

/** One row per bill from this vendor (period), one column per line description; entries are cents. Other vendors are left out: their unshared lines would make every ordinary charge look sparse. */
export function spendMatrix(inv: Invoice, all: Invoice[]) {
  const bills = vendorSeries(inv, all).slice(-MAX_ROWS);
  const weight = new Map<string, number>();
  for (const l of bills.flatMap((i) => i.lineItems)) { const k = normalizeDescription(l.description); weight.set(k, (weight.get(k) ?? 0) + Math.abs(toCents(l.total))); }
  const ranked = [...weight].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([k]) => k);
  const columns = ranked.length > MAX_COLS ? [...ranked.slice(0, MAX_COLS - 1), "all other lines"] : ranked;
  const M = bills.map((i) => { const row: number[] = new Array(columns.length).fill(0); for (const l of i.lineItems) { const at = columns.indexOf(normalizeDescription(l.description)); row[at < 0 ? columns.length - 1 : at] += toCents(l.total); } return row; });
  return { bills, columns, M };
}

export function sparseSupport(inv: Invoice, all: Invoice[]) {
  const { bills, columns, M } = spendMatrix(inv, all);
  if (bills.length < 4 || columns.length < 2) return null;
  const out = rpca(M, { tol: 1e-7 }), row = bills.findIndex((i) => i.id === inv.id);
  const entries = out.S[row].map((v, j) => ({ label: columns[j], cents: Math.round(v), billed: M[row][j] })).filter((e) => e.cents >= 100).sort((a, b) => b.cents - a.cents);
  return { entries, cents: sum(entries.map((e) => e.cents)), rank: out.rank, rows: bills.length, columns: columns.length, converged: out.converged };
}

/** Events are fee lines and disputes with this vendor. Marks are amounts in cents. */
export function feeCascade(inv: Invoice, state: AppState) {
  const series = vendorSeries(inv, state.invoices);
  const raw = [
    ...series.flatMap((i) => i.lineItems.filter((l) => l.kind === "fee" && toCents(l.total) > 0).map((l) => ({ date: i.date, mark: toCents(l.total) }))),
    ...state.recovery.filter((r) => r.vendorId === inv.vendorId && r.currency === inv.currency && r.status !== "dismissed")
      .flatMap((r) => { const i = series.find((s) => s.id === r.invoiceId); return i ? [{ date: i.date, mark: toCents(r.amount) }] : []; }),
  ];
  const start = Date.parse(series[0].date), end = (Date.parse(inv.date) - start) / DAY + 1;
  const events: Event[] = raw.map((e) => ({ t: (Date.parse(e.date) - start) / DAY, mark: e.mark }));
  return { count: events.length, fit: fitHawkes(events, end) };
}

export function jointTail(inv: Invoice, all: Invoice[]) {
  const s = vendorSeries(inv, all).slice(-120);
  const vars: [string, number[]][] = [["base charges", s.map((i) => kindCents(i, "item"))], ["fees", s.map((i) => kindCents(i, "fee"))], ["tax", s.map((i) => toCents(i.taxAmount))]];
  const pairs = vars.flatMap(([a, x], i) => vars.slice(i + 1).flatMap(([b, y]) => { const fit = fitPair(x, y); return fit ? [{ a, b, ...fit }] : []; }));
  return pairs.length ? { n: s.length, top: pairs.reduce((p, q) => (q.gumbelLambdaU > p.gumbelLambdaU ? q : p)) } : null;
}

/** The rate is the unit price of the line seen on the most bills, relative to its early median. */
export function hiddenRate(inv: Invoice, all: Invoice[]) {
  const s = vendorSeries(inv, all).slice(-60);
  const keys = inv.lineItems.filter((l) => l.kind === "item" && toCents(l.unitPrice) > 0).map((l) => normalizeDescription(l.description));
  const priced = (key: string) => s.flatMap((i) => { const l = i.lineItems.find((x) => normalizeDescription(x.description) === key); return l && toCents(l.unitPrice) > 0 ? [Number(l.unitPrice)] : []; });
  const best = keys.map((key) => ({ key, prices: priced(key) })).sort((a, b) => b.prices.length - a.prices.length)[0];
  if (!best || best.prices.length < 4) return null;
  const usual = median(best.prices.slice(0, 3)), run = sirFilter(best.prices.map((p) => p / usual));
  return run && { line: best.key, usual, n: best.prices.length, last: run.steps[run.steps.length - 1] };
}

/** Vendors linked to the line wordings they use, within one currency. Reports on the connected part holding this vendor. */
export function vendorGraph(inv: Invoice, all: Invoice[]) {
  const nodes: { id: string; label: string; vendor: boolean }[] = [], at = new Map<string, number>(), edges = new Map<string, number>();
  const node = (id: string, label: string, vendor: boolean) => { let i = at.get(id); if (i === undefined) { i = nodes.length; at.set(id, i); nodes.push({ id, label, vendor }); } return i; };
  for (const b of [...usable(all, inv.currency)].sort(oldest).reverse()) for (const l of b.lineItems) {
    if (nodes.length >= MAX_NODES) break;
    const v = node(`v:${b.vendorId}`, b.vendorName, true), c = node(`l:${normalizeDescription(l.description)}`, l.description, false);
    edges.set(`${v}:${c}`, (edges.get(`${v}:${c}`) ?? 0) + 1);
  }
  const A = nodes.map(() => nodes.map(() => 0));
  for (const [key, w] of edges) { const [a, b] = key.split(":").map(Number); A[a][b] = A[b][a] = w; }
  const parts = components(A), mine = parts.find((p) => p.includes(at.get(`v:${inv.vendorId}`) ?? -1));
  if (!mine) return null;
  const vendors = mine.filter((i) => nodes[i].vendor).length;
  const out = vendors >= 2 ? fiedler(mine.map((i) => mine.map((j) => A[i][j]))) : null;
  return { parts: parts.length, vendors, out, cluster: out ? out.cluster.map((k) => nodes[mine[k]]).filter((x) => x.vendor).map((x) => x.label) : [] };
}

/** σ averages two exact-cent signals: this bill's sparse RPCA excess, and its gap to the usual total, each as a share of the claim. */
export function disputeGame(inv: Invoice, all: Invoice[], open: AuditFinding[]) {
  const claimCents = toCents(invoiceExposure(open, inv.total).toFixed(2));
  if (claimCents <= 0) return null;
  const sparse = Math.min(1, (sparseSupport(inv, all)?.cents ?? 0) / claimCents);
  const past = vendorSeries(inv, all).slice(0, -1).map((i) => toCents(i.total));
  const gap = past.length ? Math.min(1, Math.max(0, toCents(inv.total) - median(past)) / claimCents) : 0;
  const sigma = (sparse + gap) / 2;
  return { claim: centsToString(claimCents), sigma, ...solveStackelberg({ claimCents, sigma }) };
}
