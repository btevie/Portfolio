/**
 * Fellegi-Sunter record linkage. Each field adds log2(m/u) when it agrees and log2((1−m)/(1−u)) when it does not, where m is how often
 * it agrees for a true pair and u how often by chance. A missing field adds nothing. The m/u values are stated assumptions, not fitted.
 */
import { toMinor } from "@/lib/engine/minor";
import type { EobLine, ProviderLine } from "@/lib/medical-audit/types";

export interface LinkRecord { id: string; code?: string; date?: string; amountMinor?: number; units?: number; text?: string }
export type Region = "match" | "review" | "non_match";
export interface Link { leftId: string; rightId: string; score: number; region: Region }
type Field = "code" | "date" | "amount" | "units" | "text";

export const LINK_MODEL: Record<Field, { m: number; u: number }> = {
  code: { m: 0.95, u: 0.02 }, date: { m: 0.92, u: 0.04 }, amount: { m: 0.85, u: 0.01 }, units: { m: 0.9, u: 0.5 }, text: { m: 0.8, u: 0.05 },
};
export const LINK_THRESHOLDS = { match: 8, nonMatch: 0 };

const words = (s: string) => new Set(s.toLowerCase().match(/[a-z0-9]{3,}/g) ?? []);
function agrees(field: Field, a: LinkRecord, b: LinkRecord): boolean | null {
  if (field === "code") return a.code && b.code ? a.code.trim().toUpperCase() === b.code.trim().toUpperCase() : null;
  // Payments post a few days after the date on the bill.
  if (field === "date") { const d = a.date && b.date ? Math.abs(Date.parse(a.date) - Date.parse(b.date)) : NaN; return Number.isNaN(d) ? null : d <= 3 * 86_400_000; }
  if (field === "amount") return a.amountMinor === undefined || b.amountMinor === undefined ? null : a.amountMinor === b.amountMinor;
  if (field === "units") return a.units === undefined || b.units === undefined ? null : a.units === b.units;
  const x = words(a.text ?? ""), y = words(b.text ?? "");
  if (!x.size || !y.size) return null;
  const shared = [...x].filter((w) => y.has(w)).length;
  return shared / Math.min(x.size, y.size) >= 0.5;
}

export function linkScore(a: LinkRecord, b: LinkRecord): number {
  let score = 0;
  for (const [field, { m, u }] of Object.entries(LINK_MODEL) as [Field, { m: number; u: number }][]) {
    const same = agrees(field, a, b);
    if (same !== null) score += Math.log2(same ? m / u : (1 - m) / (1 - u));
  }
  return Math.round(score * 1000) / 1000;
}

export const regionOf = (score: number): Region => (score >= LINK_THRESHOLDS.match ? "match" : score <= LINK_THRESHOLDS.nonMatch ? "non_match" : "review");

/** Each record is used at most once, best pairs first. A pair tied with another for either record is sent to review, not decided. */
export function linkRecords(left: readonly LinkRecord[], right: readonly LinkRecord[]): Link[] {
  const pairs = left.flatMap((a) => right.map((b) => ({ leftId: a.id, rightId: b.id, score: linkScore(a, b) })))
    .filter((p) => regionOf(p.score) !== "non_match")
    .sort((a, b) => b.score - a.score || a.leftId.localeCompare(b.leftId) || a.rightId.localeCompare(b.rightId));
  const usedL = new Map<string, number>(), usedR = new Map<string, number>(), out: Link[] = [];
  // An alternative still counts when its other side went to a pair of the same score: that choice was arbitrary too.
  const open = (used: Map<string, number>, id: string, score: number) => !used.has(id) || used.get(id) === score;
  for (const p of pairs) {
    if (usedL.has(p.leftId) || usedR.has(p.rightId)) continue;
    const tied = pairs.some((q) => q !== p && q.score === p.score && ((q.leftId === p.leftId && open(usedR, q.rightId, p.score)) || (q.rightId === p.rightId && open(usedL, q.leftId, p.score))));
    usedL.set(p.leftId, p.score); usedR.set(p.rightId, p.score);
    out.push({ ...p, region: tied ? "review" : regionOf(p.score) });
  }
  return out;
}

export const fromProviderLine = (l: ProviderLine): LinkRecord => ({ id: l.id, code: l.code, date: l.serviceDate, amountMinor: l.amountMinor, units: l.units, text: l.description });
export const fromEobLine = (l: EobLine): LinkRecord => ({ id: l.id, code: l.code, date: l.serviceDate, amountMinor: l.billedMinor, text: l.label });
/** A bank or card statement row against a bill. */
export const fromStatementRow = (r: { id: string; date: string; description: string; amount: string }, currency: string): LinkRecord => {
  const n = toMinor(r.amount, currency);
  return { id: r.id, date: r.date, text: r.description, amountMinor: Number(n < 0 ? -n : n) };
};
