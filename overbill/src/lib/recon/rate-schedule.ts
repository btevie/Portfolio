import { D } from "../audit/money";
import { governing } from "../engine/interval";
import { normalizeDescription } from "../audit/normalize";
import type { Invoice, ISODate } from "../types";
import { addDays, cents, fromCents, make, money, type ReconFinding } from "./common";

/** A vendor rate in force between two days, both ends included; a missing end is open. A later rule for the same vendor and item replaces it from its start day. */
export interface RateRule { id: string; vendorId: string; label: string; match: string; unitPrice: string; unit?: string; currency: string; effectiveFrom?: ISODate; effectiveTo?: ISODate }

const term = (r: RateRule) => ({ ...r, match: normalizeDescription(r.match), validFrom: r.effectiveFrom, validTo: r.effectiveTo });
const range = (r: RateRule) => `${r.effectiveFrom ?? "the start"} to ${r.effectiveTo ?? "now"}`;
const trim = (d: { toFixed(n: number): string }) => d.toFixed(4).replace(/0+$/, "").replace(/\.$/, "");

/** The rule that applies to a line on a day: the right vendor, currency and wording, and a window that contains the day. */
export function activeRate(rules: RateRule[], vendorId: string, currency: string, description: string, date: ISODate): RateRule | undefined {
  const desc = normalizeDescription(description);
  return governing(rules.filter((r) => r.vendorId === vendorId && r.currency === currency).map(term).filter((t) => t.match && desc.includes(t.match)), date);
}

export interface ScheduleIssue { kind: "overlap" | "gap"; vendorId: string; match: string; a: string; b: string; text: string }
/** Overlapping windows (the later start wins, but it is usually a typo) and gaps between consecutive windows of one vendor and item. */
export function scheduleIssues(rules: RateRule[]): ScheduleIssue[] {
  const groups = new Map<string, RateRule[]>();
  for (const r of rules) { const k = `${r.vendorId}|${r.currency}|${normalizeDescription(r.match)}`; groups.set(k, [...(groups.get(k) ?? []), r]); }
  const out: ScheduleIssue[] = [];
  for (const g of groups.values()) {
    const s = [...g].sort((x, y) => (x.effectiveFrom ?? "").localeCompare(y.effectiveFrom ?? "") || x.id.localeCompare(y.id));
    // Against the furthest end so far, so a short rule inside a long one is an overlap and does not open a false gap.
    let p = s[0];
    for (let i = 1; i < s.length; i++) {
      const n = s[i], pEnd = p.effectiveTo ?? "9999-12-31", nStart = n.effectiveFrom ?? "";
      if (nStart <= pEnd) out.push({ kind: "overlap", vendorId: n.vendorId, match: n.match, a: p.id, b: n.id, text: `"${p.label || p.match}" (${range(p)}) and "${n.label || n.match}" (${range(n)}) overlap. The later start wins.` });
      else if (nStart > addDays(pEnd, 1)) out.push({ kind: "gap", vendorId: n.vendorId, match: n.match, a: p.id, b: n.id, text: `No rate for "${n.match}" between ${addDays(pEnd, 1)} and ${addDays(nStart, -1)}. Bills in that gap are not checked.` });
      if ((n.effectiveTo ?? "9999-12-31") > pEnd) p = n;
    }
  }
  return out;
}

/**
 * Each line is judged against the rate active on the bill's issue date, not today's. Billing the old rate after a cut, or the new rate before it starts, is named as such.
 * Billing below the rate is never a finding.
 */
export function rateScheduleDrift(inv: Invoice, rules: RateRule[]): ReconFinding[] {
  if (inv.isCredit || inv.extraction === "mock" || !rules.length) return [];
  const byRule = new Map<string, { rule: RateRule; lines: Invoice["lineItems"] }>();
  for (const l of inv.lineItems) {
    if (l.kind !== "item" || !D(l.total).gt(0) || !D(l.quantity).gt(0)) continue;
    const r = activeRate(rules, inv.vendorId, inv.currency, l.description, inv.date);
    if (r) { const e = byRule.get(r.id) ?? { rule: r, lines: [] }; e.lines.push(l); byRule.set(r.id, e); }
  }
  const out: ReconFinding[] = [];
  for (const { rule: r, lines } of byRule.values()) {
    const qty = lines.reduce((a, l) => a.plus(D(l.quantity)), D(0)), total = lines.reduce((a, l) => a.plus(D(l.total)), D(0)), unit = total.div(qty), rate = D(r.unitPrice);
    const extra = cents(unit.minus(rate).times(qty));
    if (unit.minus(rate).lte("0.005") || extra < 1) continue;
    const sibling = rules.filter((x) => x.id !== r.id && x.vendorId === r.vendorId && x.currency === r.currency && normalizeDescription(x.match) === normalizeDescription(r.match) && D(x.unitPrice).minus(unit).abs().lte("0.005"));
    const old = sibling.find((x) => x.effectiveTo && x.effectiveTo < inv.date), early = sibling.find((x) => x.effectiveFrom && x.effectiveFrom > inv.date);
    const label = r.label || r.match, per = r.unit ? ` per ${r.unit}` : " a unit";
    out.push(make(inv, { key: `${inv.id}:${r.id}`, kind: "rate_schedule_drift", severity: extra >= 5000 ? "high" : "medium",
      title: old ? `Old rate still billed after ${old.effectiveTo}: ${label}` : early ? `New rate billed before it starts on ${early.effectiveFrom}: ${label}` : `Billed above the rate in force on ${inv.date}: ${label}`,
      detail: `On ${inv.date} the rate was ${money(r.unitPrice, r.currency)}${per} (${range(r)}). This bill works out at ${money(trim(unit), inv.currency)}, which is ${money(fromCents(extra), inv.currency)} too much on ${qty.toString()} units.`,
      expected: `${money(r.unitPrice, r.currency)}${per}`, actual: `${trim(unit)} a unit`, amount: fromCents(extra),
      evidence: [`Rate in force ${range(r)}: ${money(r.unitPrice, r.currency)}`, `Bill ${inv.number} dated ${inv.date}`, ...(old ? [`Earlier rate ${money(old.unitPrice, old.currency)} ended ${old.effectiveTo}`] : []), ...(early ? [`Later rate ${money(early.unitPrice, early.currency)} starts ${early.effectiveFrom}`] : [])],
      uncertainty: "A rate change agreed in writing but not saved here, or a bill for work done under the earlier rate, would explain this. Check which date the vendor prices by." }));
  }
  return out;
}
