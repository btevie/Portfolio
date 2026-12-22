/** How a vendor's bill is made up, against how it used to be: entropy (how split up it is) and KL divergence (how far the mix moved). */
import { normalizeDescription } from "../audit/normalize";
import type { Invoice } from "../types";

/** Bits. Lines of zero or less carry no share. */
export function entropy(amounts: number[]): number {
  const v = amounts.filter((x) => x > 0), sum = v.reduce((a, b) => a + b, 0);
  return sum > 0 ? v.reduce((h, x) => h - (x / sum) * Math.log2(x / sum), 0) : 0;
}

/** Month names, dates and reference numbers change every bill and would make each line look new. */
const MONTHS = /\b(jan(uary|uari)?|feb(ruary|ruari)?|mar(ch)?|maart|apr(il)?|may|mei|june?|juni|july?|juli|aug(ust|ustus)?|sep(t(ember)?)?|o[ck]t(ober)?|nov(ember)?|dec(ember)?)\b/g;
const keyOf = (d: string) => normalizeDescription(d).replace(MONTHS, " ").replace(/\d+/g, " ").replace(/\s+/g, " ").trim() || normalizeDescription(d);

function shares(inv: Invoice): Map<string, { label: string; amount: number }> {
  const m = new Map<string, { label: string; amount: number }>();
  for (const l of inv.lineItems) {
    const amount = Number(l.total);
    if (!(amount > 0)) continue;
    const k = keyOf(l.description), e = m.get(k) ?? { label: l.description, amount: 0 };
    e.amount += amount;
    m.set(k, e);
  }
  return m;
}

export interface MixShift { label: string; /** Percent of the bill. */ before: number; now: number }
export interface ChargeMix {
  invoiceId: string; bills: number;
  bitsNow: number; bitsUsual: number; linesNow: number; linesUsual: number;
  /** D(now || usual) in bits. */
  drift: number;
  splitUp: boolean; moved: boolean;
  shifts: MixShift[];
}

const median = (v: number[]) => { const s = [...v].sort((a, b) => a - b), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
export const MIN_HISTORY = 3;
/** Thresholds are chosen, not measured. */
export const SPLIT_BITS = 0.5, DRIFT_BITS = 0.15;
const SMOOTH = 0.005;

/** The latest bill of one vendor against up to 12 before it, in the latest bill's currency. Null without enough itemised history. */
export function chargeMix(invoices: Invoice[]): ChargeMix | null {
  const all = invoices.filter((i) => !i.isCredit && !i.voided && i.extraction !== "mock" && shares(i).size > 0).sort((a, b) => a.date.localeCompare(b.date) || a.createdAt - b.createdAt);
  const latest = all[all.length - 1];
  if (!latest) return null;
  const past = all.slice(0, -1).filter((i) => i.currency === latest.currency).slice(-12);
  if (past.length < MIN_HISTORY) return null;
  const now = shares(latest), old = past.map(shares);
  const total = (m: ReturnType<typeof shares>) => [...m.values()].reduce((a, e) => a + e.amount, 0);
  const keys = [...new Set([...now.keys(), ...old.flatMap((m) => [...m.keys()])])];
  const p = keys.map((k) => (now.get(k)?.amount ?? 0) / total(now));
  const q = keys.map((k) => old.reduce((a, m) => a + (m.get(k)?.amount ?? 0) / total(m), 0) / old.length);
  const norm = (v: number[]) => { const s = v.reduce((a, b) => a + b + SMOOTH, 0); return v.map((x) => (x + SMOOTH) / s); };
  const ps = norm(p), qs = norm(q);
  const drift = Math.max(0, ps.reduce((a, x, i) => a + x * Math.log2(x / qs[i]), 0));
  const bits = (m: ReturnType<typeof shares>) => entropy([...m.values()].map((e) => e.amount));
  const bitsNow = bits(now), bitsUsual = median(old.map(bits)), linesUsual = median(old.map((m) => m.size));
  const label = (k: string) => now.get(k)?.label ?? [...old].reverse().find((m) => m.has(k))!.get(k)!.label;
  const shifts = keys.map((k, i) => ({ label: label(k), before: Math.round(q[i] * 100), now: Math.round(p[i] * 100) }))
    .filter((s) => Math.abs(s.now - s.before) >= 3).sort((a, b) => Math.abs(b.now - b.before) - Math.abs(a.now - a.before)).slice(0, 4);
  return { invoiceId: latest.id, bills: past.length, bitsNow, bitsUsual, linesNow: now.size, linesUsual, drift,
    splitUp: bitsNow - bitsUsual >= SPLIT_BITS && now.size > linesUsual, moved: drift >= DRIFT_BITS && shifts.length > 0, shifts };
}
