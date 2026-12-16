/**
 * Retention / holdback: money withheld under the contract and released later. Tracked beside the bill, never as a billing variance.
 * Integer minor units. Nothing here edits the bill: the printed figures stay exactly as read.
 */
import { parseISO } from "../audit/normalize";
import type { Invoice, ISODate, Retention } from "../types";
import { exact, fromMinor, toMinor } from "./minor";

const ZERO = BigInt(0);
const min = (a: bigint, b: bigint) => (a < b ? a : b);
const max = (a: bigint, b: bigint) => (a > b ? a : b);

export function validateRetention(i: Pick<Invoice, "currency" | "total">, r: Retention): string | null {
  const ok = (v: string) => /^\d{1,12}(\.\d{1,6})?$/.test(v.trim());
  if (!ok(r.amount) || toMinor(r.amount, i.currency) <= ZERO) return "Enter the amount held back, above zero.";
  if (r.rate !== undefined && (!/^\d{1,3}(\.\d{1,4})?$/.test(r.rate.trim()) || Number(r.rate) <= 0 || Number(r.rate) > 100)) return "Enter the retention rate as a percentage between 0 and 100, or leave it empty.";
  if (typeof r.inTotal !== "boolean") return "Say whether the printed total is already net of the retention.";
  if (r.releaseOn !== undefined && parseISO(r.releaseOn) === null) return "Enter the release date as a real date.";
  if (r.releasedAmount !== undefined) {
    if (!ok(r.releasedAmount)) return "Enter the released amount, zero or more.";
    if (toMinor(r.releasedAmount, i.currency) > toMinor(r.amount, i.currency)) return "More was released than was held back.";
  }
  if (r.releasedOn !== undefined && parseISO(r.releasedOn) === null) return "Enter the day it was released as a real date.";
  return null;
}

export interface RetentionView {
  held: string;
  released: string;
  /** Still withheld: held − released. */
  outstanding: string;
  /** Contract rate × the pre-tax value of the work, when a rate is given; null otherwise. */
  expectedAtRate: string | null;
  /** held − expectedAtRate: a gap in the retention itself, kept apart from any billing difference. Null without a rate. */
  rateGap: string | null;
  releaseDue: boolean;
}

/** What is held, released and still outstanding. `asOf` only decides whether a release is overdue. */
export function retentionView(inv: Pick<Invoice, "currency" | "subtotal" | "discounts" | "retention">, asOf?: ISODate): RetentionView | null {
  const r = inv.retention;
  if (!r) return null;
  const cur = inv.currency, held = toMinor(r.amount, cur), released = min(held, r.releasedAmount ? toMinor(r.releasedAmount, cur) : ZERO), out = held - released;
  let expected: bigint | null = null;
  if (r.rate) {
    const [n, places] = exact(r.rate), base = max(ZERO, toMinor(inv.subtotal, cur) - toMinor(inv.discounts, cur));
    const den = BigInt(100) * BigInt(10) ** BigInt(places);
    expected = (base * n * BigInt(2) + den) / (den * BigInt(2)); // half up, one rounding
  }
  const due = !!(out > ZERO && r.releaseOn && asOf && parseISO(asOf) !== null && r.releaseOn <= asOf);
  return {
    held: fromMinor(held, cur), released: fromMinor(released, cur), outstanding: fromMinor(out, cur),
    expectedAtRate: expected === null ? null : fromMinor(expected, cur), rateGap: expected === null ? null : fromMinor(held - expected, cur), releaseDue: due,
  };
}

/** The part of the stated total that is the holdback, for the proof of the total: only when the printed total is already net of it. */
export const retentionInTotal = (inv: Pick<Invoice, "currency" | "retention">): bigint => (inv.retention?.inTotal ? toMinor(inv.retention.amount, inv.currency) : ZERO);
