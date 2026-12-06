/**
 * Sustained price shifts. When the person keeps marking a vendor's new price as expected, the old price is no longer the
 * baseline. Dismissed spikes are left out of history on purpose, so without a restart every later bill stays flagged.
 */
import type { AppState, Invoice } from "./types";
import { Decimal, str2 } from "./audit/money";
import { isDuplicateCopy, netOf } from "./audit/history";
import { normalizeInvoiceNumber } from "./audit/normalize";

export const MIN_EXPECTED = 2;
export const baselineKey = (vendorId: string, currency: string) => `${vendorId}|${currency}`;
export const BASELINE_KEY = /^[A-Za-z0-9][A-Za-z0-9_-]{0,159}\|[A-Z]{3}$/;

export interface BaselineShift { vendorId: string; vendorName: string; currency: string; from: string; invoiceIds: string[]; level: string; previous: string | null }

const expected = (decisions: AppState["decisions"], i: Invoice) =>
  Object.entries(decisions).some(([id, d]) => d === "dismissed" && (id === `${i.id}:price_history` || id.startsWith(`${i.id}:price_history:`)));

const median = (v: Decimal[]) => { const s = [...v].sort((a, b) => a.comparedTo(b)), m = s.length >> 1; return s.length % 2 ? s[m] : s[m - 1].plus(s[m]).div(2); };

/**
 * A shift needs the latest run of expected price changes to be at least two bills in a row, all within the review
 * threshold of each other, with no newer bill having moved away from that level again.
 */
export function detectBaselineShifts(state: AppState): BaselineShift[] {
  const groups = new Map<string, Invoice[]>();
  for (const i of state.invoices) {
    if (i.isCredit) continue;
    const k = baselineKey(i.vendorId, i.currency);
    const g = groups.get(k);
    if (g) g.push(i); else groups.set(k, [i]);
  }
  const out: BaselineShift[] = [];
  for (const [k, list] of groups) {
    const sorted = list.sort((a, b) => a.date.localeCompare(b.date) || a.createdAt - b.createdAt);
    // A re-sent copy of one bill is still one bill: only the newest copy counts toward the run.
    const copies = new Map<string, Invoice[]>(), drop = new Set<Invoice>();
    for (const b of sorted) {
      const n = normalizeInvoiceNumber(b.number);
      if (!n) continue;
      const seen = copies.get(n) ?? [];
      const prior = seen.findIndex((p) => isDuplicateCopy(p, b));
      if (prior >= 0) { drop.add(seen[prior]); seen[prior] = b; } else seen.push(b);
      copies.set(n, seen);
    }
    const bills = sorted.filter((b) => !drop.has(b));
    const nearTo = (level: Decimal) => (i: Invoice) => netOf(i).minus(level).abs().div(level).times(100).lte(state.settings.thresholds.review);
    let end = bills.length - 1;
    while (end >= 0 && !expected(state.decisions, bills[end])) end--;
    // Walk back over expected bills that sit at the same level as the run so far: an earlier, already accepted level ends the run.
    let start = end;
    while (start > 0 && expected(state.decisions, bills[start - 1])) {
      const trial = median(bills.slice(start - 1, end + 1).map(netOf));
      if (trial.lte(0) || !bills.slice(start - 1, end + 1).every(nearTo(trial))) break;
      start--;
    }
    if (end < 0 || end - start + 1 < MIN_EXPECTED) continue;
    const run = bills.slice(start, end + 1);
    const from = run[0].date;
    if ((state.recalibrations?.[k]?.from ?? "") >= from) continue;
    const level = median(run.map(netOf));
    if (level.lte(0)) continue;
    const near = nearTo(level);
    if (!bills.slice(start).every(near)) continue;
    out.push({ vendorId: run[0].vendorId, vendorName: run[0].vendorName, currency: run[0].currency, from, invoiceIds: run.map((i) => i.id), level: str2(level), previous: start > 0 ? str2(netOf(bills[start - 1])) : null });
  }
  return out;
}
