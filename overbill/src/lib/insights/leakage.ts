import { D, Decimal } from "../audit/money";
import { openFindings, type Audits } from "../data/selectors";
import { isSimulated } from "../evidence";
import type { AppState, Currency } from "../types";
import { detectCadence, MONTHS } from "./radar";

const RECURS = new Set(["price_history", "contract_rate", "unexpected_fee"]);

/** Yearly cost if open anomalies stay undisputed. Recurring kinds are annualised once per vendor and rule (latest only); others count once. */
export function annualLeakage(state: AppState, audits: Audits, currency: Currency): Decimal {
  const byId = new Map(state.invoices.map((i) => [i.id, i]));
  const latest = new Map<string, { date: string; invoiceId: string; value: Decimal; per: number }>();
  const once = new Map<string, Decimal>();
  for (const f of openFindings(state, audits)) {
    const inv = byId.get(f.invoiceId);
    if (!inv || inv.isCredit || isSimulated(inv) || inv.voided || inv.currency !== currency) continue;
    const cadence = detectCadence(state.invoices.filter((i) => i.vendorId === inv.vendorId && !i.isCredit && !i.voided && !isSimulated(i)).map((i) => i.date));
    if (!cadence || !RECURS.has(f.ruleId)) { once.set(inv.id, D(f.amountAtRisk).plus(once.get(inv.id) ?? 0)); continue; }
    // Two lines that went up on the same bill are both repeating costs; an older bill's finding of the same kind is replaced.
    const key = `${inv.vendorId}:${f.ruleId}`, old = latest.get(key);
    if (old?.invoiceId === inv.id) old.value = old.value.plus(D(f.amountAtRisk));
    else if (!old || inv.date > old.date) latest.set(key, { date: inv.date, invoiceId: inv.id, value: D(f.amountAtRisk), per: 12 / MONTHS[cadence] });
  }
  // Findings on one bill can overlap (a repeat bill that also has a new fee), so together they never count more than the bill.
  const room = (id: string, value: Decimal) => Decimal.min(value, D(byId.get(id)!.total));
  const oneOff = [...once].reduce((a, [id, v]) => a.plus(room(id, v)), D(0));
  // Repeating findings from several rules on one bill share what is left of it after the one-off ones.
  const repeating = new Map<string, { value: Decimal; per: number }>();
  for (const x of latest.values()) repeating.set(x.invoiceId, { value: x.value.plus(repeating.get(x.invoiceId)?.value ?? 0), per: x.per });
  return [...repeating].reduce((a, [id, x]) => a.plus(Decimal.min(x.value, D(byId.get(id)!.total).minus(room(id, once.get(id) ?? D(0)))).times(x.per)), oneOff);
}
