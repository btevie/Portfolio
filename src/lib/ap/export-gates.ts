/**
 * Pre-export control gates. Before a final payment list or dispute pack is made, three kinds of item need the person's explicit
 * confirmation AND a written reason: a high-value amount, a vendor never paid before, and a held bill the person chose to include
 * anyway. A confirmation is tied to a signature of what was confirmed (kinds, amount in minor units, vendor, what held it), so any later
 * change to the item asks again. Integer minor units only; nothing here reads a clock or the network.
 */
import { fromMinor, toMinor } from "../engine/minor";
import { buildPaymentExport, type ExportRow } from "../pay-run-guard";
import { safeCsvRow } from "../csv-safe";
import { sha256Sync } from "../tamper-log";
import type { ApState, Invoice, ISODate, RecoveryRecord } from "../types";

export type GateKind = "high_value" | "new_vendor" | "rule_override";
export const GATE_LABEL: Record<GateKind, string> = { high_value: "High value", new_vendor: "New vendor", rule_override: "Held bill included anyway" };
/** Whole currency units from which an item is high value when the person has not set their own limit. */
export const DEFAULT_GATE_LIMIT = "10000";
/** A reason shorter than this (after trimming) is a click-through, not a rationale. */
export const MIN_REASON = 8;
export const MAX_REASON = 300;

export interface GateInput {
  /** Key the confirmation is stored under: an invoice id, or `case:<id>` for a dispute pack. */
  ref: string;
  invoice: Pick<Invoice, "id" | "vendorId" | "vendorName" | "number" | "currency">;
  /** What would be paid or claimed, decimal string in the invoice's currency. */
  amount: string;
  /** A held bill the person ticked "include anyway". */
  overridden?: boolean;
  /** Why it was held, so a change in the reasons asks again. */
  heldReasons?: string[];
}
export interface GateItem {
  ref: string; invoiceId: string; vendorName: string; invoiceNumber: string; currency: string;
  kinds: GateKind[]; amountMinor: string; sig: string;
  confirmed: boolean; reason?: string; on?: ISODate;
}

const limitMinor = (ap: ApState | undefined, currency: string): bigint => toMinor(ap?.gateLimits?.[currency] ?? DEFAULT_GATE_LIMIT, currency);

/** True when the vendor has no paid, non-voided bill other than the one in question. */
export const isNewVendor = (invoices: readonly Invoice[], vendorId: string, exceptId: string): boolean =>
  !invoices.some((i) => i.id !== exceptId && i.vendorId === vendorId && !i.isCredit && !i.voided && i.paymentStatus === "paid");

/** The gate on one item, or null when it needs none. */
export function gateFor(g: GateInput, invoices: readonly Invoice[], ap: ApState | undefined): GateItem | null {
  const cur = g.invoice.currency, minor = toMinor(g.amount, cur);
  if (minor <= BigInt(0)) return null;
  const kinds: GateKind[] = [];
  if (minor >= limitMinor(ap, cur)) kinds.push("high_value");
  if (isNewVendor(invoices, g.invoice.vendorId, g.invoice.id)) kinds.push("new_vendor");
  if (g.overridden) kinds.push("rule_override");
  if (!kinds.length) return null;
  const sig = sha256Sync([g.ref, kinds.join("+"), cur, minor.toString(), g.invoice.vendorId, ...(g.heldReasons ?? []).slice().sort()].join("\u0001"));
  const ok = ap?.gateOk?.[g.ref];
  const confirmed = ok?.sig === sig && ok.reason.trim().length >= MIN_REASON;
  return { ref: g.ref, invoiceId: g.invoice.id, vendorName: g.invoice.vendorName, invoiceNumber: g.invoice.number, currency: cur, kinds, amountMinor: minor.toString(), sig, confirmed, ...(confirmed ? { reason: ok!.reason, on: ok!.on } : {}) };
}

export const evaluateGates = (inputs: readonly GateInput[], invoices: readonly Invoice[], ap: ApState | undefined): GateItem[] =>
  inputs.map((g) => gateFor(g, invoices, ap)).filter((x): x is GateItem => x !== null);

export type ConfirmResult = { ok: true; ap: ApState } | { ok: false; error: string };

/** Records the confirmation and the reason for exactly this gate. The reason is trimmed and must say something. */
export function confirmGate(ap: ApState | undefined, gate: Pick<GateItem, "ref" | "sig">, reason: string, on: ISODate): ConfirmResult {
  const r = reason.trim().replace(/\s+/g, " ");
  if (r.length < MIN_REASON) return { ok: false, error: `Say why this is fine, in at least ${MIN_REASON} characters.` };
  if (r.length > MAX_REASON) return { ok: false, error: `Keep the reason under ${MAX_REASON} characters.` };
  return { ok: true, ap: { ...ap, gateOk: { ...ap?.gateOk, [gate.ref]: { sig: gate.sig, reason: r, on } } } };
}

export const GATE_LOG_HEADER = ["vendor", "invoice_number", "currency", "amount_minor", "amount", "gates", "reason", "confirmed_on"];

/** One line per confirmed gate: what was approved, in exact minor units, and why. Ships next to the payment list. */
export const gateLogCsv = (items: readonly GateItem[]): string =>
  [safeCsvRow(GATE_LOG_HEADER), ...items.map((g) => safeCsvRow([g.vendorName, g.invoiceNumber, g.currency, g.amountMinor, fromMinor(BigInt(g.amountMinor), g.currency), g.kinds.join("|"), g.reason ?? "", g.on ?? ""]))].join("\n");

export type GatedExport =
  | { ok: true; csv: string; included: number; overridden: number; blocked: ExportRow[]; gates: GateItem[]; gateLog: string }
  | { ok: false; pending: GateItem[] };

/**
 * The payment list, only when every item that would be in it and carries a gate has been confirmed with a reason. Items left out for
 * being held need no gate. Nothing is generated while any gate is open.
 */
export function gatedPaymentExport(rows: ExportRow[], overrides: ReadonlySet<string>, invoices: readonly Invoice[], ap: ApState | undefined): GatedExport {
  const inList = rows.filter((r) => !r.hold || overrides.has(r.invoice.id));
  const gates = evaluateGates(inList.map((r) => ({ ref: r.invoice.id, invoice: r.invoice as Invoice, amount: r.amount, overridden: !!r.hold, heldReasons: r.hold?.reasons })), invoices, ap);
  const pending = gates.filter((g) => !g.confirmed);
  if (pending.length) return { ok: false, pending };
  const out = buildPaymentExport(rows, overrides);
  return { ok: true, csv: out.csv, included: out.included, overridden: out.overridden, blocked: out.blocked, gates, gateLog: gateLogCsv(gates) };
}

/** The gate for a dispute pack: the unrecovered amount of the case, against the invoice it is about. Null when the case has no bill to judge by. */
export function disputeGate(rec: Pick<RecoveryRecord, "id" | "invoiceId" | "amount" | "currency">, outstanding: string, invoices: readonly Invoice[], ap: ApState | undefined): GateItem | null {
  const inv = invoices.find((i) => i.id === rec.invoiceId);
  return inv ? gateFor({ ref: `case:${rec.id}`, invoice: { ...inv, currency: rec.currency }, amount: outstanding }, invoices, ap) : null;
}
