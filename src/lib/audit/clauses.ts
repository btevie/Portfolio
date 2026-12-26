/** Time-bound clauses: which fee rule was in force on a bill's date. Dates are inclusive ISO days, so text order is date order. */
import type { FeeRule, ISODate } from "../types";
import { normalizeDescription } from "./normalize";

type Window = { validFrom?: ISODate; validTo?: ISODate };
export const inForce = (c: Window, on: ISODate): boolean => (!c.validFrom || on >= c.validFrom) && (!c.validTo || on <= c.validTo);

/** The fee rule covering a line description: the longest matching keyword wins, then the one that started last. */
export function feeRuleFor(rules: FeeRule[] | undefined, description: string, currency: string, on: ISODate): FeeRule | undefined {
  const text = normalizeDescription(description);
  return (rules ?? [])
    .filter((r) => r.currency === currency && inForce(r, on) && normalizeDescription(r.match).length > 0 && text.includes(normalizeDescription(r.match)))
    .sort((a, b) => b.match.length - a.match.length || (b.validFrom ?? "").localeCompare(a.validFrom ?? ""))[0];
}

export const windowLabel = ({ validFrom: a, validTo: b }: Window): string => (a && b ? `${a} to ${b}` : a ? `from ${a}` : b ? `until ${b}` : "no end date");
