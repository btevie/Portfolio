/**
 * Audit receipt: a SHA-256 digest of everything an audit result depends on and produces, in exact minor units, so the same books and the
 * same ruleset always give the same digest and any change to an amount, a finding, a case or a credit changes it. It is computed on this
 * device (WebCrypto) and contains no names or text: only ids, dates, enums and integers. A digest shows the data was not changed since;
 * it does not prove who made it or when.
 */
import { canonicalize } from "./canonical-json";
import { timingSafeEqualStrings } from "./crypto/constant-time";
import type { Audits } from "./data/selectors";
import { toMinor } from "./engine/minor";
import { RULESET_VERSION } from "./export-pack";
import { caseFigures } from "./recovery";
import { allCreditPositions } from "./credits";
import { sha256Canonical } from "./tamper-log";
import type { AppState, Invoice } from "./types";

export const RECEIPT_SCHEMA = 1;
export type DigestSection = "invoices" | "findings" | "recovery" | "credits";
const SECTIONS: DigestSection[] = ["invoices", "findings", "recovery", "credits"];

const byId = <T extends { id: string }>(xs: T[]): T[] => xs.slice().sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
const minor = (v: string | undefined, cur: string): string => toMinor(v ?? "0", cur).toString();

const invoiceBasis = (i: Invoice) => ({
  id: i.id, vendorId: i.vendorId, date: i.date, dueDate: i.dueDate, currency: i.currency, status: i.paymentStatus,
  credit: !!i.isCredit, voided: i.voided ? { on: i.voided.on, by: i.voided.supersededBy ?? null } : null,
  subtotal: minor(i.subtotal, i.currency), discounts: minor(i.discounts, i.currency), fees: minor(i.fees, i.currency), tax: minor(i.taxAmount, i.currency), total: minor(i.total, i.currency), paid: minor(i.paidAmount, i.currency),
  lines: i.lineItems.map((l) => ({ id: l.id, kind: l.kind, qty: l.quantity, unit: l.unitPrice, total: minor(l.total, i.currency) })),
});

/** The exact data the digest covers, per section. Exposed so a failed check can show which section moved. */
export function digestBasis(state: AppState, audits: Audits): Record<DigestSection, unknown> {
  const cur = new Map(state.invoices.map((i) => [i.id, i.currency]));
  return {
    invoices: byId(state.invoices).map(invoiceBasis),
    findings: state.invoices.flatMap((i) => (audits[i.id]?.findings ?? []).map((f) => ({ id: f.id, invoiceId: i.id, rule: f.ruleId, severity: f.severity, informational: !!f.informational, atRisk: minor(f.amountAtRisk, i.currency), decision: state.decisions[f.id] ?? "open" }))).sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)),
    recovery: byId(state.recovery).map((r) => {
      const f = caseFigures(r), c = r.currency, m = (d: { toFixed: (n: number) => string }) => toMinor(d.toFixed(8), c).toString();
      return { id: r.id, invoiceId: r.invoiceId ?? null, status: r.status, currency: c, claimed: m(f.claimed), promised: f.promised ? m(f.promised) : null, applied: m(f.applied), received: m(f.received), outstanding: m(f.outstanding) };
    }),
    credits: allCreditPositions(state).map((p) => ({ id: p.credit.id, status: p.status, currency: cur.get(p.credit.id) ?? p.credit.currency, total: toMinor(p.total.toFixed(8), p.credit.currency).toString(), settled: toMinor(p.settled.toFixed(8), p.credit.currency).toString(), remaining: toMinor(p.remaining.toFixed(8), p.credit.currency).toString(), related: p.related?.id ?? null, events: p.live.map((e) => ({ id: e.id, kind: e.kind, amount: minor(e.amount, p.credit.currency), invoiceId: e.invoiceId ?? null })) })).sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)),
  };
}

export interface AuditReceipt {
  kind: "overbill-audit-receipt"; schema: number; rulesetVersion: string;
  /** SHA-256 (hex) over the canonical JSON of the whole basis plus the ruleset version. Does not depend on when it was made. */
  digest: string;
  sections: Record<DigestSection, string>;
  counts: { invoices: number; findings: number; recovery: number; credits: number };
  generatedAt: string;
  note: string;
}

export async function buildAuditReceipt(state: AppState, audits: Audits, now = new Date()): Promise<AuditReceipt> {
  const basis = digestBasis(state, audits);
  const sections = Object.fromEntries(await Promise.all(SECTIONS.map(async (s) => [s, await sha256Canonical(basis[s])]))) as Record<DigestSection, string>;
  const digest = await sha256Canonical({ schema: RECEIPT_SCHEMA, ruleset: RULESET_VERSION, sections });
  const n = (s: DigestSection) => (basis[s] as unknown[]).length;
  return { kind: "overbill-audit-receipt", schema: RECEIPT_SCHEMA, rulesetVersion: RULESET_VERSION, digest, sections, counts: { invoices: n("invoices"), findings: n("findings"), recovery: n("recovery"), credits: n("credits") }, generatedAt: now.toISOString(),
    note: "The digest covers amounts in exact minor units, findings, cases and credits, and no names or text. It shows the books are unchanged since; it does not prove who made it or when." };
}

export type ReceiptCheck = { ok: true } | { ok: false; reason: "not_a_receipt" | "ruleset_changed" | "changed"; sections: DigestSection[] };

/** Recomputes the receipt for the current books and compares in constant time. `sections` names what moved. */
export async function verifyAuditReceipt(state: AppState, audits: Audits, receipt: unknown): Promise<ReceiptCheck> {
  const r = receipt as Partial<AuditReceipt> | null;
  if (!r || r.kind !== "overbill-audit-receipt" || r.schema !== RECEIPT_SCHEMA || typeof r.digest !== "string" || !r.sections || typeof r.sections !== "object") return { ok: false, reason: "not_a_receipt", sections: [] };
  const now = await buildAuditReceipt(state, audits);
  const moved = SECTIONS.filter((s) => typeof r.sections![s] !== "string" || !timingSafeEqualStrings(now.sections[s], r.sections![s]));
  if (r.rulesetVersion !== RULESET_VERSION) return { ok: false, reason: "ruleset_changed", sections: moved };
  return moved.length || !timingSafeEqualStrings(now.digest, r.digest) ? { ok: false, reason: "changed", sections: moved } : { ok: true };
}

/** The receipt as a file, canonical so two exports of the same books are byte-identical apart from `generatedAt`. */
export const receiptJson = (r: AuditReceipt): string => JSON.stringify(JSON.parse(canonicalize(r)), null, 2);
