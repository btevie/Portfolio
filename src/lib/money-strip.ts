import { D, type Decimal } from "./audit/money";
import { headlineState, recoveryStats, stakeSplit, type Audits } from "./data/selectors";
import type { AppState, Currency } from "./types";

export interface MoneyStrip { currency: Currency; flagged: Decimal; disputed: Decimal; saved: Decimal }

/**
 * The three figures for the top of Home, in one currency. Nothing new is calculated: "flagged" is the at-stake total less what is
 * already disputed (as on Bills), "disputed" is what is still open on cases that were sent, and "saved" is what came back (as on Disputes).
 */
export function moneyStrip(input: AppState, audits: Audits): MoneyStrip {
  const state = headlineState(input);
  const splits = stakeSplit(state, audits);
  const currency = splits[0]?.currency ?? state.settings.currency;
  const split = splits.find((s) => s.currency === currency);
  const rec = recoveryStats(state.recovery, currency, state);
  return { currency, flagged: split ? split.total.minus(split.disputed) : D(0), disputed: rec.potential.minus(rec.notRaised), saved: rec.recovered };
}
