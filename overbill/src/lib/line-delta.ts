import { findingsForLine } from "./engagement";
import type { AuditFinding, Invoice } from "./types";

/** What one flagged line should have said against what it says, in the finding's own words. Display only: nothing here is calculated. */
export interface LineDelta { findingId: string; expected: string; billed: string; severe: boolean }

const short = (s: string) => s.length > 0 && s.length <= 28 && /\d/.test(s);

/**
 * The badge for each flagged line, keyed by line id. A finding only gets a badge when it points at exactly one line and
 * its expected and billed values are both short figures that differ; anything vaguer stays in the finding card.
 */
export function lineDeltas(inv: Pick<Invoice, "lineItems">, findings: AuditFinding[]): Record<string, LineDelta> {
  const out: Record<string, LineDelta> = {};
  for (const f of findings) {
    const lines = inv.lineItems.filter((l) => findingsForLine(l, [f]).length > 0);
    if (lines.length !== 1 || out[lines[0].id]) continue;
    const expected = (f.expected ?? "").trim(), billed = (f.actual ?? "").trim();
    if (!short(expected) || !short(billed) || expected === billed) continue;
    out[lines[0].id] = { findingId: f.id, expected, billed, severe: f.classification === "LIKELY_ERROR" };
  }
  return out;
}
