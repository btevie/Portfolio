import { actionQueue } from "../data/selectors";
import { triageable } from "../engagement";
import type { Audits } from "../data/selectors";
import type { AppState } from "../types";

/** Ids of bills with a finding still waiting for a first decision. */
export const flaggedBills = (state: AppState, audits: Audits, snoozed: Record<string, string>): Set<string> =>
  new Set(actionQueue(state, audits).filter((q) => triageable(state, q.finding, snoozed)).map((q) => q.invoice.id));
