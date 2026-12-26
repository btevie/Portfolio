/** The specialists. Each wraps checks Overbill already has; none of them sends, pays or changes anything. */
import { driftScan, isDriftHeld } from "../ap/payee-drift";
import { timingFlag, timingHeld } from "../ap/pre-payment";
import { holdOf } from "../audit/reconcile-gate";
import { auditAll, auditFast, invoiceExposure, isOpen } from "../data/selectors";
import { draftNote, vendorRequest } from "../dispute";
import { verifyInvoiceIntegrity } from "../invoice-integrity";
import type { AppState, AuditFinding, Invoice } from "../types";
import type { Agent } from "./runtime";

export interface BillJob { state: AppState; invoice: Invoice }
export interface Audited { findings: AuditFinding[] }
export interface DraftJob extends BillJob { findings: AuditFinding[] }

export const intake: Agent<BillJob, { sealed: boolean }> = {
  name: "Intake",
  run: ({ invoice }) => {
    if (verifyInvoiceIntegrity(invoice) === false) throw new Error("the saved bill no longer matches its seal");
    return { sealed: verifyInvoiceIntegrity(invoice) === true };
  },
  check: (o) => typeof o.sealed === "boolean",
};

export const verifier: Agent<BillJob, { held: string[] }> = {
  name: "Verifier",
  run: ({ invoice }) => ({ held: holdOf(invoice)?.fields.map((f) => f.label) ?? [] }),
  check: (o) => Array.isArray(o.held),
};

const open = (state: AppState, invoice: Invoice, findings: AuditFinding[] | undefined): Audited => {
  if (!findings) throw new Error("no result for this bill");
  return { findings: findings.filter((f) => isOpen(state, f)) };
};

export const auditor: Agent<BillJob, Audited> = {
  name: "Auditor",
  run: ({ state, invoice }) => open(state, invoice, auditAll(state)[invoice.id]?.findings),
  /** Exact-cent rules only, without the statistics. Its result can raise a flag but never clears a bill. */
  fallback: ({ state, invoice }) => open(state, invoice, auditFast(state, [invoice.id])[invoice.id]?.findings),
  check: (o) => Array.isArray(o.findings),
};

export const paymentGuard: Agent<BillJob, { holds: string[] }> = {
  name: "Payment guard",
  run: ({ state, invoice }) => {
    if (invoice.paymentStatus === "paid") return { holds: [] };
    const holds: string[] = [];
    const drift = driftScan(state.invoices, state.vendors, state.ap, (i) => i.id === invoice.id)[invoice.id];
    if (drift && isDriftHeld(drift)) holds.push(drift.headline);
    const rush = timingFlag(invoice, state.ap);
    if (rush && timingHeld(rush)) holds.push(rush.headline);
    return { holds };
  },
  check: (o) => Array.isArray(o.holds),
};

export const drafter: Agent<DraftJob, { draft: string }> = {
  name: "Drafter",
  run: ({ state, invoice, findings }) => ({ draft: draftNote(invoice, findings, state.decisions, state.user?.name ?? "") }),
  fallback: ({ invoice, findings }) => ({ draft: [`Subject: Query on invoice ${invoice.number}`, "", "Please check these points before I pay:", ...findings.map((f, i) => `${i + 1}. ${vendorRequest(f, invoice)}`)].join("\n") }),
  check: (o, { invoice }) => typeof o.draft === "string" && o.draft.includes(invoice.number),
};

/** The second pair of eyes: it re-derives the limits instead of trusting what the others reported. */
export const reviewer: Agent<DraftJob, { problems: string[] }> = {
  name: "Reviewer",
  run: ({ invoice, findings }) => {
    const problems: string[] = [];
    const risk = invoiceExposure(findings, invoice.total);
    if (holdOf(invoice) && risk.gt(0)) problems.push("money is claimed on figures nobody has verified");
    if (risk.gt(Math.abs(Number(invoice.total)))) problems.push("the amount in question is more than the bill");
    if (findings.some((f) => f.invoiceId !== invoice.id)) problems.push("a finding belongs to another bill");
    return { problems };
  },
  check: (o) => Array.isArray(o.problems),
};
