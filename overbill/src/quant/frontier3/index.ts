/** Turns saved bills into the inputs of the level-3 modules. Read-only: nothing here creates or changes a finding. */
import { neumaierSum } from "@/quant/level19/stable";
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
import { solveStackelberg, type Game } from "./stackelbergDispute";
import { fitPair, fitVine } from "./tailCopula";

const MAX_ROWS = 60, MAX_COLS = 30, MAX_NODES = 120, MAX_EVENTS = 500, WINDOW = 3, DAY = 86_400_000;
export const usable = (all: Invoice[], currency: string) => all.filter((i) => !i.isCredit && !i.voided && !isSimulated(i) && i.currency === currency);
const oldest = (a: Invoice, b: Invoice) => a.date.localeCompare(b.date) || a.createdAt - b.createdAt;
const sum = (v: number[]) => neumaierSum(v);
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
  if (bills.length < 4 || !columns.length) return null;
  // One kind of line cannot be split across columns, so its history is cut into overlapping runs of 3 bills instead (a trajectory matrix).
  const single = columns.length === 1;
  const X = single ? M.slice(WINDOW - 1).map((_, i) => M.slice(i, i + WINDOW).map((r) => r[0])) : M;
  const out = rpca(X, { tol: 1e-7 }), row = X.length - 1;
  const found = single ? [{ label: columns[0], v: out.S[row][WINDOW - 1], billed: M[M.length - 1][0] }] : out.S[row].map((v, j) => ({ label: columns[j], v, billed: M[row][j] }));
  const entries = found.map((e) => ({ label: e.label, cents: Math.round(e.v), billed: e.billed })).filter((e) => e.cents >= 100).sort((a, b) => b.cents - a.cents);
  return { entries, cents: sum(entries.map((e) => e.cents)), rank: out.rank, rows: bills.length, columns: columns.length, single, converged: out.converged };
}

/** Events are fee lines and disputes with this vendor. Marks are amounts in cents. */
export function feeCascade(inv: Invoice, state: AppState) {
  const series = vendorSeries(inv, state.invoices);
  const raw = [
    ...series.flatMap((i) => i.lineItems.filter((l) => l.kind === "fee" && toCents(l.total) > 0).map((l) => ({ date: i.date, mark: toCents(l.total) }))),
    ...state.recovery.filter((r) => r.vendorId === inv.vendorId && r.currency === inv.currency && r.status !== "dismissed")
      .map((r) => ({ date: r.createdAt, mark: toCents(r.amount) })),
  ].filter((e) => e.date >= series[0].date && e.date <= inv.date).sort((a, b) => a.date.localeCompare(b.date));
  // When the history is cut to the latest events, observation starts at the first kept event, so the cut-off part is not read as a quiet period.
  const kept = raw.slice(-MAX_EVENTS), start = Date.parse(raw.length > MAX_EVENTS ? kept[0].date : series[0].date), end = (Date.parse(inv.date) - start) / DAY + 1;
  const events: Event[] = kept.map((e) => ({ t: (Date.parse(e.date) - start) / DAY, mark: e.mark }));
  return { count: events.length, fit: fitHawkes(events, end) };
}

export function jointTail(inv: Invoice, all: Invoice[]) {
  const s = vendorSeries(inv, all).slice(-120);
  const vars: [string, number[]][] = [["base charges", s.map((i) => kindCents(i, "item"))], ["fees", s.map((i) => kindCents(i, "fee"))], ["tax", s.map((i) => toCents(i.taxAmount))]];
  const pairs = vars.flatMap(([a, x], i) => vars.slice(i + 1).flatMap(([b, y]) => { const fit = fitPair(x, y); return fit ? [{ a, b, ...fit }] : []; }));
  if (!pairs.length) return null;
  const vine = fitVine([vars[0][1], vars[1][1], vars[2][1]]);
  return { n: s.length, top: pairs.reduce((p, q) => (q.gumbelLambdaU > p.gumbelLambdaU ? q : p)), vine: vine && { ...vine, rootName: vars[vine.root][0] } };
}

/** The unit-price history of the line seen on the most bills of this vendor (this bill's lines only), oldest first. */
export function pricedLine(inv: Invoice, all: Invoice[]) {
  const s = vendorSeries(inv, all).slice(-60);
  const keys = inv.lineItems.filter((l) => l.kind === "item" && Number(l.unitPrice) > 0).map((l) => normalizeDescription(l.description));
  const priced = (key: string) => s.flatMap((i) => { const l = i.lineItems.find((x) => x.kind === "item" && Number(x.unitPrice) > 0 && normalizeDescription(x.description) === key); return l ? [Number(l.unitPrice)] : []; });
  return keys.map((key) => ({ key, prices: priced(key) })).sort((a, b) => b.prices.length - a.prices.length)[0];
}

/** The rate is the unit price of the line seen on the most bills, relative to its early median. */
export function hiddenRate(inv: Invoice, all: Invoice[]) {
  const best = pricedLine(inv, all);
  if (!best || best.prices.length < 4) return null;
  const usual = median(best.prices.slice(0, 3)), run = sirFilter(best.prices.map((p) => p / usual));
  return run && { line: best.key, usual, n: best.prices.length, last: run.steps[run.steps.length - 1] };
}

/** Vendors linked to the line wordings they use, within one currency. Reports on the connected part holding this vendor. */
export function vendorGraph(inv: Invoice, all: Invoice[]) {
  const nodes: { id: string; label: string; vendor: boolean }[] = [], at = new Map<string, number>(), edges = new Map<string, number>();
  const node = (id: string, label: string, vendor: boolean) => { let i = at.get(id); if (i === undefined) { i = nodes.length; at.set(id, i); nodes.push({ id, label, vendor }); } return i; };
  // This bill goes first so its vendor is never pushed out by the size cap.
  for (const b of [inv, ...usable(all, inv.currency).filter((i) => i.id !== inv.id).sort(oldest).reverse()]) for (const l of b.lineItems) {
    const vId = `v:${b.vendorId}`, cId = `l:${normalizeDescription(l.description)}`;
    // The cap only stops new nodes: a line between two nodes already kept still adds its edge.
    if (nodes.length + Number(!at.has(vId)) + Number(!at.has(cId)) > MAX_NODES) continue;
    const v = node(vId, b.vendorName, true), c = node(cId, l.description, false);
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
export function disputeGame(inv: Invoice, all: Invoice[], open: AuditFinding[], sparseCents: number, assumed: Pick<Game, "vendorCostCents" | "userCostCents" | "winIfFullEvidence"> = {}) {
  const claimCents = toCents(invoiceExposure(open, inv.total).toFixed(2));
  if (claimCents <= 0) return null;
  const sparse = Math.min(1, sparseCents / claimCents);
  const past = vendorSeries(inv, all).slice(0, -1).map((i) => toCents(i.total));
  const gap = past.length ? Math.min(1, Math.max(0, toCents(inv.total) - median(past)) / claimCents) : 0;
  const sigma = (sparse + gap) / 2;
  return { claim: centsToString(claimCents), sigma, ...solveStackelberg({ claimCents, sigma, ...assumed }) };
}
