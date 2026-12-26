/** Facts that must hold on any bill: a billed period runs forwards, and a conversion rate is one that currency pair could have. Review only. */
import type { AuditFinding, Invoice } from "../types";
import { D, type Decimal } from "./money";
import { parseISO } from "./normalize";
import { tactic } from "./tactics/util";

const RANGE = /(\d{4}-\d{2}-\d{2}|\d{2}[-/]\d{2}[-/]\d{4})\s*(?:to|until|through|t\/m|–|-)\s*(\d{4}-\d{2}-\d{2}|\d{2}[-/]\d{2}[-/]\d{4})/i;
const iso = (s: string) => parseISO(s.length === 10 && s[4] === "-" ? s : `${s.slice(6)}-${s.slice(3, 5)}-${s.slice(0, 2)}`);

/**
 * Units per 1 euro: deliberately very wide bands that hold across years of market moves. They catch a rate that is upside down
 * or has a slipped decimal point, not an expensive one. Currencies not listed are not judged.
 */
export const FX_PER_EUR: Record<string, readonly [string, string]> = {
  EUR: ["1", "1"], USD: ["0.8", "1.7"], GBP: ["0.6", "1.05"], CHF: ["0.8", "1.7"], JPY: ["90", "220"], SEK: ["8", "14"], NOK: ["7", "14"],
  DKK: ["7.3", "7.6"], PLN: ["3.5", "5.5"], CAD: ["1.2", "1.9"], AUD: ["1.3", "2.2"], CNY: ["6", "10"], HKD: ["6", "13"],
};

/** The range a rate "1 `from` = x `to`" can fall in, or null when either currency has no band. */
export function fxCorridor(from: string, to: string): { low: Decimal; high: Decimal } | null {
  const f = FX_PER_EUR[from], t = FX_PER_EUR[to];
  return f && t ? { low: D(t[0]).div(f[1]), high: D(t[1]).div(f[0]) } : null;
}

export function invariantFindings(inv: Invoice): AuditFinding[] {
  const out: AuditFinding[] = [];
  for (const l of inv.lineItems) {
    const m = l.description.match(RANGE);
    if (!m) continue;
    const start = iso(m[1]), end = iso(m[2]);
    if (start === null || end === null || end >= start) continue;
    out.push(tactic(inv, { ruleId: "dates", key: `period-inverted-${l.id}`, confidence: "medium", severity: "medium",
      title: `Billed period ends before it starts: "${l.description}"`, explanation: "The dates on this line run backwards, so the period it charges for cannot be checked.",
      expected: "Start date on or before end date", actual: `${m[1]} to ${m[2]}`, evidence: [`Line: ${l.description}`],
      why: "A service period cannot end before it begins.", uncertainty: "It may be a typo, or the dates may have been misread.", action: "Ask the vendor which period this covers." }));
  }
  const c = inv.fxCharged;
  const band = c && c.from !== inv.currency ? fxCorridor(c.from, inv.currency) : null;
  if (c && band && D(c.rate).gt(0) && (D(c.rate).lt(band.low) || D(c.rate).gt(band.high))) {
    out.push(tactic(inv, { ruleId: "price_history", key: "fx-corridor", confidence: "medium", severity: "medium",
      title: `Exchange rate ${c.rate} is not plausible for ${c.from} to ${inv.currency}`,
      explanation: `One ${c.from} has been worth between ${band.low.toFixed(4)} and ${band.high.toFixed(4)} ${inv.currency}. The rate shown is outside that, so it may be upside down or have a misplaced decimal point.`,
      expected: `${band.low.toFixed(4)} to ${band.high.toFixed(4)}`, actual: c.rate, evidence: [`Vendor price: ${c.amount} ${c.from}`, `Applied rate: ${c.rate}`],
      why: "No money is claimed: the rate itself needs checking first.", uncertainty: "The band is a fixed, wide rule of thumb, not a market rate.", action: "Ask the vendor for the rate and date they used." }));
  }
  return out;
}
