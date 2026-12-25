/**
 * What to chase first: the money that is certain (the low end of the bill's dispute interval) less the person's own price on their time
 * and on a weak case. Ranking only: nothing here drops a finding, changes an amount or touches a hold. Integer minor units.
 */
import { currencyDigits, toMinor } from "./engine/minor";
import type { DisputeInterval } from "./engine/shadow-ledger";
import { MINUTES } from "./quant/recovery-rank";
import type { AuditFinding, Currency } from "./types";

export interface EffortWeights {
  /** What a minute of your time is worth, in hundredths of one unit of the bill's currency (50 is 0.50, or half a yen). */
  centsPerMinute: number;
  /** 0 to 100: how much of a low-confidence claim to discount for the argument it takes. Medium gets half. */
  frictionPct: number;
}
export const NO_EFFORT: EffortWeights = { centsPerMinute: 0, frictionPct: 0 };

const whole = (n: number, max: number) => BigInt(Math.min(max, Math.max(0, Math.trunc(n) || 0)));

/** The finding's share of the bill's certain floor, in proportion to what it claims, so two findings never both count the same money. */
export function recoveryFloor(amountMinor: bigint, interval: DisputeInterval | null, billMinor = amountMinor): bigint {
  if (!interval) return amountMinor;
  if (interval.kind === "withheld") return BigInt(0);
  const floor = interval.kind === "range" ? interval.minMinor : interval.minor;
  if (billMinor <= amountMinor) return floor < amountMinor ? floor : amountMinor;
  return floor < billMinor ? (floor * amountMinor) / billMinor : amountMinor;
}

/** May be negative: more trouble than it is worth, and still listed. */
export function priorityMinor(f: Pick<AuditFinding, "amountAtRisk" | "confidence" | "ruleId">, currency: Currency, interval: DisputeInterval | null, w: EffortWeights, billMinor?: bigint): bigint {
  const floor = recoveryFloor(toMinor(f.amountAtRisk, currency), interval, billMinor);
  const perMinute = (whole(w.centsPerMinute, 1_000_000) * BigInt(10) ** BigInt(currencyDigits(currency))) / BigInt(100);
  const share = f.confidence === "high" ? BigInt(0) : f.confidence === "medium" ? BigInt(1) : BigInt(2);
  return floor - (floor * whole(w.frictionPct, 100) * share) / BigInt(200) - BigInt(MINUTES[f.ruleId]) * perMinute;
}
