import type { Currency, Invoice } from "../types";
import { netOf } from "./history";
import { normalizeVendor, parseISO } from "./normalize";

export interface Shift {
  kind: "permanent" | "recent";
  /** The first invoice at the new level. */
  invoiceId: string; number: string; date: string;
  before: number; after: number; pct: number; billsAfter: number;
}
export interface ShiftReport { currency: Currency; bills: number; shift: Shift | null; spikes: { invoiceId: string; number: string; date: string; amount: number }[]; enough: boolean }

export const MIN_SHIFT_BILLS = 6;
const MIN_STEP = 0.05, SPIKE = 0.1;
const median = (v: number[]) => { const s = [...v].sort((a, b) => a - b), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const sse = (v: number[]) => { const m = median(v); return v.reduce((a, x) => a + (x - m) ** 2, 0); };

/**
 * Single step-shift search over one vendor's net charges in one currency. A step is reported only when every bill after it sits
 * beyond every bill before it, so one-off spikes (which come back down) are listed separately. Estimates, not findings.
 */
export function stepShift(invoices: Invoice[], vendorName: string, currency: Currency): ShiftReport {
  const key = normalizeVendor(vendorName);
  const list = invoices
    .filter((i) => !i.isCredit && i.extraction !== "mock" && i.currency === currency && normalizeVendor(i.vendorName) === key && parseISO(i.date) !== null)
    .sort((a, b) => a.date.localeCompare(b.date) || a.createdAt - b.createdAt);
  const values = list.map((i) => netOf(i).toNumber());
  if (list.length < MIN_SHIFT_BILLS) return { currency, bills: list.length, shift: null, spikes: [], enough: false };

  const spikes = list.flatMap((i, n) => {
    if (n === 0 || n === list.length - 1) return [];
    const prev = values[n - 1], next = values[n + 1], base = median([prev, next]);
    if (base <= 0 || Math.abs(values[n] - base) / base < SPIKE || Math.abs(next - prev) / base >= MIN_STEP) return [];
    return [{ invoiceId: i.id, number: i.number, date: i.date, amount: values[n] }];
  });
  const spiky = new Set(spikes.map((s) => s.invoiceId));
  const rows = list.map((i, n) => ({ i, v: values[n] })).filter((r) => !spiky.has(r.i.id));

  let best: { at: number; cost: number } | null = null;
  for (let at = 2; at < rows.length; at++) {
    const a = rows.slice(0, at).map((r) => r.v), b = rows.slice(at).map((r) => r.v);
    const base = median(a);
    if (base <= 0 || Math.abs(median(b) - base) / base < MIN_STEP) continue;
    if (!(Math.min(...b) > Math.max(...a) || Math.max(...b) < Math.min(...a))) continue;
    const cost = sse(a) + sse(b);
    if (!best || cost < best.cost) best = { at, cost };
  }
  if (!best) return { currency, bills: list.length, shift: null, spikes, enough: true };
  const before = median(rows.slice(0, best.at).map((r) => r.v)), tail = rows.slice(best.at), after = median(tail.map((r) => r.v));
  const first = tail[0].i;
  return { currency, bills: list.length, spikes, enough: true, shift: { kind: tail.length >= 3 ? "permanent" : "recent", invoiceId: first.id, number: first.number, date: first.date, before, after, pct: ((after - before) / before) * 100, billsAfter: tail.length } };
}
