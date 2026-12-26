/** What the person's own bills and cases already say about one vendor. Worked out on the device; nothing is sent anywhere. */
import { D, Decimal } from "./audit/money";
import { daysBetween, parseISO } from "./audit/normalize";
import { median } from "./audit/tactics/util";
import { isSimulated } from "./evidence";
import { caseFigures, eventDay } from "./recovery";
import type { AppState, AuditFinding, Currency, ISODate, RecoveryRecord } from "./types";

type Findings = Record<string, { findings: AuditFinding[] } | undefined>;
export interface Money { currency: Currency; amount: string }
export interface WorkedMessage { id: string; title: string; message: string; back: Money }
export interface VendorMemory {
  /** Per check: how many of this vendor's bills it has flagged. Dismissed findings are left out. */
  flagged: { ruleId: string; bills: number }[];
  back: Money[];
  /** Median days from your message to their first answer. Null until a case has both. */
  reply: { days: number; cases: number } | null;
  /** Messages you sent on cases where money then came back, newest first. */
  worked: WorkedMessage[];
}

const ANSWERS = new Set(["vendor_response", "counter_offer", "credit_issued"]);

function totals(cases: RecoveryRecord[]): Money[] {
  const by = new Map<Currency, Decimal>();
  for (const r of cases) {
    const got = caseFigures(r).resolved;
    if (got.gt(0)) by.set(r.currency, (by.get(r.currency) ?? D(0)).plus(got));
  }
  return [...by].map(([currency, v]) => ({ currency, amount: v.toFixed(2) }));
}

function replyDays(r: RecoveryRecord): number | null {
  const events = r.events ?? [];
  const sent = events.filter((e) => e.kind === "disputed").map(eventDay).sort()[0];
  if (!sent) return null;
  const answered = events.filter((e) => ANSWERS.has(e.kind)).map(eventDay).filter((d) => d >= sent).sort()[0];
  const a = parseISO(sent), b = answered ? parseISO(answered) : null;
  return a !== null && b !== null ? daysBetween(a, b) : null;
}

/** Bills flagged per check for one vendor, up to and including `until` when given. */
function flaggedBills(state: AppState, audits: Findings, vendorId: string, until?: ISODate): Map<string, number> {
  const out = new Map<string, number>();
  for (const i of state.invoices) {
    if (i.vendorId !== vendorId || i.isCredit || isSimulated(i) || (until && i.date > until)) continue;
    const rules = new Set((audits[i.id]?.findings ?? []).filter((f) => !f.informational && state.decisions[f.id] !== "dismissed").map((f) => f.ruleId));
    for (const rule of rules) out.set(rule, (out.get(rule) ?? 0) + 1);
  }
  return out;
}

export function vendorMemory(state: AppState, audits: Findings, vendorId: string): VendorMemory {
  const cases = state.recovery.filter((r) => r.vendorId === vendorId && r.status !== "dismissed");
  const days = cases.map(replyDays).filter((d): d is number => d !== null);
  const seen = new Set<string>();
  const worked = [...cases]
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    .flatMap((r) => {
      const got = caseFigures(r).resolved;
      // One note sent about several findings is stored on each of their cases: show it once.
      if (!r.sentMessage || got.lte(0) || seen.has(r.sentMessage)) return [];
      seen.add(r.sentMessage);
      return [{ id: r.id, title: r.title, message: r.sentMessage, back: { currency: r.currency, amount: got.toFixed(2) } }];
    })
    .slice(0, 3);
  return {
    flagged: [...flaggedBills(state, audits, vendorId)].map(([ruleId, bills]) => ({ ruleId, bills })).sort((a, b) => b.bills - a.bills),
    back: totals(cases),
    reply: days.length ? { days: Math.round(median(days)), cases: days.length } : null,
    worked,
  };
}

/** Which time this is that the check has flagged this vendor, counting up to this bill's date. */
export function timesFlagged(state: AppState, audits: Findings, vendorId: string, ruleId: string, until: ISODate): number {
  return flaggedBills(state, audits, vendorId, until).get(ruleId) ?? 0;
}

export const ordinal = (n: number): string => `${n}${n % 100 >= 11 && n % 100 <= 13 ? "th" : (["th", "st", "nd", "rd"][n % 10] ?? "th")}`;

/** Days until it is worth chasing: their usual time plus a little, once two cases show it. Null keeps the normal 7 days. */
export function chaseAfterDays(reply: VendorMemory["reply"]): number | null {
  return reply && reply.cases >= 2 ? Math.min(30, Math.max(3, reply.days + 2)) : null;
}

export interface YearCatches { bills: number; problems: number; back: Money[] }

/** Problems found on bills dated in `year`, and money on cases where it last arrived in `year`. */
export function yearCatches(state: AppState, audits: Findings, year: string): YearCatches {
  const bills = state.invoices.filter((i) => i.date.startsWith(year) && !i.isCredit && !isSimulated(i));
  const problems = bills.reduce((n, i) => n + (audits[i.id]?.findings ?? []).filter((f) => !f.informational && state.decisions[f.id] !== "dismissed").length, 0);
  const arrived = state.recovery.filter((r) => {
    if (r.status === "dismissed") return false;
    const days = (r.events ?? []).filter((e) => e.kind === "applied" || e.kind === "received").map(eventDay).sort();
    return (days[days.length - 1] ?? r.updatedAt).startsWith(year);
  });
  return { bills: bills.length, problems, back: totals(arrived) };
}
