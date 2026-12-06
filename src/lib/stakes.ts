import { formatMoney } from "./audit/money";
import { disputeClock, regimeById, type DisputeClock } from "./audit/domains/clocks";
import { parseISO } from "./audit/normalize";
import type { Sub } from "./subs/engine";
import type { Currency, ISODate } from "./types";

/**
 * Real stakes, stated plainly. Every figure here comes from data the person entered or a bill they saved, and every
 * date from a rule they can read. Nothing is invented: no countdown that restarts, no scarcity, no "last chance" that
 * is not a real cutoff. When a window has already closed the text says so and points at the option that remains.
 */
export interface Stake {
  kind: "cancel-before" | "cancel-missed" | "payee-unchecked" | "dispute-open" | "dispute-closed";
  /** "warn" when a real date is close, "bad" when money would go to unchecked details, "neutral" otherwise. */
  tone: "neutral" | "warn" | "bad";
  /** Integer cents at stake, never summed across currencies. */
  cents: number;
  currency: string;
  /** The real date the stake hangs on, when there is one. */
  date?: ISODate;
  /** The money, set apart so it can be shown in tabular figures. */
  amount: string;
  /** Plain sentence. Starts with the cost or the fact, never with pressure. */
  text: string;
  /** What the person can still do. Always present. */
  option: string;
}

const centsOf = (n: number) => Math.round(n * 100);
const money = (cents: number, cur: string) => formatMoney((cents / 100).toFixed(2), cur as Currency);
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;

/**
 * A plan the person marked "Want to cancel": what the next charge costs, the day the notice runs out, and what is left
 * to do once it has. Null for plans they keep, or have cancelled.
 */
export function cancelStake(s: Sub, asOf: ISODate): Stake | null {
  if (s.mark !== "cancel") return null;
  const cutoff = parseISO(s.cutoffDate), now = parseISO(asOf);
  if (cutoff === null || now === null) return null;
  const cents = centsOf(s.amount);
  if (cents <= 0) return null;
  const left = Math.round((cutoff - now) / 86_400_000);
  const amount = money(cents, s.currency);
  const assumed = s.noticeAssumed ? ` The ${s.noticeDays}-day notice is an assumption: check your terms.` : "";
  if (left >= 0) {
    return { kind: "cancel-before", tone: left <= 7 ? "warn" : "neutral", cents, currency: s.currency, date: s.cutoffDate, amount,
      text: `Cancelling by ${s.cutoffDate} (${left === 0 ? "today" : plural(left, "day") + " from now"}) avoids the next charge of ${amount} on ${s.nextDate}.${assumed}`,
      option: "Use the cancel kit, or keep the plan. Nothing is sent for you." };
  }
  return { kind: "cancel-missed", tone: "warn", cents, currency: s.currency, date: s.nextDate, amount,
    text: `The notice date (${s.cutoffDate}) has passed, so the ${amount} charge on ${s.nextDate} may still be due.${assumed}`,
    option: "You can still ask them in writing to cancel and waive it. They may say no." };
}

/** Bank details on a bill that do not match what was used before: the whole bill would go to an account nobody has checked. */
export function payeeStake(totalCents: number, currency: string, mismatches: number): Stake | null {
  if (mismatches <= 0 || totalCents <= 0) return null;
  const amount = money(totalCents, currency);
  return { kind: "payee-unchecked", tone: "bad", cents: totalCents, currency, amount,
    text: `Paying ${amount} now would send it to ${mismatches === 1 ? "details that differ" : plural(mismatches, "detail") + " that differ"} from what you used before. Money sent to the wrong account is hard to get back.`,
    option: "Ask the vendor on a number you already had. Overbill pays nothing and records only what you tell it." };
}

/** The real dispute window for a bill with money at stake, from the window the person chose. Null without an amount or a readable date. */
export function disputeStake(billDate: ISODate, atRiskCents: number, currency: string, regimeId: string, asOf: ISODate): Stake | null {
  if (atRiskCents <= 0) return null;
  const regime = regimeById(regimeId);
  const clock: DisputeClock | null = disputeClock(billDate, regime, asOf);
  if (!clock) return null;
  const amount = money(atRiskCents, currency);
  if (clock.status === "expired") {
    return { kind: "dispute-closed", tone: "neutral", cents: atRiskCents, currency, date: clock.deadline, amount,
      text: `The ${regime.label.toLowerCase()} for this bill closed on ${clock.deadline}. ${amount} is still unrecovered.`,
      option: "You can still ask: the vendor may refund, or your contract may give longer. Check your terms." };
  }
  return { kind: "dispute-open", tone: clock.status === "open" ? "neutral" : "warn", cents: atRiskCents, currency, date: clock.deadline, amount,
    text: `${amount} is unrecovered. The ${regime.label.toLowerCase()} runs to ${clock.deadline} (${plural(clock.daysLeft, "day")} left). It is a typical default, not your contract.`,
    option: "Push back now, or review the findings first. Either is fine." };
}

/** Words that read as pressure. The tests keep every stake text free of them. */
export const PRESSURE_WORDS = /\b(hurry|act now|last chance|don'?t miss|running out|only \d+ left|expires soon|limited time|you'?ll regret|before it'?s too late)\b/i;
