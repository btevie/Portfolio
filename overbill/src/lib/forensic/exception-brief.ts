import { daysBetween, parseISO } from "../audit/normalize";
import { canonicalize } from "../canonical-json";
import { sha256Sync } from "../tamper-log";
import type { Invoice, SignalReview, Vendor } from "../types";
import { reviewState, type RailScore, type ReviewState } from "./rail-signals";

/**
 * Open exceptions, how long each has waited, what the reviewer wrote when they overrode one, and a read-only brief for an
 * accountant or a dispute. Nothing here changes saved data: the brief is text plus the SHA-256 of its canonical body, so a
 * later copy can be checked against the one that was handed over. Pure and deterministic; `asOf` is passed in.
 */
export type AgeBand = "new" | "aging" | "overdue";
export const AGING_DAY = 7, OVERDUE_DAY = 14;
export const ageBand = (days: number): AgeBand => (days >= OVERDUE_DAY ? "overdue" : days >= AGING_DAY ? "aging" : "new");

export interface ExceptionRow {
  invoiceId: string; number: string; vendor: string; level: RailScore["level"]; state: ReviewState;
  signals: string[]; openedOn: string; ageDays: number; band: AgeBand;
  /** Present once a person decided. `note` is theirs, verbatim (at most 300 characters when saved). */
  decision?: { decision: SignalReview["decision"]; on: string; note?: string; stillValid: boolean };
}

const dayOf = (inv: Invoice): string => {
  const t = typeof inv.createdAt === "number" && Number.isFinite(inv.createdAt) ? new Date(inv.createdAt) : null;
  return t && !Number.isNaN(t.getTime()) ? t.toISOString().slice(0, 10) : inv.date;
};

export function exceptionRows(invoices: readonly Invoice[], vendors: readonly Vendor[], scores: Record<string, RailScore>, reviews: Record<string, SignalReview> | undefined, asOf: string): ExceptionRow[] {
  const byId = new Map(invoices.map((i) => [i.id, i])), names = new Map(vendors.map((v) => [v.id, v.name])), end = parseISO(asOf);
  const rows: ExceptionRow[] = [];
  for (const s of Object.values(scores)) {
    const inv = byId.get(s.invoiceId), rev = reviews?.[s.invoiceId];
    if (!inv || (!s.requiresReview && !rev)) continue;
    const opened = dayOf(inv), a = parseISO(opened);
    const ageDays = a !== null && end !== null ? Math.max(0, daysBetween(a, end)) : 0;
    rows.push({
      invoiceId: inv.id, number: inv.number, vendor: names.get(inv.vendorId) ?? inv.vendorId, level: s.level, state: reviewState(s, rev),
      signals: s.signals.map((x) => x.text), openedOn: opened, ageDays, band: ageBand(ageDays),
      ...(rev ? { decision: { decision: rev.decision, on: rev.on, ...(rev.note ? { note: rev.note } : {}), stillValid: rev.sig === s.sig } } : {}),
    });
  }
  // Still-open first (oldest first), then decided ones; ties by invoice id so the order never depends on input order.
  const open = (r: ExceptionRow) => (r.state === "needs_review" || r.state === "escalated" ? 0 : 1);
  return rows.sort((x, y) => open(x) - open(y) || y.ageDays - x.ageDays || (x.invoiceId < y.invoiceId ? -1 : 1));
}

export interface ExceptionBrief { body: { kind: "overbill-exception-brief"; version: 1; asOf: string; rows: ExceptionRow[] }; sha256: string; text: string }

/** The brief and its digest. The digest covers only `body`, so the same books on the same day always give the same one. */
export function buildExceptionBrief(rows: readonly ExceptionRow[], asOf: string): ExceptionBrief {
  const body = { kind: "overbill-exception-brief" as const, version: 1 as const, asOf, rows: [...rows] };
  const sha256 = sha256Sync(canonicalize(body));
  const lines = [`Overbill exception brief, as of ${asOf}`, `Read-only. ${rows.length} item${rows.length === 1 ? "" : "s"}.`, ""];
  for (const r of rows) {
    lines.push(`${r.vendor} · ${r.number} · ${r.state.replace("_", " ")} · open ${r.ageDays} day${r.ageDays === 1 ? "" : "s"} (${r.band})`);
    for (const s of r.signals) lines.push(`  - ${s}`);
    if (r.decision) lines.push(`  Reviewer: ${r.decision.decision} on ${r.decision.on}${r.decision.stillValid ? "" : " (signals changed since; this review no longer counts)"}${r.decision.note ? `: ${r.decision.note}` : " (no note)"}`);
  }
  lines.push("", `SHA-256 of the canonical record: ${sha256}`);
  return { body, sha256, text: lines.join("\n") };
}

/** True when `body` still hashes to `sha256`: the check a recipient runs on a brief they were given. */
export const verifyBrief = (b: Pick<ExceptionBrief, "body" | "sha256">): boolean => sha256Sync(canonicalize(b.body)) === b.sha256;
