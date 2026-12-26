/** Closed date intervals (both ends count; a missing end is open) with one winner when several terms apply. */
import type { ISODate } from "../types";

export interface Term { id: string; match: string; validFrom?: ISODate; validTo?: ISODate }

export const covers = (t: Term, date: ISODate): boolean => (!t.validFrom || date >= t.validFrom) && (!t.validTo || date <= t.validTo);

/** The more specific match wins, then the later start, then the earlier end. */
export function precedence(a: Term, b: Term): number {
  return b.match.length - a.match.length || (b.validFrom ?? "").localeCompare(a.validFrom ?? "") || (a.validTo ?? "9999-12-31").localeCompare(b.validTo ?? "9999-12-31");
}

export const governing = <T extends Term>(terms: T[], date: ISODate): T | undefined => terms.filter((t) => covers(t, date)).reverse().sort(precedence)[0]; // on a full tie, the one saved last
