/**
 * Credit-memo and partial-refund linking. Pure and integer-only: every amount is a BigInt of minor units.
 * A memo is matched to an open dispute from what is on file (same vendor and currency, the bill it relates to, the amount, the date).
 * Matches are proposals: nothing is recorded until the person confirms, and a memo already recorded on a case is never counted twice.
 */
import { fromMinor, toMinor } from "./engine/minor";
import { caseFigures } from "./recovery";
import type { EventInput } from "./recovery";
import type { AppState, Invoice, ISODate, RecoveryRecord } from "./types";

const ZERO = BigInt(0);
const minOf = (a: bigint, b: bigint) => (a < b ? a : b);
const maxOf = (a: bigint, b: bigint) => (a > b ? a : b);

export type Resolution = "none" | "partial" | "full";

export interface DisputeBalance {
  claimedMinor: bigint;
  /** What the vendor agreed to give: the promise if there is one, otherwise the claim. */
  targetMinor: bigint;
  /** Applied credit plus refunds already recorded on the case. */
  recordedMinor: bigint;
  /** Matched memos not yet recorded on the case. */
  pendingMinor: bigint;
  /** Still disputed: target minus recorded minus pending, never below zero. */
  remainingMinor: bigint;
  /** Credit beyond the target: reported, never silently dropped. */
  excessMinor: bigint;
  resolution: Resolution;
  /** The vendor finished paying but less than was claimed. */
  settledShort: boolean;
  remaining: string;
}

/** Where a dispute stands once memos are counted. Memos already recorded (same reference) are not added again. */
/** Memos may be whole credit bills or, better, the matches from `matchCreditMemos`: a match counts only the part of its memo this case uses, so a memo shared by two cases is not counted in full on each. */
export function disputeBalance(r: RecoveryRecord, memos: readonly (Invoice | MemoMatch)[] = []): DisputeBalance {
  const cur = r.currency, f = caseFigures(r);
  const claimedMinor = toMinor(f.claimed.toFixed(8), cur);
  const targetMinor = toMinor((f.promised ?? f.claimed).toFixed(8), cur);
  const recordedMinor = toMinor(f.resolved.toFixed(8), cur);
  const seen = recordedReferences(r);
  const pendingMinor = memos.reduce((a, m) => {
    if ("usesMinor" in m) return m.recordId === r.id ? a + m.usesMinor : a;
    return m.isCredit && !m.voided && m.currency === cur && !seen.has(refKey(m.number)) ? a + toMinor(m.total, cur) : a;
  }, ZERO);
  const covered = recordedMinor + pendingMinor;
  const remainingMinor = maxOf(targetMinor - covered, ZERO);
  const excessMinor = maxOf(covered - targetMinor, ZERO);
  const resolution: Resolution = covered <= ZERO ? "none" : covered >= claimedMinor ? "full" : "partial";
  const settledShort = remainingMinor === ZERO && covered > ZERO && covered < claimedMinor && f.promised !== null;
  return { claimedMinor, targetMinor, recordedMinor, pendingMinor, remainingMinor, excessMinor, resolution, settledShort, remaining: fromMinor(remainingMinor, cur) };
}

const refKey = (s: string | undefined) => (s ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
function recordedReferences(r: RecoveryRecord): Set<string> {
  return new Set((r.events ?? []).filter((e) => (e.kind === "applied" || e.kind === "received") && e.reference).map((e) => refKey(e.reference)));
}

export interface MemoMatch {
  recordId: string;
  memoId: string;
  confidence: "high" | "medium" | "low";
  /** Part of the memo this match uses for this case (never more than the case still disputes). */
  usesMinor: bigint;
  uses: string;
  /** What is left of the memo after this case. */
  leftoverMinor: bigint;
  reason: string;
  /** The event to record if the person confirms. */
  event: EventInput;
}

const open = (r: RecoveryRecord) => r.status !== "dismissed" && r.status !== "recovered";

/**
 * Proposes memo → dispute links. A memo is shared out in order of strength (bill link, then exact amount, then date), and one memo
 * never pays more than it is worth across cases. Returns nothing for a memo from another vendor or currency.
 */
export function matchCreditMemos(state: Pick<AppState, "invoices" | "recovery" | "credits">, asOf: ISODate): MemoMatch[] {
  const out: MemoMatch[] = [];
  const cases = state.recovery.filter(open);
  const memos = state.invoices.filter((i) => i.isCredit && !i.voided && i.date <= asOf);
  type Cand = { memo: Invoice; r: RecoveryRecord; score: number; why: string[] };
  const cands: Cand[] = [];
  for (const memo of memos) {
    const linked = state.credits.find((c) => c.creditId === memo.id)?.relatedInvoiceId;
    for (const r of cases) {
      if (r.vendorId !== memo.vendorId || r.currency !== memo.currency) continue;
      if (recordedReferences(r).has(refKey(memo.number))) continue;
      if (memo.date < r.createdAt.slice(0, 10)) continue; // a memo dated before the dispute opened is not its outcome
      const why: string[] = [];
      let score = 0;
      if (linked && r.invoiceId === linked) { score += 4; why.push("it is linked to the disputed bill"); }
      const left = disputeBalance(r).remainingMinor;
      const memoMinor = toMinor(memo.total, memo.currency);
      if (left > ZERO && memoMinor === left) { score += 3; why.push("the amount is exactly what is still disputed"); }
      else if (left > ZERO && memoMinor < left) { score += 1; why.push("it covers part of what is still disputed"); }
      else if (left > ZERO && memoMinor > left) { score += 1; why.push("it is larger than what is still disputed"); }
      if (score > 0 && left > ZERO) cands.push({ memo, r, score, why });
    }
  }
  const leftover = new Map<string, bigint>(memos.map((m) => [m.id, toMinor(m.total, m.currency)]));
  const stillOwed = new Map<string, bigint>(cases.map((r) => [r.id, disputeBalance(r).remainingMinor]));
  cands.sort((a, b) => b.score - a.score || a.memo.date.localeCompare(b.memo.date) || a.memo.id.localeCompare(b.memo.id) || a.r.id.localeCompare(b.r.id));
  for (const c of cands) {
    const have = leftover.get(c.memo.id) ?? ZERO, owed = stillOwed.get(c.r.id) ?? ZERO;
    const uses = minOf(have, owed);
    if (uses <= ZERO) continue;
    leftover.set(c.memo.id, have - uses); stillOwed.set(c.r.id, owed - uses);
    const cur = c.r.currency;
    const usesText = fromMinor(uses, cur);
    out.push({
      recordId: c.r.id, memoId: c.memo.id, confidence: c.score >= 7 ? "high" : c.score >= 4 ? "medium" : "low", usesMinor: uses, uses: usesText,
      leftoverMinor: have - uses, reason: `Credit memo ${c.memo.number || c.memo.date}: ${c.why.join("; ")}.`,
      event: { kind: "applied", date: c.memo.date, amount: usesText, reference: c.memo.number || undefined, text: `Credit memo ${c.memo.number || c.memo.date} matched to this dispute` },
    });
  }
  return out.sort((a, b) => a.recordId.localeCompare(b.recordId) || a.memoId.localeCompare(b.memoId));
}
