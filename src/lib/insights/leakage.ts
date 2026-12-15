import { D, Decimal } from "../audit/money";
import { openFindings, type Audits } from "../data/selectors";
import { isSimulated } from "../evidence";
import type { AppState, Currency } from "../types";
import { detectCadence, MONTHS } from "./radar";

const RECURS = new Set(["price_history", "contract_rate", "unexpected_fee"]);

/** Yearly cost if open anomalies stay undisputed. Recurring kinds are annualised once per vendor and rule (latest only); others count once. */
export function annualLeakage(state: AppState, audits: Audits, currency: Currency): Decimal {
  const byId = new Map(state.invoices.map((i) => [i.id, i]));
  const latest = new Map<string, { date: string; value: Decimal }>();
  let once = D(0);
  for (const f of openFindings(state, audits)) {
    const inv = byId.get(f.invoiceId);
    if (!inv || inv.isCredit || isSimulated(inv) || inv.voided || inv.currency !== currency) continue;
    const cadence = detectCadence(state.invoices.filter((i) => i.vendorId === inv.vendorId && !i.isCredit && !i.voided && !isSimulated(i)).map((i) => i.date));
    if (!cadence || !RECURS.has(f.ruleId)) { once = once.plus(D(f.amountAtRisk)); continue; }
    const key = `${inv.vendorId}:${f.ruleId}`, old = latest.get(key);
    const value = D(f.amountAtRisk).times(12 / MONTHS[cadence]);
    if (!old || inv.date > old.date || (inv.date === old.date && value.gt(old.value))) latest.set(key, { date: inv.date, value });
  }
  return [...latest.values()].reduce((a, x) => a.plus(x.value), once);
}
