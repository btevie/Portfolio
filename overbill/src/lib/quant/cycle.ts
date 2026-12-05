import { D, Decimal, sum } from "../audit/money";
import { daysBetween, parseISO } from "../audit/normalize";
import { caseAging, caseFigures, eventDay } from "../recovery";
import type { Currency, ISODate, RecoveryRecord } from "../types";

export interface CycleRow {
  key: string;
  cases: number;
  /** Median days from the first recorded contact to the first reply. */
  responseDays: number | null;
  /** Median days from the start of a case to the day it was fully recovered. */
  settleDays: number | null;
  /** Money arrived against money promised, over cases with a promise. */
  realization: number | null;
  /** Money back against money claimed, over closed cases (dismissed ones count as nothing back). */
  netYield: number | null;
  claimed: string;
  back: string;
}

const median = (v: number[]) => { if (!v.length) return null; const s = [...v].sort((a, b) => a - b), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const gap = (a: ISODate, b: ISODate) => Math.max(0, daysBetween(parseISO(a) ?? 0, parseISO(b) ?? 0));
const ratio = (a: Decimal, b: Decimal) => (b.gt(0) ? a.div(b).toNumber() : null);

function row(key: string, cases: RecoveryRecord[], asOf: ISODate): CycleRow {
  const response: number[] = [], settle: number[] = [];
  for (const r of cases) {
    const events = r.events ?? [];
    const sent = events.filter((e) => e.kind === "disputed").map(eventDay).sort()[0];
    const reply = sent && events.filter((e) => ["vendor_response", "counter_offer", "credit_issued"].includes(e.kind)).map(eventDay).filter((d) => d >= sent).sort()[0];
    if (sent && reply) response.push(gap(sent, reply));
    if (r.status === "recovered") settle.push(caseAging(r, asOf).daysOpen);
  }
  const figs = cases.map((r) => ({ r, f: caseFigures(r) }));
  const promised = figs.filter(({ f }) => f.promised);
  const closed = figs.filter(({ r }) => r.status === "recovered" || r.status === "dismissed");
  return {
    key, cases: cases.length, responseDays: median(response), settleDays: median(settle),
    realization: ratio(sum(promised.map(({ f }) => Decimal.min(f.resolved, f.promised!))), sum(promised.map(({ f }) => f.promised!))),
    netYield: ratio(sum(closed.map(({ f }) => f.resolved)), sum(closed.map(({ f }) => f.claimed))),
    claimed: sum(figs.map(({ f }) => f.claimed)).toFixed(2), back: sum(figs.map(({ f }) => f.resolved)).toFixed(2),
  };
}

export const findingType = (r: RecoveryRecord) => /:([a-z_]+):/.exec(r.findingId ?? "")?.[1] ?? "added by hand";

export function cycleAnalytics(records: RecoveryRecord[], currency: Currency, asOf: ISODate) {
  const mine = records.filter((r) => r.currency === currency && D(r.amount).gt(0));
  const group = (by: (r: RecoveryRecord) => string) => [...new Set(mine.map(by))].map((k) => row(k, mine.filter((r) => by(r) === k), asOf)).sort((a, b) => b.cases - a.cases || a.key.localeCompare(b.key));
  return { overall: row("All cases", mine, asOf), byVendor: group((r) => r.vendorName), byType: group(findingType) };
}
