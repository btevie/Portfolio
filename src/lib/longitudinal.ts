/** Checks that need several bills at once: contract caps and agreed rates over time, ending promos, slow creep, overlaps and repeats. */
import { ratesOn } from "./ledger/rates";
import { inForce } from "./audit/clauses";
import { isDuplicateCopy } from "./audit/history";
import { D, Decimal, formatMoney, str2 } from "./audit/money";
import { daysBetween, normalizeDescription, normalizeInvoiceNumber, normalizeVendor, parseISO } from "./audit/normalize";
import { parseWrittenDate } from "./contract-end";
import { expectedCharge } from "./quant/tariff";
import type { AppState, AuditFinding, Invoice, InvoiceLineItem, ISODate } from "./types";

export type SignalKind = "promo_ending" | "promo_expired" | "cap_drift" | "rate_drift" | "creep" | "overlap_period" | "cross_duplicate" | "recurring";
export interface Signal {
  id: string;
  kind: SignalKind;
  vendorId: string;
  vendorName: string;
  currency: string;
  headline: string;
  detail: string;
  /** Money above what was agreed or first charged, summed over bills, before tax. "0.00" when none is implied. */
  extra: string;
  invoiceIds: string[];
  /** For ending promos. */
  date?: ISODate;
}

const DAY = 86_400_000;
export const PROMO_NOTICE_DAYS = 45;
export const CREEP_MIN_PCT = 3;
export const RECURRING_MONTHS = 3;

const usable = (i: Invoice) => !i.isCredit && i.extraction !== "mock" && parseISO(i.date) !== null;
const byDate = (a: Invoice, b: Invoice) => a.date.localeCompare(b.date) || a.createdAt - b.createdAt;
const words = (s: string) => normalizeDescription(s);
const has = (l: InvoiceLineItem, match: string) => words(l.description).includes(words(match));

/** One entry per real charge: re-sent copies of a bill are counted once, bills left out by hand not at all. */
function history(bills: Invoice[]): Invoice[] {
  const out: Invoice[] = [];
  const byNumber = new Map<string, Invoice[]>(); // only bills sharing a number can be copies
  for (const b of bills.filter((i) => !i.excludeFromHistory).sort(byDate)) {
    const key = normalizeInvoiceNumber(b.number);
    const same = key ? byNumber.get(key) ?? [] : [];
    if (same.some((p) => isDuplicateCopy(p, b))) continue;
    if (key) byNumber.set(key, [...same, b]);
    out.push(b);
  }
  return out;
}

/** Whole month names only: a prefix match would turn "Marketing support", "Support" and "Decoder support" into one line. */
const MONTH_OR_YEAR = /(?<= )(?:january|januari|february|februari|march|maart|april|may|mei|june|juni|july|juli|august|augustus|september|october|oktober|november|december|jan|feb|mar|mrt|apr|jun|jul|aug|sept|sep|oct|okt|nov|dec|20\d\d)(?= )/g;
const stems = new Map<string, string>();
/** Same line across bills, keyed by its description with month names and dates removed. */
function stem(s: string): string {
  let hit = stems.get(s);
  if (hit === undefined) {
    hit = ` ${words(s.replace(/\b\d{1,4}[-/.]\d{1,2}[-/.]\d{1,4}\b/g, " "))} `.replace(MONTH_OR_YEAR, "").replace(/\s+/g, " ").trim();
    if (stems.size >= 20_000) stems.clear();
    stems.set(s, hit);
  }
  return hit;
}
function series(bills: Invoice[]): { key: string; points: { inv: Invoice; line: InvoiceLineItem }[] }[] {
  const map = new Map<string, { inv: Invoice; line: InvoiceLineItem }[]>();
  for (const inv of bills) for (const line of inv.lineItems) {
    const key = stem(line.description);
    if (line.kind !== "item" || !key || !D(line.unitPrice).gt(0)) continue;
    let list = map.get(key);
    if (!list) map.set(key, (list = []));
    if (list[list.length - 1]?.inv !== inv) list.push({ inv, line }); // lines of one bill arrive together: only its first counts
  }
  return [...map].map(([key, points]) => ({ key, points }));
}

export interface Period { from: ISODate; to: ISODate }
const WRITTEN = String.raw`(\d{4}-\d{2}-\d{2}|\d{1,2}[-/.]\d{1,2}[-/.](?:\d{4}|\d{2}))`;
const RANGE = new RegExp(`${WRITTEN}\\s*(?:-|–|—|to|until|tot|t/m|bis)\\s*${WRITTEN}`, "i");
/** A service period written out as two dates. A month name alone is not enough to prove what was covered. */
export function servicePeriod(description: string): Period | null {
  const m = RANGE.exec(description);
  if (!m) return null;
  const from = parseWrittenDate(m[1]), to = parseWrittenDate(m[2]);
  return from && to && from <= to ? { from, to } : null;
}

const GENERIC = new Set(["the", "de", "het", "van", "bv", "nv", "ltd", "inc", "gmbh", "services", "service", "group", "company", "digital", "online", "energy", "energie", "telecom", "cloud", "medical", "dental"]);
const brand = (name: string) => normalizeVendor(name).split(" ").find((w) => w.length >= 3 && !GENERIC.has(w));
export const relatedVendors = (a: string, b: string) => { const x = brand(a); return Boolean(x) && x === brand(b); };

/** Promotions the person recorded: ending soon, or ended with higher charges since. */
function promoSignals(vendors: AppState["vendors"], groups: Map<string, Invoice[]>, today: number): Signal[] {
  const out: Signal[] = [];
  for (const v of vendors) {
    for (const [n, t] of (v.contract?.tariffs ?? []).entries()) {
      const end = t.promoEnds ? parseISO(t.promoEnds) : null;
      if (end === null || t.promoPrice === undefined) continue;
      const m = (x: string | Decimal) => formatMoney(x, t.currency);
      const base = { vendorId: v.id, vendorName: v.name, currency: t.currency, date: t.promoEnds };
      const left = Math.round((end - today) / DAY);
      if (left >= 0) {
        if (left <= PROMO_NOTICE_DAYS) out.push({ ...base, id: `promo:${v.id}:${n}:${t.promoEnds}`, kind: "promo_ending", extra: "0.00", invoiceIds: [],
          headline: `Promotional price for “${t.match}” ends in ${left} day${left === 1 ? "" : "s"}`, detail: `You recorded ${m(t.promoPrice)} until ${t.promoEnds}. Ask for a renewal offer before then.` });
        continue;
      }
      const after = history(groups.get(`${v.id}|${t.currency}`) ?? []).filter((i) => i.date > t.promoEnds!);
      let extra = D(0); const ids: string[] = [];
      for (const i of after) for (const l of i.lineItems.filter((x) => has(x, t.match))) {
        // The promotional charge includes the tariff's free units, so it is the tariff's own figure, not quantity × promo price.
        const d = D(l.unitPrice).times(D(l.quantity)).minus(expectedCharge(t, l.quantity, t.promoEnds!));
        if (d.gt(0)) { extra = extra.plus(d); ids.push(i.id); }
      }
      if (ids.length) out.push({ ...base, id: `promo-over:${v.id}:${n}:${t.promoEnds}`, kind: "promo_expired", extra: str2(extra), invoiceIds: [...new Set(ids)],
        headline: `Paying more since the “${t.match}” promotion ended`, detail: `Bills after ${t.promoEnds} charge above the promotional ${m(t.promoPrice)}: ${m(extra)} more in total. That can be correct; it is the amount a new offer would save.` });
    }
  }
  return out;
}

/** Only the promotions about to end. Cheap enough for the notification bell, which runs on every change. */
export function promosEnding(vendors: AppState["vendors"], asOf: ISODate): Signal[] {
  const today = parseISO(asOf);
  return today === null ? [] : promoSignals(vendors, new Map(), today).filter((s) => s.kind === "promo_ending");
}

/** Findings the person has not dismissed, per bill: what may count as a repeat. */
export const liveFindings = (state: Pick<AppState, "decisions">, audits: Record<string, { findings: AuditFinding[] }>) =>
  Object.fromEntries(Object.entries(audits).map(([id, a]) => [id, a.findings.filter((f) => state.decisions[f.id] !== "dismissed")]));

export function longitudinalSignals(state: Pick<AppState, "invoices" | "vendors" | "contractRates">, asOf: ISODate, findings: Record<string, AuditFinding[]> = {}): Signal[] {
  const today = parseISO(asOf);
  if (today === null) return [];
  const out: Signal[] = [];
  const real = state.invoices.filter(usable);
  const groups = new Map<string, Invoice[]>();
  for (const i of real) { const k = `${i.vendorId}|${i.currency}`; groups.set(k, [...(groups.get(k) ?? []), i]); }

  out.push(...promoSignals(state.vendors, groups, today));

  for (const list of groups.values()) {
    const bills = history(list);
    if (!bills.length) continue;
    const { vendorId, vendorName, currency } = bills[bills.length - 1];
    const vendor = state.vendors.find((v) => v.id === vendorId);
    const base = { vendorId, vendorName, currency };
    const m = (x: string | Decimal) => formatMoney(x, currency);

    for (const r of state.contractRates.filter((r) => r.vendorId === vendorId && r.currency === currency)) {
      let extra = D(0); const ids = new Set<string>();
      for (const i of bills.filter((b) => inForce(r, b.date))) for (const l of i.lineItems.filter((x) => has(x, r.match))) {
        // Only the rate in force on that bill's date, so an old and a new agreement are never both counted.
        if (ratesOn(state.contractRates.filter((c) => c.vendorId === vendorId && c.currency === currency && has(l, c.match)), i.date)[0]?.id !== r.id) continue;
        const d = D(l.unitPrice).minus(D(r.unitPrice)).times(D(l.quantity));
        if (d.gt(0)) { extra = extra.plus(d); ids.add(i.id); }
      }
      if (ids.size >= 2) out.push({ ...base, id: `rate:${r.id}`, kind: "rate_drift", extra: str2(extra), invoiceIds: [...ids],
        headline: `“${r.match}” billed above your agreed rate on ${ids.size} bills`, detail: `Agreed ${m(r.unitPrice)} per ${r.unit}. Added up across those bills: ${m(extra)} before tax. Check the rate applied on each date.` });
    }

    for (const s of series(bills)) {
      if (s.points.length < 2) continue;
      const first = s.points[0], last = s.points[s.points.length - 1];
      const start = D(first.line.unitPrice);
      const name = last.line.description;
      const cap = vendor?.contract?.upliftCapPct;
      if (cap) {
        let extra = D(0); const ids: string[] = [];
        for (const p of s.points.slice(1)) {
          // The cap applies once per renewal: one allowed rise for each full year since the first price on record, and at least one.
          const years = Math.max(1, Math.floor(daysBetween(parseISO(first.inv.date)!, parseISO(p.inv.date)!) / 365));
          const allowed = start.times(D(cap).div(100).plus(1).pow(years));
          const d = D(p.line.unitPrice).minus(allowed).times(D(p.line.quantity));
          if (d.gt("0.005")) { extra = extra.plus(d); ids.push(p.inv.id); }
        }
        if (ids.length) { out.push({ ...base, id: `cap:${vendorId}:${currency}:${s.key}`, kind: "cap_drift", extra: str2(extra), invoiceIds: ids,
          headline: `“${name}” is above your ${cap}% cap on ${ids.length} bill${ids.length === 1 ? "" : "s"}`, detail: `First price on record ${m(start)} (${first.inv.date}), latest ${m(last.line.unitPrice)}. Above the cap, added up: ${m(extra)} before tax. Check when the cap period starts in your contract.` }); continue; }
      }
      if (s.points.length < 3) continue;
      if (vendor?.billing === "variable") continue;
      const prices = s.points.map((p) => D(p.line.unitPrice));
      const rises = prices.slice(1).filter((p, n) => p.gt(prices[n])).length;
      const falls = prices.slice(1).some((p, n) => p.lt(prices[n]));
      const pct = prices[prices.length - 1].minus(start).div(start).times(100);
      if (falls || rises < 2 || pct.lt(CREEP_MIN_PCT)) continue;
      const extra = s.points.reduce((a, p) => a.plus(D(p.line.unitPrice).minus(start).times(D(p.line.quantity))), D(0));
      out.push({ ...base, id: `creep:${vendorId}:${currency}:${s.key}`, kind: "creep", extra: str2(extra), invoiceIds: s.points.filter((p) => D(p.line.unitPrice).gt(start)).map((p) => p.inv.id),
        headline: `“${name}” crept up ${pct.toFixed(1)}% in ${rises} steps`, detail: `${m(start)} on ${first.inv.date}, ${m(last.line.unitPrice)} on ${last.inv.date}. Compared with the first price, you have been charged ${m(extra)} more before tax.` });
    }
  }

  // Overlapping periods and cross-vendor copies are compared across related vendor names (two accounts, or two spellings).
  const periods = real.flatMap((inv) => inv.lineItems.flatMap((line) => { const p = servicePeriod(line.description); return p && D(line.total).gt(0) ? [{ inv, line, p, key: stem(line.description) }] : []; }));
  const seen = new Set<string>();
  const buckets = new Map<string, typeof periods>();
  for (const x of periods) { const k = `${x.inv.currency}|${x.key}`; buckets.set(k, [...(buckets.get(k) ?? []), x]); }
  for (const bucket of buckets.values()) {
    const sorted = [...bucket].sort((a, b) => a.p.from.localeCompare(b.p.from));
    for (let a = 0; a < sorted.length; a++) for (let b = a + 1; b < sorted.length && sorted[b].p.from <= sorted[a].p.to; b++) {
      const x = sorted[a], y = sorted[b];
      if (x.inv.id === y.inv.id || (x.inv.vendorId !== y.inv.vendorId && !relatedVendors(x.inv.vendorName, y.inv.vendorName)) || isDuplicateCopy(x.inv, y.inv)) continue;
      const to = x.p.to < y.p.to ? x.p.to : y.p.to;
      const days = daysBetween(parseISO(y.p.from)!, parseISO(to)!) + 1;
      const key = `overlap:${[x.inv.id, y.inv.id].sort().join(":")}`;
      if (days < 2 || seen.has(key)) continue;
      seen.add(key);
      out.push({ id: key, kind: "overlap_period", vendorId: y.inv.vendorId, vendorName: y.inv.vendorName, currency: y.inv.currency, extra: "0.00", invoiceIds: [x.inv.id, y.inv.id],
        headline: `${days} days billed twice for “${y.line.description}”`, detail: `${x.inv.vendorName} ${x.inv.number} covers ${x.p.from} to ${x.p.to}; ${y.inv.vendorName} ${y.inv.number} covers ${y.p.from} to ${y.p.to}. Two accounts or licences can explain it.` });
    }
  }
  const sameMoney = new Map<string, Invoice[]>();
  for (const i of real.filter((i) => D(i.total).gt(0))) { const k = `${i.currency}|${str2(D(i.total))}`; sameMoney.set(k, [...(sameMoney.get(k) ?? []), i]); }
  for (const bucket of sameMoney.values()) {
    if (new Set(bucket.map((i) => i.vendorId)).size < 2) continue;
    const list = bucket.map((i) => ({ i, t: parseISO(i.date)! })).sort((a, b) => a.t - b.t);
    for (let a = 0; a < list.length; a++) for (let b = a + 1; b < list.length && list[b].t - list[a].t <= 35 * DAY; b++) {
    const x = list[a].i, y = list[b].i;
    if (x.vendorId === y.vendorId) continue;
    const number = normalizeInvoiceNumber(x.number);
    const sameNumber = number.length >= 4 && number === normalizeInvoiceNumber(y.number);
    const sameLines = x.lineItems.map((l) => stem(l.description)).sort().join("|") === y.lineItems.map((l) => stem(l.description)).sort().join("|");
    if (!relatedVendors(x.vendorName, y.vendorName) || !(sameNumber || sameLines)) continue;
    out.push({ id: `cross:${[x.id, y.id].sort().join(":")}`, kind: "cross_duplicate", vendorId: y.vendorId, vendorName: y.vendorName, currency: y.currency, extra: str2(D(y.total)), invoiceIds: [x.id, y.id],
      headline: `Same ${formatMoney(y.total, y.currency)} charge from ${x.vendorName} and ${y.vendorName}`, detail: `${x.number} (${x.date}) and ${y.number} (${y.date}) have the same total and ${sameNumber ? "number" : "lines"}. Check these are not one charge on two accounts.` });
  }
  }

  const repeats = new Map<string, { inv: Invoice; f: AuditFinding }[]>();
  for (const inv of real) for (const f of findings[inv.id] ?? []) {
    if (f.informational) continue;
    const k = `${inv.vendorId}|${inv.currency}|${f.ruleId}`;
    repeats.set(k, [...(repeats.get(k) ?? []), { inv, f }]);
  }
  for (const [k, list] of repeats) {
    const months = new Set(list.map((x) => x.inv.date.slice(0, 7)));
    if (months.size < RECURRING_MONTHS) continue;
    const { inv, f } = [...list].sort((a, b) => byDate(a.inv, b.inv))[list.length - 1];
    out.push({ id: `recurring:${k}`, kind: "recurring", vendorId: inv.vendorId, vendorName: inv.vendorName, currency: inv.currency, extra: "0.00", invoiceIds: [...new Set(list.map((x) => x.inv.id))],
      headline: `The same kind of problem in ${months.size} different months`, detail: `Latest: ${f.title}. Months: ${[...months].sort().join(", ")}. A repeat is worth raising as one complaint.` });
  }

  return out.sort((a, b) => D(b.extra).cmp(D(a.extra)) || a.id.localeCompare(b.id));
}
