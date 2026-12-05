/** How disputes have turned out, from what the person recorded. One currency at a time. */
import { RULE_META } from "./audit/engine";
import { D, Decimal } from "./audit/money";
import { daysBetween, parseISO } from "./audit/normalize";
import { caseAging, caseFigures, eventDay as contactDay } from "./recovery";
import type { Currency, ISODate, RecoveryRecord } from "./types";

export interface Outcome {
  key: string; label: string; cases: number; paidCases: number;
  claimed: string; promised: string; credited: string; refunded: string;
  /** Share of all money claimed that has come back, 0–1. */
  yield: number | null;
  /** Of money promised, the share that has arrived, 0–1. Anything beyond a promise is not counted. */
  realization: number | null;
}
export interface DisputeStats {
  currency: Currency; total: Outcome; byVendor: Outcome[]; byType: Outcome[];
  /** Median days from first contact to the vendor's first answer. */
  responseDays: number | null; responses: number; awaiting: number;
  /** Median days from the case starting to the latest money recorded, for cases that paid out. */
  cycleDays: number | null;
}

const median = (v: number[]) => { if (!v.length) return null; const s = [...v].sort((a, b) => a - b), m = s.length >> 1; return Math.round(s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2); };
const span = (a: ISODate, b: ISODate) => { const x = parseISO(a), y = parseISO(b); return x === null || y === null || y < x ? null : daysBetween(x, y); };

export function findingType(r: Pick<RecoveryRecord, "findingId">): { key: string; label: string } {
  const rule = RULE_META.find((m) => m.id === r.findingId?.split(":")[1]);
  return rule ? { key: rule.id, label: rule.name } : { key: "manual", label: "Added by hand" };
}

function outcome(key: string, label: string, list: RecoveryRecord[]): Outcome {
  let claimed = D(0), promised = D(0), met = D(0), credited = D(0), refunded = D(0), paidCases = 0;
  for (const r of list) {
    const f = caseFigures(r);
    claimed = claimed.plus(f.claimed); credited = credited.plus(f.applied); refunded = refunded.plus(f.received);
    if (f.resolved.gt(0)) paidCases++;
    if (f.promised && r.status !== "dismissed") { promised = promised.plus(f.promised); met = met.plus(Decimal.min(f.resolved, f.promised)); }
  }
  const ratio = (a: Decimal, b: Decimal) => (b.gt(0) ? Number(a.div(b).toFixed(4)) : null);
  return { key, label, cases: list.length, paidCases, claimed: claimed.toFixed(2), promised: promised.toFixed(2), credited: credited.toFixed(2), refunded: refunded.toFixed(2),
    yield: ratio(credited.plus(refunded), claimed), realization: ratio(met, promised) };
}

const ANSWERS = ["vendor_response", "counter_offer", "credit_issued"];

/** Days from first contact to first answer; null when either is not on record. */
export function responseLag(r: RecoveryRecord, asOf: ISODate): number | null {
  const days = (kinds: string[]) => (r.events ?? []).filter((e) => kinds.includes(e.kind)).map(contactDay).filter((d) => parseISO(d) !== null && d <= asOf).sort();
  const asked = days(["disputed"])[0];
  const answered = asked ? days(ANSWERS).find((d) => d >= asked) : undefined;
  return asked && answered ? span(asked, answered) : null;
}

export function cycleDays(r: RecoveryRecord, asOf: ISODate): number | null {
  const money = (r.events ?? []).filter((e) => e.kind === "applied" || e.kind === "received").map(contactDay).filter((d) => parseISO(d) !== null && d <= asOf).sort().pop();
  const end = money ?? (r.status === "recovered" ? r.updatedAt.slice(0, 10) : undefined);
  return end ? span(caseAging(r, asOf).since, end) : null;
}

export function disputeStats(records: RecoveryRecord[], asOf: ISODate, preferred?: Currency): DisputeStats[] {
  return [...new Set(records.map((r) => r.currency))].map((currency) => {
    const list = records.filter((r) => r.currency === currency);
    const grouped = (of: (r: RecoveryRecord) => { key: string; label: string }) => {
      const m = new Map<string, { label: string; items: RecoveryRecord[] }>();
      for (const r of list) { const { key, label } = of(r); const g = m.get(key) ?? { label, items: [] }; g.items.push(r); m.set(key, g); }
      return [...m].map(([key, g]) => outcome(key, g.label, g.items)).sort((a, b) => Number(b.claimed) - Number(a.claimed));
    };
    const lags = list.map((r) => responseLag(r, asOf)).filter((n): n is number => n !== null);
    const cycles = list.filter((r) => caseFigures(r).resolved.gt(0)).map((r) => cycleDays(r, asOf)).filter((n): n is number => n !== null);
    return { currency, total: outcome("all", "All cases", list), byVendor: grouped((r) => ({ key: r.vendorId, label: r.vendorName })), byType: grouped(findingType),
      responseDays: median(lags), responses: lags.length, awaiting: list.filter((r) => r.status === "disputed").length, cycleDays: median(cycles) };
  }).sort((a, b) => Number(b.currency === preferred) - Number(a.currency === preferred) || b.total.cases - a.total.cases);
}
