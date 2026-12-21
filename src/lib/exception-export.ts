/**
 * Exception-queue export: disputed items, short-pay offsets and unapplied credits in one file for whoever works the queue. Every money
 * cell is an integer in the currency's minor unit with its decimal form beside it, and every row carries a stable reason code. Totals are
 * per exception type and per currency; currencies are never added together. Nothing here changes any record.
 */
import { safeCsvRow } from "./csv-safe";
import { creditsToResolve, type CreditStatus } from "./credits";
import { fromMinor, toMinor } from "./engine/minor";
import { sha256Hex } from "./export-pack";
import { caseFigures } from "./recovery";
import { redactForShare } from "../security/share-redact";
import type { ShortPay } from "./short-pay";
import type { AppState, RecoveryStatus } from "./types";

export type ExceptionType = "disputed" | "short_pay_offset" | "unapplied_credit";
export type ReasonCode =
  | "DISPUTE_FLAGGED" | "DISPUTE_OPEN" | "DISPUTE_VENDOR_RESPONDED" | "DISPUTE_CREDIT_PROMISED"
  | "SHORT_PAY_OFFSET" | "SHORT_PAY_CREDIT_LEFT"
  | "CREDIT_UNMATCHED" | "CREDIT_AWAITING" | "CREDIT_PARTIAL";

export const REASON_TEXT: Record<ReasonCode, string> = {
  DISPUTE_FLAGGED: "Flagged as a possible overcharge, not yet raised with the vendor",
  DISPUTE_OPEN: "Raised with the vendor, no answer yet",
  DISPUTE_VENDOR_RESPONDED: "The vendor replied, not yet settled",
  DISPUTE_CREDIT_PROMISED: "The vendor promised a credit that has not arrived",
  SHORT_PAY_OFFSET: "Paid short by an unresolved credit",
  SHORT_PAY_CREDIT_LEFT: "Credit larger than the bill: the rest is still open with the vendor",
  CREDIT_UNMATCHED: "Credit note not matched to a bill",
  CREDIT_AWAITING: "Credit note matched, not confirmed applied or refunded",
  CREDIT_PARTIAL: "Credit note partly applied or refunded",
};

const DISPUTE_CODE: Partial<Record<RecoveryStatus, ReasonCode>> = { flagged: "DISPUTE_FLAGGED", disputed: "DISPUTE_OPEN", vendor_responded: "DISPUTE_VENDOR_RESPONDED", credit_issued: "DISPUTE_CREDIT_PROMISED" };
const CREDIT_CODE: Partial<Record<CreditStatus, ReasonCode>> = { unmatched: "CREDIT_UNMATCHED", awaiting: "CREDIT_AWAITING", partial: "CREDIT_PARTIAL" };

export const EXCEPTION_HEADER = ["exception_type", "reason_code", "reason", "vendor", "invoice_number", "reference", "currency", "amount_minor", "amount", "open_minor", "open", "invoice_total_minor", "net_paid_minor", "status", "as_of"];

export interface ExceptionRow {
  type: ExceptionType; code: ReasonCode; vendor: string; invoiceNumber: string; reference: string; currency: string;
  /** The amount the exception is about: claimed, offset, or credit value. Integer minor units. */
  amountMinor: bigint;
  /** What is still open with the vendor. Integer minor units. */
  openMinor: bigint;
  invoiceTotalMinor?: bigint; netPaidMinor?: bigint;
  status: string;
}
export interface ExceptionTotal { type: ExceptionType; currency: string; count: number; amountMinor: string; openMinor: string }

const minorOf = (d: { toFixed: (n: number) => string }, currency: string): bigint => toMinor(d.toFixed(8), currency);

/** The rows, in a fixed order (short-pays are the ones kept on file, plus any passed in): disputes, short-pays, credits, each by vendor then reference. Closed or dismissed cases are not exceptions. */
export function exceptionRows(state: AppState, extraShortPays: readonly ShortPay[] = []): ExceptionRow[] {
  const shortPays = [...Object.values(state.ap?.shortPays ?? {}).filter((s) => !extraShortPays.some((e) => e.invoiceId === s.invoiceId)), ...extraShortPays];
  const invNo = new Map(state.invoices.map((i) => [i.id, i.number]));
  const rows: ExceptionRow[] = [];
  for (const r of state.recovery) {
    const code = DISPUTE_CODE[r.status];
    if (!code) continue;
    const f = caseFigures(r);
    rows.push({ type: "disputed", code, vendor: r.vendorName, invoiceNumber: (r.invoiceId && invNo.get(r.invoiceId)) || "", reference: r.id, currency: r.currency, amountMinor: minorOf(f.promised ?? f.claimed, r.currency), openMinor: minorOf(f.outstanding, r.currency), status: r.status });
  }
  for (const s of shortPays) {
    const inv = state.invoices.find((i) => i.id === s.invoiceId);
    const offset = BigInt(s.creditTotal), left = BigInt(s.creditLeft);
    const base = { vendor: inv?.vendorName ?? "", invoiceNumber: s.invoiceNumber, currency: s.currency, invoiceTotalMinor: BigInt(s.invoiceTotal), netPaidMinor: BigInt(s.netPaid) };
    rows.push({ ...base, type: "short_pay_offset", code: "SHORT_PAY_OFFSET", reference: s.credits.map((c) => c.ref).join(" + "), amountMinor: offset, openMinor: offset, status: "offset_pending_credit_note" });
    if (left > BigInt(0)) rows.push({ ...base, type: "short_pay_offset", code: "SHORT_PAY_CREDIT_LEFT", reference: s.credits.map((c) => c.ref).join(" + "), amountMinor: left, openMinor: left, status: "credit_unused" });
  }
  for (const p of creditsToResolve(state)) {
    const code = CREDIT_CODE[p.status];
    if (!code || p.remaining.lte(0)) continue;
    const cur = p.credit.currency;
    rows.push({ type: "unapplied_credit", code, vendor: p.credit.vendorName, invoiceNumber: p.related?.number ?? "", reference: p.credit.number, currency: cur, amountMinor: minorOf(p.total, cur), openMinor: minorOf(p.remaining, cur), status: p.status });
  }
  const order: Record<ExceptionType, number> = { disputed: 0, short_pay_offset: 1, unapplied_credit: 2 };
  return rows.sort((a, b) => order[a.type] - order[b.type] || a.vendor.localeCompare(b.vendor) || a.reference.localeCompare(b.reference) || a.code.localeCompare(b.code));
}

/** Exact totals per type and currency. BigInt addition: no rounding, no mixing of currencies. */
export function exceptionTotals(rows: readonly ExceptionRow[]): ExceptionTotal[] {
  const m = new Map<string, { type: ExceptionType; currency: string; count: number; a: bigint; o: bigint }>();
  for (const r of rows) {
    const k = `${r.type}|${r.currency}`, t = m.get(k) ?? { type: r.type, currency: r.currency, count: 0, a: BigInt(0), o: BigInt(0) };
    t.count++; t.a += r.amountMinor; t.o += r.openMinor; m.set(k, t);
  }
  const order: Record<ExceptionType, number> = { disputed: 0, short_pay_offset: 1, unapplied_credit: 2 };
  return [...m.values()].sort((x, y) => order[x.type] - order[y.type] || x.currency.localeCompare(y.currency)).map((t) => ({ type: t.type, currency: t.currency, count: t.count, amountMinor: t.a.toString(), openMinor: t.o.toString() }));
}

export interface ExceptionExport { csv: string; rows: number; totals: ExceptionTotal[]; redacted: boolean }

/** The exception queue as CSV. `asOf` is written on every row so a file read later says when it was true. `redact` masks names, accounts and emails. */
export function exceptionCsv(state: AppState, asOf: string, opts: { shortPays?: readonly ShortPay[]; redact?: boolean } = {}): ExceptionExport {
  const rows = exceptionRows(state, opts.shortPays);
  const hide = (t: string) => (opts.redact ? redactForShare(t, state) : t);
  const m = (n: bigint | undefined) => (n === undefined ? "" : n.toString()), d = (n: bigint | undefined, c: string) => (n === undefined ? "" : fromMinor(n, c));
  const lines = rows.map((r) => safeCsvRow([r.type, r.code, REASON_TEXT[r.code], hide(r.vendor), opts.redact && r.invoiceNumber ? "********" : r.invoiceNumber, hide(r.reference), r.currency,
    m(r.amountMinor), d(r.amountMinor, r.currency), m(r.openMinor), d(r.openMinor, r.currency), m(r.invoiceTotalMinor), m(r.netPaidMinor), r.status, asOf]));
  return { csv: [safeCsvRow(EXCEPTION_HEADER), ...lines].join("\n") + "\n", rows: rows.length, totals: exceptionTotals(rows), redacted: !!opts.redact };
}

/** The CSV with a small manifest: SHA-256 of the file, the exact totals and the reason-code legend. Does not prove who made it. */
export async function exceptionPack(state: AppState, asOf: string, opts: { shortPays?: readonly ShortPay[]; redact?: boolean } = {}) {
  const out = exceptionCsv(state, asOf, opts);
  const manifest = JSON.stringify({ generatedBy: "Overbill", asOf, file: "overbill-exceptions.csv", rows: out.rows, sha256: await sha256Hex(out.csv), redacted: out.redacted, totals: out.totals, reasonCodes: REASON_TEXT,
    note: "Amounts are integers in the currency's minor unit. Totals are per type and currency, never summed across currencies. The hash shows the CSV was not edited after export." }, null, 2);
  return { ...out, manifest };
}
