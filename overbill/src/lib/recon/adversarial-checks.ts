/**
 * Review-only hints against a payee being swapped or a charge slipping back in. Nothing here changes a bill, an amount or a hold:
 * each result is a row in the reconciliation list for a person to check or dismiss. Money is compared in integer minor units.
 */
import { lookalikeVendors, type LookalikeKind } from "../ap/lookalike-vendor";
import { DEFAULT_GATE_LIMIT } from "../ap/export-gates";
import { readPayDetails } from "../ap/payee-drift";
import { normalizeInvoiceNumber } from "../audit/normalize";
import { allCreditPositions } from "../credits";
import { fromMinor, toMinor } from "../engine/minor";
import { EARLIER } from "../extraction/carry-forward";
import { findIbans, isKnownIbanCountry, isValidIban, normalizeIban } from "../iban-guard";
import { realBills } from "../parity/bills";
import { inferCadence } from "../pro/cadence";
import { caseFigures } from "../recovery";
import { mixedScriptWords } from "../../security/text-guard";
import type { AppState, Invoice, ISODate } from "../types";
import { billsByVendor, dayDiff, make, money, type ReconFinding } from "./common";
import { disputeWindows } from "./guards";
import type { Statement } from "./reconcile";

/** Days an unused credit note waits before it is worth raising, and before it is urgent. */
export const CREDIT_AGING_DAYS = 30, CREDIT_STALE_DAYS = 60;
/** "Just under" the approval limit means at least this share of it. */
export const NEAR_LIMIT_PCT = 95;
/** Two bills this close together, each at least this share of the limit, that only together reach it. */
export const SPLIT_DAYS = 14, SPLIT_PCT = 40;
/** A bill is off cycle when it follows the last one in less than this share of the vendor's usual gap. */
export const OFF_CYCLE_PCT = 40;

type State = Pick<AppState, "invoices" | "recovery"> & Partial<Pick<AppState, "vendors" | "credits" | "ap">>;
const ZERO = BigInt(0), HUNDRED = BigInt(100);
const mask = (iban: string) => `${iban.slice(0, 4)}…${iban.slice(-4)}`;
const open = (b: Invoice) => b.paymentStatus !== "paid";
const newest = (list: Invoice[]) => [...list].sort((a, b) => a.date.localeCompare(b.date) || a.createdAt - b.createdAt).at(-1);

/* ───────────── look-alike vendors ───────────── */
const LOOKALIKE_SEVERITY: Record<LookalikeKind, "low" | "medium" | "high"> = { homoglyph: "high", hidden_characters: "high", near_name: "medium", suffix_swap: "low" };

export function lookalikeFindings(state: State, statements: Statement[]): ReconFinding[] {
  const bills = realBills(state.invoices);
  const used = (state.vendors ?? []).filter((v) => bills.some((b) => b.vendorId === v.id));
  const out: ReconFinding[] = lookalikeVendors(used).flatMap((hit) => {
    const bill = newest(bills.filter((b) => b.vendorId === hit.vendorId || b.vendorId === hit.otherId));
    if (!bill) return [];
    return [make(bill, { key: `${hit.kind}:${hit.vendorId}:${hit.otherId ?? ""}`, kind: "vendor_lookalike", severity: LOOKALIKE_SEVERITY[hit.kind],
      title: "Two vendor names could be mistaken for each other", detail: hit.text, expected: "One clearly spelled name per company", actual: bill.vendorName, amount: "0.00",
      evidence: [hit.text, `Latest bill: ${bill.number} from ${bill.vendorName}, ${bill.date}`], uncertainty: "They can be two real companies, or one company under two legal forms. Confirm with contact details you already hold." })];
  });
  for (const s of statements) for (const l of s.lines) {
    const words = mixedScriptWords(`${l.ref} ${l.description}`);
    if (!words.length) continue;
    const vendorName = used.find((v) => v.id === s.vendorId)?.name ?? "";
    out.push(make(null, { key: `row:${s.vendorId}:${l.date}:${l.amount}:${words[0].slice(0, 30)}`, vendorId: s.vendorId, vendorName, date: l.date, currency: s.currency, kind: "vendor_lookalike", severity: "high",
      title: "A statement row mixes look-alike letters", detail: `"${words.join('", "')}" mixes Latin letters with Cyrillic or Greek ones that look the same.`, expected: "One alphabet per word", actual: l.description.slice(0, 80), amount: "0.00",
      evidence: [`Statement "${s.label}": ${l.date}, ${l.description}`], uncertainty: "A copy and paste from another document can introduce such letters." }));
  }
  return out;
}

/* ───────────── remittance drift on statements ───────────── */
/** Valid IBANs in free text. The finder can swallow a following word, so the longest valid start of each candidate is taken. */
function ibansIn(text: string): string[] {
  return findIbans(text).flatMap((c) => { for (let n = c.length; n >= 15; n--) { const head = c.slice(0, n); if (isKnownIbanCountry(head) && isValidIban(head)) return [head]; } return []; });
}

/** An account printed on a statement row that is neither on any of the vendor's bills nor the one you confirmed. */
export function statementRemittanceFindings(state: State, statements: Statement[]): ReconFinding[] {
  const out: ReconFinding[] = [], bills = realBills(state.invoices);
  for (const s of statements) {
    const mine = bills.filter((b) => b.vendorId === s.vendorId);
    const confirmed = state.ap?.payeeBaselines?.[s.vendorId]?.iban;
    const known = new Set([...mine.map((b) => readPayDetails(b).iban), confirmed].filter((x): x is string => !!x).map(normalizeIban));
    if (!known.size) continue;
    for (const l of s.lines) for (const iban of ibansIn(`${l.ref} ${l.description}`)) {
      if (known.has(iban)) continue;
      out.push(make(null, { key: `${s.vendorId}:${iban}`, vendorId: s.vendorId, vendorName: mine[0]?.vendorName ?? "", date: l.date, currency: s.currency, kind: "remit_drift", severity: "high",
        title: "A statement asks for payment to a different account", detail: `The row dated ${l.date} shows ${mask(iban)}, which is not on any of this vendor's bills.`,
        expected: [...known].map(mask).join(" or "), actual: mask(iban), amount: "0.00", evidence: [`Statement "${s.label}", row dated ${l.date}: account ${mask(iban)}`],
        uncertainty: "Vendors do change banks, and a statement may list a second account. Check by phone on a number you already had." }));
    }
  }
  return out;
}

/* ───────────── approval limit and billing rhythm ───────────── */
export function thresholdFindings(state: State): ReconFinding[] {
  const out: ReconFinding[] = [], bills = realBills(state.invoices);
  const inSplit = new Set<string>(), byVendor = billsByVendor(state.invoices);
  const limitOf = (cur: string) => toMinor(state.ap?.gateLimits?.[cur] ?? DEFAULT_GATE_LIMIT, cur);
  const near = (b: Invoice) => { const l = limitOf(b.currency), t = toMinor(b.total, b.currency); return l > ZERO && t < l && t * HUNDRED >= l * BigInt(SPLIT_PCT); };
  for (const b of [...bills].sort((a, c) => c.date.localeCompare(a.date) || c.createdAt - a.createdAt)) {
    if (!open(b) || inSplit.has(b.id) || !near(b)) continue;
    const limit = limitOf(b.currency), cur = b.currency, total = toMinor(b.total, cur), m = (n: bigint) => money(fromMinor(n, cur), cur);
    const group = byVendor.get(`${b.vendorId}|${cur}`)!.filter((x) => near(x) && x.date <= b.date && dayDiff(x.date, b.date) <= SPLIT_DAYS && x.id !== b.id && (!normalizeInvoiceNumber(b.number) || normalizeInvoiceNumber(x.number) !== normalizeInvoiceNumber(b.number)));
    const sum = group.reduce((a, x) => a + toMinor(x.total, cur), total);
    if (group.length && sum >= limit) {
      for (const x of group) inSplit.add(x.id);
      out.push(make(b, { key: `${b.id}:split`, kind: "approval_threshold", severity: "medium", title: "Bills that stay under your approval limit only when apart",
        detail: `${group.length + 1} bills within ${SPLIT_DAYS} days are each under ${m(limit)} and together come to ${m(sum)}.`, expected: `One approval for ${m(sum)}`, actual: `${group.length + 1} separate bills`, amount: "0.00",
        evidence: [...group, b].map((x) => `${x.number}, ${x.date}: ${m(toMinor(x.total, cur))}`), uncertainty: "Separate orders or deliveries can look like this." }));
    } else if (total * HUNDRED >= limit * BigInt(NEAR_LIMIT_PCT)) {
      out.push(make(b, { key: `${b.id}:near`, kind: "approval_threshold", severity: "low", title: `Just under your approval limit: ${b.number}`,
        detail: `${m(total)} is within ${100 - NEAR_LIMIT_PCT}% of the ${m(limit)} at which a bill needs a second look.`, expected: "A total set by what was delivered", actual: m(total), amount: "0.00",
        evidence: [`Approval limit: ${m(limit)}`], uncertainty: "An ordinary price can land here by chance." }));
    }
  }
  return out;
}

export function offCycleFindings(state: State): ReconFinding[] {
  const out: ReconFinding[] = [];
  for (const mine of billsByVendor(state.invoices).values()) for (const b of mine) {
    if (!open(b)) continue;
    const earlier = mine.filter((x) => x.date < b.date);
    const fit = inferCadence(earlier.map((x) => x.date)), last = newest(earlier);
    if (!fit || !last || fit.typicalDays < 25) continue;
    const gap = dayDiff(last.date, b.date);
    // An identical total is the duplicate rule's to report.
    if (gap * 100 >= fit.typicalDays * OFF_CYCLE_PCT || toMinor(last.total, b.currency) === toMinor(b.total, b.currency)) continue;
    out.push(make(b, { key: b.id, kind: "off_cycle", severity: "low", title: `An extra bill between the usual ones: ${b.number}`,
      detail: `${b.vendorName} bills ${fit.label}. This one came ${gap} day${gap === 1 ? "" : "s"} after ${last.number}.`, expected: `About ${fit.typicalDays} days between bills`, actual: `${gap} days`, amount: "0.00",
      evidence: [`${last.number}, ${last.date}`, `${b.number}, ${b.date}`], uncertainty: "A one-off order, a setup charge or a second contract would explain it." }));
  }
  return out;
}

/* ───────────── credit notes left unused ───────────── */
const refKey = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, "");

export function creditAgingFindings(state: State, today: ISODate): ReconFinding[] {
  const onCases = new Set(state.recovery.flatMap((r) => (r.events ?? []).filter((e) => (e.kind === "applied" || e.kind === "received") && e.reference).map((e) => `${r.vendorId}|${refKey(e.reference!)}`)));
  return allCreditPositions({ invoices: state.invoices, credits: state.credits ?? [] }).flatMap((p) => {
    const c = p.credit, age = dayDiff(c.date, today);
    if (p.status === "settled" || c.voided || c.extraction === "mock" || age < CREDIT_AGING_DAYS || p.remaining.lte(0) || onCases.has(`${c.vendorId}|${refKey(c.number)}`)) return [];
    const left = money(p.remaining.toFixed(2), c.currency);
    return [make(c, { key: c.id, kind: "credit_aging", severity: age >= CREDIT_STALE_DAYS ? "high" : "medium", title: `Credit note unused for ${age} days: ${c.number}`,
      detail: `${left} from ${c.vendorName} has not been confirmed as taken off a bill or refunded.`, expected: "Applied or refunded", actual: `${left} still open`, amount: p.remaining.toFixed(2),
      evidence: [`Credit note ${c.number}, ${c.date}`, p.related ? `Linked to bill ${p.related.number}` : "Not linked to a bill"], uncertainty: "The vendor may have applied it on a statement you have not saved." })];
  });
}

/* ───────────── disputed money billed again ───────────── */
const ARREARS = /\b(arrears|outstanding|unpaid|overdue\s+(?:balance|amount)|achterstallig\w*|openstaand\w*)\b/i;
const carried = (s: string) => EARLIER.test(s) || ARREARS.test(s);
const names = (text: string, number: string) => number.replace(/[^A-Za-z0-9]/g, "").length >= 4 && new RegExp(`(?<![A-Za-z0-9])${number.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![A-Za-z0-9])`, "i").test(text);

/** A disputed amount that comes back on a later statement or bill, carried forward or under the disputed bill's number. */
export function rebillFindings(state: State, statements: Statement[]): ReconFinding[] {
  const out: ReconFinding[] = [], bills = realBills(state.invoices);
  for (const w of disputeWindows(state.recovery)) {
    const r = state.recovery.find((x) => x.id === w.caseId)!;
    const bill = state.invoices.find((i) => i.id === w.invoiceId), number = bill?.number ?? "";
    const claimed = toMinor(caseFigures(r).claimed.toFixed(8), r.currency);
    if (claimed <= ZERO) continue;
    const m = money(fromMinor(claimed, r.currency), r.currency), seen = new Set<string>();
    const raise = (date: ISODate, where: string, text: string, invoiceId?: string) => {
      const key = `${r.id}:${date}:${invoiceId ?? "row"}`;
      if (seen.has(key)) return; // overlapping statements show one row twice
      seen.add(key);
      out.push(make(null, { key, vendorId: r.vendorId, vendorName: r.vendorName, date, currency: r.currency, kind: "disputed_rebill", severity: "high",
        title: "Disputed money is being billed again", detail: `${where} brings back ${m} you disputed on ${w.start}${number ? ` (bill ${number})` : ""}.`, expected: "Held out until the dispute is settled", actual: text.slice(0, 120), amount: fromMinor(claimed, r.currency),
        evidence: [`Dispute: ${r.title}`, `${where}: ${text.slice(0, 120)}`], uncertainty: "A statement may simply restate the open balance without asking for it twice. Check before paying." }));
      if (invoiceId) out[out.length - 1].invoiceId = invoiceId;
    };
    // The same amount, or for a case still open the same bill number, together with carry-over wording.
    const back = (amount: bigint, text: string) => (amount === claimed && (carried(text) || names(text, number))) || (!w.end && carried(text) && names(text, number));
    for (const s of statements) {
      if (s.vendorId !== r.vendorId || s.currency !== r.currency) continue;
      for (const l of s.lines) {
        const text = `${l.ref} ${l.description}`;
        if (l.kind !== "charge" || l.date <= w.start || l.date === bill?.date || !back(toMinor(l.amount, s.currency), text)) continue;
        raise(l.date, `Statement "${s.label}"`, text.trim());
      }
    }
    for (const b of bills) {
      if (b.vendorId !== r.vendorId || b.currency !== r.currency || b.id === bill?.id || b.date <= w.start) continue;
      const line = b.lineItems.find((l) => back(toMinor(l.total, b.currency), l.description));
      if (line) raise(b.date, `Bill ${b.number}`, line.description, b.id);
    }
  }
  return out;
}

export function adversarialChecks(state: State, statements: Statement[], today: ISODate): ReconFinding[] {
  return [...lookalikeFindings(state, statements), ...statementRemittanceFindings(state, statements), ...thresholdFindings(state), ...offCycleFindings(state), ...creditAgingFindings(state, today), ...rebillFindings(state, statements)];
}
