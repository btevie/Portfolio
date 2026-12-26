/**
 * Counterparty and payment-rail anomaly signals. Scores how a bill departs from the vendor's own history: a changed account, bank or
 * payee; a different invoice structure or size; a bill arriving off its usual rhythm; and bills split to stay under an approval limit.
 * A score only ever HOLDS: nothing is paid or changed on a score alone. A person reviews the exact signals, and that review is void
 * the moment the signals change.
 */
import { checkPayeeDrift, impliedBaseline } from "../ap/payee-drift";
import { hash53 } from "../audit/fast-path";
import { daysBetween, normalizeDescription, parseISO } from "../audit/normalize";
import { toMinor } from "../engine/minor";
import { inferCadence } from "../pro/cadence";
import type { ForensicState, Invoice, PayeeBaseline, SignalReview, Vendor } from "../types";
import { show } from "./money";

export type SignalKind = "rail_change" | "structure_shift" | "cadence_shift" | "split_sub_threshold";
export interface Signal { kind: SignalKind; weight: number; text: string; evidence: string[] }
export type Level = "none" | "low" | "medium" | "high";
export interface RailScore { invoiceId: string; vendorId: string; score: number; level: Level; signals: Signal[]; sig: string; requiresReview: boolean }

export const REVIEW_AT = 30;
const SPLIT_WINDOW_DAYS = 7;
const live = (i: Invoice) => !i.isCredit && !i.voided && i.extraction !== "mock";
const tokens = (i: Invoice) => new Set(i.lineItems.filter((l) => l.kind === "item").flatMap((l) => normalizeDescription(l.description).split(" ")).filter((w) => w.length >= 4 && !/^\d+$/.test(w)));
const before = (a: Invoice, b: Invoice) => a.date < b.date || (a.date === b.date && a.createdAt < b.createdAt);
const medianBig = (xs: bigint[]): bigint => { const s = [...xs].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)); return s[Math.floor(s.length / 2)]; };

function railChange(inv: Invoice, all: Invoice[], baseline: PayeeBaseline | undefined, vendor: Pick<Vendor, "name">): Signal | null {
  const base = baseline ?? impliedBaseline(all, inv.vendorId, inv.id) ?? undefined;
  const r = checkPayeeDrift(inv, base, vendor.name);
  const high = r.diffs.filter((d) => d.severity === "high");
  if (!high.length) return null;
  return { kind: "rail_change", weight: Math.min(60, 45 + (high.length - 1) * 8), text: `Payment details differ from ${baseline ? "the ones you confirmed" : "earlier paid bills"}: ${[...new Set(high.map((d) => d.field))].join(", ")}`, evidence: high.map((d) => `${d.field}: ${d.expected} → ${d.actual}. ${d.note}`) };
}

function structureShift(inv: Invoice, hist: Invoice[]): Signal | null {
  if (hist.length < 3) return null;
  const recent = hist.slice(-6), ev: string[] = [];
  const mine = tokens(inv), union = new Set(recent.flatMap((h) => [...tokens(h)]));
  let weight = 0;
  if (mine.size >= 2 && union.size >= 2) {
    const shared = [...mine].filter((w) => union.has(w)).length;
    if (shared * 5 < mine.size) { weight += 15; ev.push(`Only ${shared} of ${mine.size} description words appear in the last ${recent.length} bills.`); }
  }
  const totals = recent.map((h) => toMinor(h.total, h.currency)).filter((n) => n > BigInt(0)), mineT = toMinor(inv.total, inv.currency);
  if (totals.length >= 3 && recent.every((h) => h.currency === inv.currency) && mineT > BigInt(0)) {
    const med = medianBig(totals);
    if (mineT >= med * BigInt(3) || mineT * BigInt(3) <= med) { weight += 10; ev.push(`Total ${show(mineT, inv.currency)} against a usual ${show(med, inv.currency)} (at least three times apart).`); }
  }
  return weight ? { kind: "structure_shift", weight, text: "The bill looks different from this vendor's usual ones", evidence: ev } : null;
}

function cadenceShift(inv: Invoice, hist: Invoice[]): Signal | null {
  const fit = inferCadence(hist.map((h) => h.date));
  const prev = hist.at(-1), a = prev && parseISO(prev.date), b = parseISO(inv.date);
  if (!fit || !prev || a === null || a === undefined || b === null) return null;
  const gap = daysBetween(a, b);
  if (gap * 5 >= fit.typicalDays * 2) return null; // not earlier than 40% of the usual gap
  return { kind: "cadence_shift", weight: 15, text: "A bill arrived well before the usual rhythm", evidence: [`${gap} days after bill ${prev.number}; this vendor bills ${fit.label} (about ${fit.typicalDays} days apart).`] };
}

function splitCluster(inv: Invoice, mine: Invoice[], limit: string | undefined): Signal | null {
  if (!limit) return null;
  const thr = toMinor(limit, inv.currency), me = parseISO(inv.date);
  if (thr <= BigInt(0) || me === null) return null;
  const near = mine.filter((o) => o.currency === inv.currency && parseISO(o.date) !== null && Math.abs(daysBetween(me, parseISO(o.date)!)) <= SPLIT_WINDOW_DAYS);
  const under = near.filter((o) => { const t = toMinor(o.total, o.currency); return t < thr && t * BigInt(5) >= thr * BigInt(2); }); // each below the limit, none trivially small
  if (!under.some((o) => o.id === inv.id) || under.length < 2) return null;
  const sum = under.reduce((a, o) => a + toMinor(o.total, o.currency), BigInt(0));
  if (sum < thr) return null;
  return { kind: "split_sub_threshold", weight: 30, text: "Bills close together each stay under your approval limit but together pass it", evidence: [`${under.map((o) => `${o.number} (${o.total})`).join(" + ")} = ${show(sum, inv.currency)} within ${SPLIT_WINDOW_DAYS} days; limit ${show(thr, inv.currency)}.`] };
}

/** Scores one bill against the same vendor's other bills. `all` is every bill (the vendor's are picked out). */
export function scoreRail(inv: Invoice, all: Invoice[], opts: { baseline?: PayeeBaseline; vendor?: Pick<Vendor, "name">; limit?: string } = {}): RailScore {
  const mine = all.filter((o) => o.vendorId === inv.vendorId && live(o)).sort((a, b) => a.date.localeCompare(b.date) || a.createdAt - b.createdAt);
  const hist = mine.filter((o) => o.id !== inv.id && before(o, inv));
  const signals = [railChange(inv, all, opts.baseline, opts.vendor ?? { name: inv.vendorName }), structureShift(inv, hist), cadenceShift(inv, hist), splitCluster(inv, mine, opts.limit)].filter((s): s is Signal => !!s);
  const score = Math.min(100, signals.reduce((a, s) => a + s.weight, 0));
  const level: Level = score >= 60 ? "high" : score >= REVIEW_AT ? "medium" : score > 0 ? "low" : "none";
  return { invoiceId: inv.id, vendorId: inv.vendorId, score, level, signals, sig: hash53(signals.map((s) => `${s.kind}|${s.text}|${s.evidence.join("~")}`).join("\n")), requiresReview: signals.some((s) => s.kind === "rail_change") || score >= REVIEW_AT };
}

/** Scores every unpaid or recent bill that has at least one signal. */
export function scanRails(invoices: Invoice[], vendors: Vendor[], opts: { baselines?: Record<string, PayeeBaseline>; forensic?: ForensicState; only?: (i: Invoice) => boolean } = {}): Record<string, RailScore> {
  const names = new Map(vendors.map((v) => [v.id, v]));
  const out: Record<string, RailScore> = {};
  for (const inv of invoices) {
    if (!live(inv) || (opts.only && !opts.only(inv))) continue;
    const r = scoreRail(inv, invoices, { baseline: opts.baselines?.[inv.vendorId], vendor: names.get(inv.vendorId), limit: opts.forensic?.thresholds?.[inv.currency] });
    if (r.signals.length) out[inv.id] = r;
  }
  return out;
}

export type ReviewState = "none" | "needs_review" | "cleared" | "escalated";
/** The person's review counts only for the exact signals it was made on. */
export function reviewState(r: RailScore | undefined, review: SignalReview | undefined): ReviewState {
  if (!r || !r.requiresReview) return "none";
  if (review && review.sig === r.sig) return review.decision;
  return "needs_review";
}
/** Payment is blocked until a person has cleared the signals; an escalated bill stays blocked. */
export const blocksPayment = (r: RailScore | undefined, review: SignalReview | undefined): boolean => { const s = reviewState(r, review); return s === "needs_review" || s === "escalated"; };

/** Changing a vendor's confirmed payment details (master data) needs every rail signal on its bills reviewed first, so one forged bill cannot rewrite the baseline. */
export function masterDataGate(scores: Record<string, RailScore>, reviews: Record<string, SignalReview> | undefined, vendorId: string): { allowed: boolean; reason?: string; blockedInvoiceIds: string[] } {
  const blocked = Object.values(scores).filter((s) => s.vendorId === vendorId && s.signals.some((x) => x.kind === "rail_change") && reviewState(s, reviews?.[s.invoiceId]) !== "cleared").map((s) => s.invoiceId);
  return blocked.length ? { allowed: false, blockedInvoiceIds: blocked, reason: `${blocked.length} bill${blocked.length === 1 ? "" : "s"} from this vendor carry changed payment details that nobody has reviewed. Review them first.` } : { allowed: true, blockedInvoiceIds: [] };
}
