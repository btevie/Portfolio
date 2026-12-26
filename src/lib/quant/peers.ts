import { normalizeDescription } from "../audit/normalize";
import type { Currency, Invoice, Vendor } from "../types";
import { packSize } from "./unit-drift";

export interface PeerRow { metric: string; yours: number; peerMedian: number; peers: number; high: boolean; format: "money" | "pct" }
export interface PeerReport { rows: PeerRow[]; peerVendors: number; enough: boolean }

/** At least this many other vendors must have a comparable figure. */
export const MIN_PEERS = 2;
const median = (v: number[]) => { const s = [...v].sort((a, b) => a - b), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

interface Profile { feeShare: number | null; taxRate: number | null; rates: Map<string, { label: string; rate: number }> }

function profile(bills: Invoice[]): Profile {
  const latest = [...bills].sort((a, b) => b.date.localeCompare(a.date) || b.createdAt - a.createdAt);
  const total = bills.reduce((a, i) => a + Number(i.total), 0), fees = bills.reduce((a, i) => a + Number(i.fees), 0), tax = bills.reduce((a, i) => a + Number(i.taxAmount), 0);
  const rates: Profile["rates"] = new Map();
  for (const i of latest) {
    // A line repeated on one bill counts as one: its units and totals are added before the rate is worked out.
    const onBill = new Map<string, { label: string; units: number; total: number }>();
    for (const l of i.lineItems) {
      if (l.kind !== "item") continue;
      const p = packSize(l.description), units = Number(l.quantity) * p.size, total = Number(l.total);
      if (!(units > 0) || !(total > 0)) continue;
      const k = `${normalizeDescription(p.name)}|${p.unit}`, old = onBill.get(k);
      onBill.set(k, { label: old?.label ?? l.description, units: (old?.units ?? 0) + units, total: (old?.total ?? 0) + total });
    }
    for (const [k, v] of onBill) if (!rates.has(k)) rates.set(k, { label: v.label, rate: v.total / v.units });
  }
  return { feeShare: total > 0 ? (fees / total) * 100 : null, taxRate: total - tax > 0 ? (tax / (total - tax)) * 100 : null, rates };
}

/** Compares one vendor with others in the same category and currency, using only the person's own bills. */
export function peerBenchmark(invoices: Invoice[], vendors: Vendor[], vendorId: string, currency: Currency): PeerReport {
  const me = vendors.find((v) => v.id === vendorId);
  const bills = (id: string) => invoices.filter((i) => i.vendorId === id && i.currency === currency && !i.isCredit && !i.voided && i.extraction !== "mock");
  if (!me || me.category === "Other" || !bills(vendorId).length) return { rows: [], peerVendors: 0, enough: false };
  const others = vendors.filter((v) => v.id !== vendorId && v.category === me.category).map((v) => bills(v.id)).filter((b) => b.length).map(profile);
  if (others.length < MIN_PEERS) return { rows: [], peerVendors: others.length, enough: false };
  const mine = profile(bills(vendorId)), rows: PeerRow[] = [];
  const add = (metric: string, yours: number | null, theirs: (number | null | undefined)[], format: PeerRow["format"], high: (y: number, m: number) => boolean) => {
    const v = theirs.filter((x): x is number => typeof x === "number");
    if (yours === null || v.length < MIN_PEERS) return;
    const m = median(v);
    rows.push({ metric, yours, peerMedian: m, peers: v.length, format, high: high(yours, m) });
  };
  add("Fees as a share of the total", mine.feeShare, others.map((o) => o.feeShare), "pct", (y, m) => y > m + 5);
  add("Effective tax rate", mine.taxRate, others.map((o) => o.taxRate), "pct", (y, m) => y > m + 2);
  for (const [k, r] of mine.rates) add(`Unit price: ${r.label}`, r.rate, others.map((o) => o.rates.get(k)?.rate), "money", (y, m) => y > m * 1.25);
  return { rows: rows.sort((a, b) => Number(b.high) - Number(a.high)), peerVendors: others.length, enough: rows.length > 0 };
}
