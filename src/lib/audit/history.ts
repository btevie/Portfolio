import { quantOf } from "./quant-config";
import type { Invoice } from "../types";
import { daysBetween, normalizeInvoiceNumber, normalizeVendor, parseISO, subtractMonths } from "./normalize";
import { D, Decimal, pct, round2, str2, sum } from "./money";
import { modifiedZ, robustBaseline } from "../quant/robust";
import type { AuditContext, HistoricalComparison } from "./types";

export const DUPLICATE_COPY_WINDOW_DAYS = 5;

/** Two records are confidently the same invoice copy only when number, total and dates align. */
export function isDuplicateCopy(a: Invoice, b: Invoice): boolean {
  const number = normalizeInvoiceNumber(a.number);
  if (!number || normalizeInvoiceNumber(b.number) !== number || normalizeVendor(a.vendorName) !== normalizeVendor(b.vendorName)
    || a.currency !== b.currency || !D(a.total).eq(D(b.total))) return false;
  const aDate = parseISO(a.date), bDate = parseISO(b.date);
  return aDate !== null && bDate !== null && Math.abs(daysBetween(aDate, bDate)) <= DUPLICATE_COPY_WINDOW_DAYS;
}

/**
 * Net pricing: what the vendor charged before fees and tax, rebuilt from quantity × unit price so an
 * arithmetic slip is reported once (by the arithmetic rule) instead of again as a "price increase".
 */
export const netOf = (i: Invoice): Decimal => {
  let hit = netCache.get(i);
  if (!hit) netCache.set(i, (hit = sum(i.lineItems.filter((l) => l.kind === "item").map((l) => round2(D(l.quantity).times(D(l.unitPrice))))).minus(D(i.discounts))));
  return hit;
};
/** Every later bill asks for every earlier bill's net, so it is worked out once per bill. Bills are replaced, never edited. */
const netCache = new WeakMap<Invoice, Decimal>();

export function isEarlier(other: Invoice, inv: Invoice): boolean {
  const a = parseISO(other.date), b = parseISO(inv.date);
  if (a !== null && b !== null && a !== b) return a < b;
  return other.createdAt < inv.createdAt || (other.createdAt === inv.createdAt && other.id < inv.id);
}

/** Prior invoices from the same vendor *in the same currency* (amounts are never compared across currencies), oldest → newest, with re-sent duplicates counted once. */
const priorCache = new WeakMap<Invoice[], Map<string, { inv: Invoice; baseline: AuditContext["baseline"]; out: Invoice[] }>>();

/**
 * Every detector asks for this, so one audit pass would otherwise rescan and re-normalise the whole history a dozen times
 * per invoice. The answer only depends on `inv` and the invoice list, so it is kept per list (a new list means new data)
 * and each caller gets its own copy.
 */
const vendorIndexCache = new WeakMap<Invoice[], Map<string, Invoice[]>>();
/** Invoices grouped by normalised vendor, built once per list (O(N)) instead of re-filtering the whole list for every invoice (O(N²)). */
function vendorIndex(list: Invoice[]): Map<string, Invoice[]> {
  let idx = vendorIndexCache.get(list);
  if (!idx) {
    idx = new Map();
    for (const o of list) { const k = normalizeVendor(o.vendorName); const g = idx.get(k); if (g) g.push(o); else idx.set(k, [o]); }
    vendorIndexCache.set(list, idx);
  }
  return idx;
}

const byDate = (a: Invoice, b: Invoice) => (parseISO(a.date) ?? 0) - (parseISO(b.date) ?? 0) || a.createdAt - b.createdAt || a.id.localeCompare(b.id);
const sortedVendorCache = new WeakMap<Invoice[], Map<string, Invoice[]>>();
/** Earlier same-vendor, same-currency invoices (oldest -> newest). Uses the per-list vendor index and a once-per-vendor sort, not a rescan of the whole list per invoice. */
export function earlierSameVendor(inv: Invoice, ctx: AuditContext): Invoice[] {
  let m = sortedVendorCache.get(ctx.invoices);
  if (!m) { m = new Map(); sortedVendorCache.set(ctx.invoices, m); }
  const key = normalizeVendor(inv.vendorName);
  let group = m.get(key);
  if (!group) { group = [...(vendorIndex(ctx.invoices).get(key) ?? [])].sort(byDate); m.set(key, group); }
  return group.filter((o) => o.id !== inv.id && o.currency === inv.currency && isEarlier(o, inv));
}

export function priorInvoices(inv: Invoice, ctx: AuditContext): Invoice[] {
  let perList = priorCache.get(ctx.invoices);
  if (!perList) { perList = new Map(); priorCache.set(ctx.invoices, perList); }
  const hit = perList.get(inv.id);
  const window = (list: Invoice[]) => { const n = quantOf(ctx.config ?? {}).lookback; return n > 0 && list.length > n ? list.slice(-n) : [...list]; }; // rolling baseline: the last N earlier bills, or all
  if (hit && hit.inv === inv && hit.baseline === ctx.baseline) return window(hit.out);
  const out = computePrior(inv, ctx);
  perList.set(inv.id, { inv, baseline: ctx.baseline, out });
  return window(out);
}

function computePrior(inv: Invoice, ctx: AuditContext): Invoice[] {
  const vendor = normalizeVendor(inv.vendorName);
  const seen = new Map<string, Invoice[]>();
  const out: Invoice[] = [];
  // Baseline hygiene: an invoice the user confirmed as an overcharge (or dismissed as a one-off spike) must not become the new
  // normal, and a bill later reversed by a credit note counts only for what was really kept.
  const policy = ctx.baseline;
  const candidates = (vendorIndex(ctx.invoices).get(vendor) ?? [])
    .filter((o) => o.id !== inv.id && !policy?.exclude.has(o.id) && o.currency === inv.currency && isEarlier(o, inv))
    .map((o) => policy?.adjusted.get(o.id) ?? o)
    .sort((a, b) => (parseISO(a.date) ?? 0) - (parseISO(b.date) ?? 0) || a.createdAt - b.createdAt || a.id.localeCompare(b.id));
  for (const o of candidates) {
    const number = normalizeInvoiceNumber(o.number);
    // A blank or unreadable number cannot prove that two invoices are copies.
    if (number) {
      const copies = seen.get(number) ?? [];
      const duplicateIndex = copies.findIndex((prior) => isDuplicateCopy(prior, o));
      if (duplicateIndex >= 0) {
        const old = copies[duplicateIndex];
        const outputIndex = out.indexOf(old);
        // The re-sent copy is the newest candidate so far: drop the old entry and append, which keeps oldest -> newest order.
        if (outputIndex >= 0) { out.splice(outputIndex, 1); out.push(o); }
        copies[duplicateIndex] = o;
        continue;
      }
      copies.push(o);
      seen.set(number, copies);
    }
    out.push(o);
  }
  return out;
}

const avg = (vals: Decimal[]): Decimal | null => (vals.length ? sum(vals).div(vals.length) : null);

/** Drops values far from the median (modified z above 3.5), so one spike or misread bill cannot move a usage baseline. Needs 4 values. */
export function withoutOutliers(values: Decimal[]): Decimal[] {
  if (values.length < 4) return values;
  let base = robustBaseline(values.map(Number))!;
  // Zero MAD means most bills are identical: the mean-deviation fallback would let a spike inflate its own scale, so use the floor scale instead.
  if (base.method === "meanad") base = { ...base, scale: Math.max(Math.abs(base.median) * 0.01, 0.01), method: "floor" };
  // Usage bills swing by nature: never call anything within 50% of the median an outlier.
  return values.filter((v) => Math.abs(modifiedZ(Number(v), base)) <= 3.5 || Math.abs(Number(v) - base.median) <= Math.abs(base.median) * 0.5);
}

export function compareToHistory(inv: Invoice, ctx: AuditContext): HistoricalComparison {
  const prior = priorInvoices(inv, ctx);
  const current = netOf(inv);
  const t = parseISO(inv.date);
  const within = (months: number) =>
    t === null ? [] : prior.filter((p) => { const pt = parseISO(p.date); return pt !== null && pt >= subtractMonths(t, months); });
  const previous = prior.length ? netOf(prior[prior.length - 1]) : null;
  const average = avg(prior.map(netOf));
  const avg3m = avg(within(3).map(netOf));
  const avg6m = avg(within(6).map(netOf));
  const variable = ctx.vendor?.billing === "variable";
  const window6 = within(6).length ? within(6) : prior;
  const kept = variable ? withoutOutliers(window6.map(netOf)) : [];
  const ignored = variable ? window6.length - kept.length : 0;
  const baseline = variable ? avg(kept) : previous;
  const baselineLabel = variable ? `rolling 6-month average${ignored ? ` (${ignored} outlier${ignored === 1 ? "" : "s"} ignored)` : ""}` : "previous invoice";
  const reliable = prior.length >= ctx.config.minHistory;
  const absDiff = baseline ? current.minus(baseline) : null;
  return {
    sampleSize: prior.length,
    reliable,
    current: str2(current),
    previous: previous ? str2(previous) : null,
    average: average ? str2(average) : null,
    avg3m: avg3m ? str2(avg3m) : null,
    avg6m: avg6m ? str2(avg6m) : null,
    baselineLabel,
    baseline: baseline ? str2(baseline) : null,
    absDiff: absDiff ? str2(absDiff) : null,
    pctDiff: baseline && absDiff ? pct(absDiff, baseline).toDecimalPlaces(1).toFixed(1) : null,
  };
}
