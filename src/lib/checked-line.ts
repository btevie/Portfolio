import { ruleCoverage } from "./coverage";
import { isSimulated } from "./evidence";
import { holdOf } from "./audit/verified";
import type { AuditResult } from "./audit/types";
import type { AppState, Invoice, RuleId } from "./types";

/** What each check is called in a sentence, and why it could not look when it had nothing to compare with. */
const WORDS: Record<RuleId, { name: string; missing: string }> = {
  arithmetic: { name: "line maths", missing: "no lines" },
  tax: { name: "tax", missing: "no tax rate on the bill" },
  duplicate_invoice: { name: "repeat bills", missing: "no other bills" },
  duplicate_line: { name: "repeat lines", missing: "no lines" },
  contract_rate: { name: "agreed rates", missing: "none saved" },
  price_history: { name: "past prices", missing: "not enough earlier bills" },
  unexpected_fee: { name: "new fees", missing: "no earlier bills" },
  dates: { name: "dates", missing: "not readable" },
};

/**
 * "Checked: … Not checked: …" for the bills given. A check counts as done only where it had something to compare with,
 * so "nothing flagged" is never read as more than it is. Null when there is no bill the checks could speak for.
 */
export function checkedLine(bills: Invoice[], audits: Record<string, AuditResult>, state: AppState): string | null {
  const real = bills.filter((b) => !b.isCredit && !b.voided && !isSimulated(b) && audits[b.id]);
  const read = real.filter((b) => holdOf(b) === null);
  if (!read.length) return real.length ? "Not checked yet: the figures on these bills still need confirming." : null;
  const tally = new Map<RuleId, { ran: number; off: number }>();
  for (const bill of read) for (const r of ruleCoverage(bill, audits[bill.id], state)) {
    const t = tally.get(r.id) ?? { ran: 0, off: 0 };
    if (r.status === "ran") t.ran++;
    if (r.status === "off") t.off++;
    tally.set(r.id, t);
  }
  const done: string[] = [], not: string[] = [];
  for (const [id, t] of tally) {
    const { name, missing } = WORDS[id];
    if (t.ran === read.length) done.push(name);
    else if (t.ran) done.push(`${name} (${t.ran} of ${read.length} bills)`);
    else not.push(`${name} (${t.off === read.length ? "switched off" : missing})`);
  }
  const held = real.length - read.length;
  return [
    done.length ? `Checked: ${done.join(", ")}.` : "",
    not.length ? `Not checked: ${not.join(", ")}.` : "",
    held ? `${held} bill${held === 1 ? " is" : "s are"} waiting for figures to be confirmed.` : "",
  ].filter(Boolean).join(" ");
}
