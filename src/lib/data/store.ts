"use client";
import { closeSnapshot } from "../ledger/snapshot";
import { saveChain } from "../state-ledger";
import { useSyncExternalStore } from "react";
import type {
  InvoiceLineItem, OutOfPocketPlan, RuleId, TriageEntry, AppState, ContractRate, ExceptionRuleId, FindingDecision, FxPin, Invoice, MedicalBill, MedicalPlan, RecoveryRecord, ProofRef, RecoveryStatus, UserSettings, Vendor,
} from "../types";
import { newId } from "../ids";
import { logEvent } from "../diagnostics";
import { writeViews } from "../saved-views";
import { canDismissCase, canMarkDisputed } from "../bulk";
import { emptyMedical, validateDeadline, validateEobLine, validateMedicalPatch, validatePlan, visitKey, type DeadlineInput } from "../medical-tracking";
import { celebrate } from "../celebrate";
import { play } from "../sound";
import { D, formatMoney } from "../audit/money";
import { applyEvent, caseFigures, MAX_EVENTS, validateEvent, type EventInput } from "../recovery";
import { milestoneFromEvent } from "../audit/evidenceMap";
import { hydrateBig, isKnownRaw, localRepository, needsHydration, onBigDataChanged, type Repository } from "./repository";
import { parseStoredState } from "./validate-state";
import { clearSnapshot, migrate, readSnapshot } from "./snapshot";
import { onSaveStatus, saveBroken } from "./save-status";
import { clearHistory, record, step } from "./history";
import { listRolling, takeRolling } from "./rolling-snapshots";
import { pruneLinks } from "./prune-links";
import { vaultEnabled } from "./vault-session";
import { notify } from "../toast";
import { forgetPins } from "../prefs";
import { applyEdit, carryEdits, validateEdit, validateFx, validatePartial } from "../bill-ops";
import { recordEdits, simulate, type SandboxEdits } from "../sim/what-if";
import { normalizeVendor } from "../audit/normalize";
import { SNOOZE_KEY, validateSnooze } from "../polish";
import { onDownload } from "../download";
import { appendWorkpaper, type WorkpaperInput } from "../ap/workpaper";
import { autoCode, cleanBucket } from "../ap/coding";
import { baselineFromInvoice, checkPayeeDrift, cleanPayDetails } from "../ap/payee-drift";
import { createSeedState, recovery as seedRecovery, createSampleState, type SampleKind } from "./seed";
import { validateDeal } from "../guard/deals";
import { subActions } from "../subs/store";
import { MAX_DEALS } from "../guard/validate";
import type { Deal, Rail } from "../types";
import { addCreditNote, linkCredit, pruneCredits, recordSettlement, reverseSettlement, type CreditResult, type SettlementInput } from "../credits";
import { sealInvoice } from "../invoice-integrity";

const SERVER_STATE: AppState = createSeedState();
let repo: Repository = localRepository;
let state: AppState | null = null;
const listeners = new Set<() => void>();

/** Persistence health, shown to the user so a failed save is never silent. */
export interface PersistStatus { saveFailed: boolean; dropped: number }
const OK_STATUS: PersistStatus = { saveFailed: false, dropped: 0 };
let status: PersistStatus = OK_STATUS;
const statusListeners = new Set<() => void>();
function setStatus(next: PersistStatus) {
  if (next.saveFailed === status.saveFailed && next.dropped === status.dropped) return;
  status = next;
  statusListeners.forEach((l) => l());
}

function current(): AppState {
  if (state === null) {
    const loaded = repo.load();
    state = loaded?.state ?? createSeedState();
    status = { ...status, dropped: loaded?.dropped ?? 0 }; // no notify: read during render
  }
  return state;
}

/**
 * Saving serialises the whole state, which is the slowest thing a click can trigger. So the screen updates at once and the save
 * is batched: many quick changes (typing, ticking boxes, a bulk drop) become one write ~150 ms after the last one. It is
 * flushed immediately when the tab is hidden or closed, before the lock seals, and before the repository is swapped.
 */
const SAVE_DELAY_MS = 150;
let saveTimer: ReturnType<typeof setTimeout> | null = null;
let dirty = false;

export function flushSave() {
  if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
  if (!dirty || state === null) return;
  dirty = false;
  const failed = !repo.save(state);
  if (!failed) saveChain(state); // tamper-evident ledger, refreshed with every successful save
  else logEvent("save", "The browser refused to save (storage full or blocked)");
  setStatus({ ...status, saveFailed: failed || saveBroken() });
}
onSaveStatus(() => { if (saveBroken()) logEvent("save", "A background save failed"); });
onSaveStatus(() => setStatus({ ...status, saveFailed: saveBroken() }));

if (typeof window !== "undefined") {
  window.addEventListener("pagehide", flushSave);
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") flushSave(); });
}

/** The state an offered Undo would replace. Any later change makes that Undo stale: using it would wipe the newer change. */
let undoable: AppState | null = null;
/** Counts erases, so a slow read started before one cannot bring the data back. */
let erases = 0;

function commit(next: AppState) {
  if (undoable) { undoable = null; if (typeof window !== "undefined") window.dispatchEvent(new Event("overbill:undo-stale")); }
  state = next;
  dirty = true;
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => { saveTimer = null; flushSave(); }, SAVE_DELAY_MS);
  listeners.forEach((l) => l());
}

export function usePersistStatus(): PersistStatus {
  return useSyncExternalStore(
    (l) => { statusListeners.add(l); return () => statusListeners.delete(l); },
    () => { current(); return status; },
    () => OK_STATUS,
  );
}

const update = (fn: (s: AppState) => AppState) => commit(fn(current()));
const today = () => {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
};
/** Adds one line to the audit workpaper inside an update. The log only grows: nothing here edits or removes a line. */
const withWork = (s: AppState, e: WorkpaperInput | WorkpaperInput[]): AppState => ({ ...s, ap: { ...s.ap, workpaper: (Array.isArray(e) ? e : [e]).reduce((log, x) => appendWorkpaper(log, x, new Date().toISOString()), s.ap?.workpaper ?? []) } });
const creditCtx = () => ({ id: () => `ce-${newId().slice(0, 12)}`, now: () => new Date().toISOString() });
/** Run a credit-note rule; commit only when it passes. The error text is shown to the user as-is. */
function creditAction(fn: (s: AppState) => CreditResult): { ok: true } | { ok: false; error: string } {
  const r = fn(current());
  if (!r.ok) return r;
  commit(r.state);
  return { ok: true };
}
/** Run a change the person may regret and offer a short "Undo" toast. Undo puts back the exact state from before the change, and only while nothing else has changed since. */
function withUndo(label: string, fn: () => void) {
  const before = current();
  tracked(label, fn);
  const after = current();
  if (after === before) return;
  undoable = after;
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent("overbill:undo", { detail: { label, restore: () => { if (current() === after) undoLast(true); } } }));
}
/** Make a change reversible with undo / redo. Nested calls count as one change, under the outermost name. */
let depth = 0;
function tracked<T>(label: string, fn: () => T): T {
  const before = current();
  depth++;
  try { return fn(); } finally { if (--depth === 0) record(label, before, current()); }
}
function travel(direction: "undo" | "redo", quiet = false) {
  const r = step(current(), direction);
  if (!r.ok) {
    if (!quiet) notify({ message: r.reason === "empty" ? `Nothing to ${direction}` : `Can’t ${direction}: that data has changed since`, tone: "bad" });
    return;
  }
  commit(r.state);
  if (!quiet) notify({ message: `${direction === "undo" ? "Undone" : "Redone"}: ${r.label}`, actionLabel: direction === "undo" ? "Redo" : "Undo", restore: () => travel(direction === "undo" ? "redo" : "undo") });
}
const undoLast = (quiet = false) => travel("undo", quiet);
/** Keep a copy of the data before a bulk or destructive change. Never while the lock is on. */
const keepCopy = (label: string) => { if (typeof window !== "undefined" && !vaultEnabled()) takeRolling(label, JSON.stringify(current())); };
/** Drops whole-visit statement figures that no bill points at any more, so deleting or relabelling bills leaves nothing behind. */
function pruneVisits(s: AppState): AppState {
  if (!s.medicalVisits) return s;
  const used = new Set(Object.values(s.medicalBills ?? {}).map((b) => visitKey(b.visit ?? "")));
  const kept = Object.entries(s.medicalVisits).filter(([k]) => used.has(k));
  return kept.length === Object.keys(s.medicalVisits).length ? s : { ...s, medicalVisits: Object.fromEntries(kept) };
}
function withStatus(i: Invoice, paymentStatus: "paid" | "unpaid"): Invoice {
  const { paidAmount: _p, paidOn: _o, ...rest } = i; void _p; void _o;
  return { ...rest, paymentStatus, ...(paymentStatus === "paid" ? { paidOn: today() } : {}) };
}
const uid = (p: string) => `${p}-${newId().slice(0, 8)}`;

if (typeof window !== "undefined") {
  // Another tab wrote new data: adopt it instead of overwriting it with a stale copy on the next save.
  window.addEventListener("storage", (e) => {
    if (e.key === "overbill:v1" && !isKnownRaw(e.newValue)) {
      if (e.newValue && !parseStoredState(e.newValue)) return; // never adopt a damaged copy
      clearHistory(); state = null; listeners.forEach((l) => l()); }
  });
}

/** Loads data that outgrew localStorage from IndexedDB, then tells the app. Call once, before the app is shown. */
export async function hydrateStore(): Promise<void> {
  const loaded = await hydrateBig();
  clearHistory();
  state = loaded?.state ?? createSeedState();
  status = { ...status, dropped: loaded?.dropped ?? 0 };
  statusListeners.forEach((l) => l());
  listeners.forEach((l) => l());
}

if (typeof window !== "undefined") {
  // Another tab saved big data (kept in IndexedDB): reload it here, unless this tab is still opening or has no big data.
  onBigDataChanged(() => { if (!needsHydration() && window.localStorage.getItem("overbill:big") === "1") void hydrateStore(); });
}

export function useAppState(): AppState {
  return useSyncExternalStore(
    (l) => { listeners.add(l); return () => listeners.delete(l); },
    current,
    () => SERVER_STATE,
  );
}

/** Test/ops hook: replace the persistence backend. */
export function setRepository(r: Repository) { flushSave(); clearHistory(); repo = r; state = null; dirty = false; }

export const actions = {
  undo() { travel("undo"); },
  redo() { travel("redo"); },
  addInvoices(invoices: Invoice[], newVendors: Vendor[] = []) {
    return tracked("Invoices added", () => {
    const ingestedAt = new Date().toISOString();
    const sealed = invoices.map((i) => i.source === "demo" || i.extraction === "mock" ? i : sealInvoice(i, ingestedAt));
    update((s) => ({
      ...s,
      vendors: [...s.vendors, ...newVendors.filter((v) => !s.vendors.some((x) => x.id === v.id))],
      invoices: [...s.invoices, ...sealed],
    }));
    });
  },
  deleteInvoice(id: string) {
    keepCopy("Before deleting an invoice");
    withUndo("Invoice deleted", () => update((s) => {
      const decisions = Object.fromEntries(Object.entries(s.decisions).filter(([findingId]) => !findingId.startsWith(`${id}:`)));
      const recovery = s.recovery.map((r) => r.invoiceId === id ? { ...r, invoiceId: undefined, findingId: undefined } : r);
      const decisionReasons = Object.fromEntries(Object.entries(s.decisionReasons ?? {}).filter(([findingId]) => !findingId.startsWith(`${id}:`)));
      const { [id]: _gone, ...medicalBills } = s.medicalBills ?? {}; void _gone;
      return pruneVisits(pruneCredits({ ...s, invoices: s.invoices.filter((i) => i.id !== id), decisions, decisionReasons, recovery, medicalBills }, creditCtx()));
    }));
  },
  /** Folds one vendor into another after the person confirms they are the same company. Invoices, cases, contract rates and exceptions move across; nothing is deleted except the duplicate vendor record. */
  mergeVendors(keepId: string, dropId: string) {
    keepCopy("Before merging vendors");
    withUndo("Vendors merged", () => update((s) => {
      const keep = s.vendors.find((v) => v.id === keepId), drop = s.vendors.find((v) => v.id === dropId);
      if (!keep || !drop || keepId === dropId) return s;
      return {
        ...s,
        vendors: s.vendors.filter((v) => v.id !== dropId),
        invoices: s.invoices.map((i) => (i.vendorId === dropId ? { ...i, vendorId: keepId, vendorName: keep.name } : i)),
        recovery: s.recovery.map((r) => (r.vendorId === dropId ? { ...r, vendorId: keepId, vendorName: keep.name } : r)),
        contractRates: s.contractRates.map((c) => (c.vendorId === dropId ? { ...c, vendorId: keepId } : c)),
        ...(s.guard?.deals ? { guard: { ...s.guard, deals: s.guard.deals.map((d) => (d.vendorId === dropId ? { ...d, vendorId: keepId, vendorName: keep.name } : d)) } } : {}),
        settings: { ...s.settings, exceptions: s.settings.exceptions.map((e) => (e.vendorId === dropId ? { ...e, vendorId: keepId } : e)) },
      };
    }));
  },
  /** The person's own call on whether a bill is medical. Medical bills get extra checks and are never marked clear to pay automatically. */
  setMedical(id: string, medical: boolean) {
    return tracked("Medical flag changed", () => {
    update((s) => ({ ...s, invoices: s.invoices.map((i) => { if (i.id !== id) return i; const { medical: _m, ...rest } = i; void _m; return medical ? { ...rest, medical: true } : rest; }) }));
    });
  },
  /** The user's own record of whether they paid. "overdue" is derived from the due date, never stored by hand. */
  setPaymentStatus(id: string, paymentStatus: "paid" | "unpaid") {
    withUndo(paymentStatus === "paid" ? "Marked paid" : "Marked unpaid", () => update((s) => ({ ...s, invoices: s.invoices.map((i) => (i.id === id ? withStatus(i, paymentStatus) : i)) })));
  },
  /** `reason` is the user's own note for dismissing or confirming; it is kept with the decision and cleared when the finding is reopened. */
  /** Medical-bill tracking the person records: checks, the insurer statement figure, deadlines. Returns an error message, or null when saved. */
  updateMedical(invoiceId: string, patch: Partial<Omit<MedicalBill, "deadlines">>): string | null {
    return tracked("Medical tracking updated", () => {
    const error = validateMedicalPatch(patch, today());
    if (error) return error;
    update((s) => {
      const before = s.medicalBills?.[invoiceId] ?? emptyMedical();
      const next: MedicalBill = { ...before, ...patch };
      for (const k of Object.keys(next) as (keyof MedicalBill)[]) if (next[k] === "" || next[k] === undefined) delete next[k]; // an empty field means "cleared"
      const out = { ...s, medicalBills: { ...s.medicalBills, [invoiceId]: { ...next, deadlines: next.deadlines ?? [] } } };
      return "visit" in patch ? pruneVisits(out) : out;
    });
    return null;
    });
  },
  addMedicalDeadline(invoiceId: string, input: DeadlineInput): string | null {
    return tracked("Deadline added", () => {
    const error = validateDeadline(input);
    if (error) return error;
    const before = current().medicalBills?.[invoiceId] ?? emptyMedical();
    if (before.deadlines.length >= 50) return "That is a lot of dates for one bill. Remove one you no longer need first.";
    const d = { id: `dl-${newId().slice(0, 10)}`, date: input.date, label: input.label.trim(), source: input.source.trim(), addedOn: today() };
    update((s) => ({ ...s, medicalBills: { ...s.medicalBills, [invoiceId]: { ...before, deadlines: [...before.deadlines, d] } } }));
    return null;
    });
  },
  addEobLine(invoiceId: string, line: { label: string; code?: string; patientOwes: string; allowed?: string }): string | null {
    return tracked("Statement line added", () => {
    const error = validateEobLine(line);
    if (error) return error;
    const before = current().medicalBills?.[invoiceId] ?? emptyMedical();
    if ((before.eobLines ?? []).length >= 60) return "That is a lot of lines. Remove one you no longer need first.";
    const l = { id: `eob-${newId().slice(0, 10)}`, label: line.label.trim(), ...(line.code?.trim() ? { code: line.code.trim().toUpperCase() } : {}), patientOwes: D(line.patientOwes).toFixed(2), ...(line.allowed?.trim() ? { allowed: D(line.allowed.trim()).toFixed(2) } : {}) };
    update((s) => ({ ...s, medicalBills: { ...s.medicalBills, [invoiceId]: { ...before, eobLines: [...(before.eobLines ?? []), l] } } }));
    return null;
    });
  },
  removeEobLine(invoiceId: string, lineId: string) {
    return tracked("Statement line removed", () => {
    update((s) => {
      const before = s.medicalBills?.[invoiceId];
      if (!before) return s;
      const lines = (before.eobLines ?? []).filter((l) => l.id !== lineId);
      const { eobLines: _old, ...rest } = before; void _old;
      return { ...s, medicalBills: { ...s.medicalBills, [invoiceId]: lines.length ? { ...rest, eobLines: lines } : rest } };
    });
    });
  },
  /** Plan-year figures (deductible, out-of-pocket maximum) the person copies from their statement. Null clears them. */
  setMedicalPlan(plan: MedicalPlan | null): string | null {
    return tracked("Plan figures changed", () => {
    if (plan) { const e = validatePlan(plan); if (e) return e; }
    update((s) => { const { medicalPlan: _old, ...rest } = s; void _old; return plan ? { ...rest, medicalPlan: plan } : rest; });
    return null;
    });
  },
  /** One statement figure for a whole visit that several bills belong to. */
  setVisitStatement(label: string, patientResponsibility: string, statementDate: string): string | null {
    return tracked("Visit statement changed", () => {
    const key = visitKey(label);
    if (!key) return "Give the visit a label first.";
    const e = validateMedicalPatch({ patientResponsibility, statementDate }, today());
    if (e) return e;
    update((s) => {
      const rest = { ...(s.medicalVisits ?? {}) };
      if (!patientResponsibility) delete rest[key]; else rest[key] = { label: label.trim(), patientResponsibility: D(patientResponsibility).toFixed(2), ...(statementDate ? { statementDate } : {}) };
      return { ...s, medicalVisits: rest };
    });
    return null;
    });
  },
  /** The person says they sent a drafted request. Kept with the date so a missing reply can be noticed. */
  logSentRequest(invoiceId: string, kind: "itemised" | "hold", replyDays = 14) {
    return tracked("Request logged", () => {
    update((s) => {
      const before = s.medicalBills?.[invoiceId] ?? emptyMedical();
      const sentOn = today();
      if ((before.requests ?? []).some((r) => r.kind === kind && r.sentOn === sentOn && !r.repliedOn)) return s;
      const replyBy = new Date(Date.parse(`${sentOn}T00:00:00Z`) + replyDays * 86_400_000).toISOString().slice(0, 10);
      const requests = [...(before.requests ?? []), { id: uid("rq"), kind, sentOn, replyBy }].slice(-50);
      return { ...s, medicalBills: { ...s.medicalBills, [invoiceId]: { ...before, requests } } };
    });
    });
  },
  markRequestReplied(invoiceId: string, requestId: string) {
    return tracked("Reply recorded", () => {
    update((s) => {
      const before = s.medicalBills?.[invoiceId];
      return before ? { ...s, medicalBills: { ...s.medicalBills, [invoiceId]: { ...before, requests: before.requests?.map((r) => (r.id === requestId ? { ...r, repliedOn: today() } : r)) } } } : s;
    });
    });
  },
  /** A tax rate typed by the person for a bill that states none. An empty value removes it again. Returns an error message, or null when saved. */
  setInvoiceTaxRate(id: string, rate: string): string | null {
    return tracked("Tax rate changed", () => {
    const v = rate.trim().replace(",", ".");
    if (v && !(/^\d{1,2}(\.\d{1,3})?$/.test(v))) return "Enter a percentage from 0 to 99.999.";
    update((s) => ({ ...s, invoices: s.invoices.map((i) => {
      if (i.id !== id || (i.taxRate !== undefined && !i.taxRateByUser)) return i; // a rate printed on the bill is never overwritten
      const { taxRate: _r, taxRateByUser: _u, ...rest } = i; void _r; void _u;
      return v ? { ...rest, taxRate: v, taxRateByUser: true } : rest;
    }) }));
    return null;
    });
  },
  removeMedicalDeadline(invoiceId: string, deadlineId: string) {
    return tracked("Deadline removed", () => {
    update((s) => {
      const before = s.medicalBills?.[invoiceId];
      return before ? { ...s, medicalBills: { ...s.medicalBills, [invoiceId]: { ...before, deadlines: before.deadlines.filter((d) => d.id !== deadlineId) } } } : s;
    });
    });
  },
  /** Put a bill or case out of the action queues until a day, or wake it with null. Returns an error message, or null when saved. */
  snooze(key: string, until: string | null): string | null {
    if (!SNOOZE_KEY.test(key)) return "That cannot be snoozed.";
    const error = until === null ? null : validateSnooze(until, today());
    if (error) return error;
    withUndo(until ? `Snoozed until ${until}` : "Back in your list", () => update((s) => {
      const { [key]: _old, ...rest } = s.snoozes ?? {}; void _old;
      const { snoozes: _all, ...base } = s; void _all;
      const next = until ? { ...rest, [key]: until } : rest;
      return Object.keys(next).length ? { ...base, snoozes: next } : base;
    }));
    return null;
  },
  setTriage(id: string, entry: TriageEntry | null) {
    withUndo(entry?.status === "approved" ? "Approved to pay" : entry ? "Put off" : "Back in the queue", () => update((s) => {
      const { [id]: _old, ...rest } = s.triage ?? {}; void _old;
      return { ...s, triage: entry ? { ...rest, [id]: entry } : rest };
    }));
  },
  setPlan(plan: OutOfPocketPlan | undefined) {
    withUndo(plan ? "Cap saved" : "Cap removed", () => update((s) => { const { plan: _old, ...rest } = s; void _old; return plan ? { ...rest, plan } : rest; }));
  },
  muteRule(vendorId: string, ruleId: RuleId) {
    withUndo("Check muted for this vendor", () => update((s) => ({ ...s, settings: { ...s.settings, exceptions: [...s.settings.exceptions.filter((e) => !(e.vendorId === vendorId && e.ruleId === ruleId)), { id: uid("ex"), vendorId, ruleId, reason: "Muted from a finding", createdAt: today() }] } })));
  },
  unmuteRule(id: string) { actions.removeVendorException(id); },
  /** Several fields corrected at once, for example from the document viewer. The audit re-runs on the new figures. */
  updateInvoice(id: string, patch: Partial<Pick<Invoice, "number" | "date" | "dueDate" | "total" | "lineItems" | "subtotal" | "taxAmount">>) {
    withUndo("Bill corrected", () => update((s) => ({ ...s, invoices: s.invoices.map((i) => (i.id === id ? { ...i, ...patch } : i)) })));
  },
  setExcludedFromHistory(id: string, excluded: boolean) {
    withUndo(excluded ? "Left out of price history" : "Back in price history", () => update((s) => ({ ...s, invoices: s.invoices.map((i) => (i.id === id ? { ...i, excludeFromHistory: excluded || undefined } : i)) })));
  },
  setLineAction(invoiceId: string, lineId: string, action: InvoiceLineItem["action"]) {
    withUndo(action ? `Line marked ${action}` : "Line mark removed", () => update((s) => withWork({ ...s, invoices: s.invoices.map((i) => (i.id === invoiceId ? { ...i, lineItems: i.lineItems.map((l) => (l.id === lineId ? { ...l, action } : l)) } : i)) }, { kind: "override", ref: `inv:${invoiceId}`, summary: action ? `Line marked ${action}` : "Line mark removed", detail: { line: lineId, action: action ?? "none" } })));
  },
  setDecision(findingId: string, decision: FindingDecision, reason?: string) {
    return tracked("Finding decision changed", () => {
    update((s) => {
      const { [findingId]: _old, ...others } = s.decisionReasons ?? {}; void _old;
      const text = decision === "open" ? "" : (reason ?? s.decisionReasons?.[findingId] ?? "").trim().slice(0, 500);
      const decisionReasons = text ? { ...others, [findingId]: text } : others;
      const prior = s.decisions[findingId] ?? "open";
      const next = { ...s, decisions: { ...s.decisions, [findingId]: decision }, decisionReasons };
      return prior === decision ? next : withWork(next, { kind: "override", ref: `finding:${findingId}`.slice(0, 120), summary: `Finding ${prior} → ${decision}${text ? `: ${text.slice(0, 120)}` : ""}`, detail: { from: prior, to: decision, ...(text ? { reason: text } : {}) } });
    });
    });
  },
  decideWithUndo(findingId: string, decision: FindingDecision, reason?: string) {
    if ((current().decisions[findingId] ?? "open") === decision) return;
    withUndo(decision === "confirmed" ? "Marked as confirmed" : decision === "dismissed" ? "Finding dismissed" : decision === "resolved" ? "Marked as resolved" : "Finding reopened", () => actions.setDecision(findingId, decision, reason));
  },
  setInvoicePaymentStatus(id: string, paymentStatus: "paid" | "unpaid") {
    withUndo(paymentStatus === "paid" ? "Marked paid" : "Marked unpaid", () => update((s) => ({ ...s, invoices: s.invoices.map((i) => i.id === id ? withStatus(i, paymentStatus) : i) })));
  },
  /** Record that part of a bill was paid while the rest stays held or disputed. An empty amount removes it. */
  setPartialPayment(id: string, amount: string): string | null {
    const inv = current().invoices.find((i) => i.id === id);
    if (!inv) return "That bill no longer exists.";
    const v = amount.trim().replace(",", ".");
    const error = v ? validatePartial(inv, v) : null;
    if (error) return error;
    withUndo(v ? "Part payment recorded" : "Part payment removed", () => update((s) => ({ ...s, invoices: s.invoices.map((i) => {
      if (i.id !== id) return i;
      const { paidAmount: _p, ...rest } = i; void _p;
      return v ? { ...rest, paidAmount: D(v).toFixed(2) } : rest;
    }) })));
    return null;
  },
  /** Pin (or with null, remove) an exchange rate the person typed. */
  pinRate(id: string, pin: FxPin | null): string | null {
    const inv = current().invoices.find((i) => i.id === id);
    if (!inv) return "That bill no longer exists.";
    const error = pin ? validateFx(inv, pin) : null;
    if (error) return error;
    withUndo(pin ? "Rate pinned" : "Rate removed", () => update((s) => ({ ...s, invoices: s.invoices.map((i) => {
      if (i.id !== id) return i;
      const { fx: _f, ...rest } = i; void _f;
      return pin ? { ...rest, fx: pin } : rest;
    }) })));
    return null;
  },
  /** A hand correction to something the reader got wrong. The original value is kept beside it. */
  editInvoiceField(id: string, field: string, value: string): string | null {
    const inv = current().invoices.find((i) => i.id === id);
    if (!inv) return "That bill no longer exists.";
    const error = validateEdit(inv, field, value);
    if (error) return error;
    withUndo("Bill corrected", () => update((s) => {
      let vendors = s.vendors, next = applyEdit(inv, field, value, today());
      if (field === "vendorName" && next !== inv) {
        let v = vendors.find((x) => normalizeVendor(x.name) === normalizeVendor(next.vendorName));
        if (!v) { v = { id: uid("v"), name: next.vendorName, category: "Other", billing: "fixed", monitoring: { enabled: true, notify: false } }; vendors = [...vendors, v]; }
        next = { ...next, vendorId: v.id };
      }
      return { ...s, vendors, invoices: s.invoices.map((i) => (i.id === id ? next : i)) };
    }));
    return null;
  },
  /** Replace an earlier read of a bill with a newer one, keeping the person's corrections, decisions are re-run on the new figures. */
  replaceEarlierRead(olderId: string, newerId: string) {
    keepCopy("Before replacing an earlier read");
    const older = current().invoices.find((i) => i.id === olderId), newer = current().invoices.find((i) => i.id === newerId);
    if (!older || !newer) return;
    withUndo("Earlier copy replaced, your corrections kept", () => update((s) => {
      const keep = <T,>(r: Record<string, T> | undefined) => Object.fromEntries(Object.entries(r ?? {}).filter(([k]) => !k.startsWith(`${olderId}:`)));
      const { [olderId]: med, ...medicalBills } = s.medicalBills ?? {};
      if (med && !medicalBills[newerId]) medicalBills[newerId] = med;
      return pruneVisits(pruneCredits({ ...s, medicalBills, decisions: keep(s.decisions), decisionReasons: keep(s.decisionReasons),
        recovery: s.recovery.map((r) => (r.invoiceId === olderId ? { ...r, invoiceId: newerId, findingId: undefined } : r)),
        invoices: s.invoices.filter((i) => i.id !== olderId).map((i) => (i.id === newerId ? carryEdits(older, i) : i)) }, creditCtx()));
    }));
  },
  /** Put back the data as it was before the last upgrade or before records were skipped. */
  async restoreSnapshot(): Promise<{ dropped: number } | null> {
    const started = erases;
    const snap = await readSnapshot();
    if (started !== erases) return null;
    const parsed = snap ? parseStoredState(migrate(snap.raw, snap.fromSchema)) : null;
    if (!parsed) return null;
    keepCopy("Before restoring an earlier copy");
    withUndo("Earlier copy restored", () => commit(parsed.state));
    return { dropped: parsed.dropped };
  },
  addRecovery(r: Omit<RecoveryRecord, "id" | "createdAt" | "updatedAt" | "status"> & { status?: RecoveryStatus }) {
    if (r.findingId) {
      const existing = current().recovery.find((x) => x.findingId === r.findingId);
      if (existing) return existing;
    }
    const rec: RecoveryRecord = { ...r, title: r.title.slice(0, 300), notes: r.notes.slice(0, 5000), status: r.status ?? "flagged", id: uid("rec"), createdAt: today(), updatedAt: today() };
    tracked("Dispute created", () => update((s) => ({ ...s, recovery: [rec, ...s.recovery] })));
    const after = undoable = current();
    notify({ message: "Dispute created", href: `/disputes?case=${encodeURIComponent(rec.id)}`, hrefLabel: "View", actionLabel: "Undo", restore: () => { if (current() === after) undoLast(true); } });
    return rec;
  },
  updateRecovery(id: string, patch: Partial<Pick<RecoveryRecord, "status" | "notes" | "amount">>) {
    return tracked("Case updated", () => {
    const before = current().recovery.find((r) => r.id === id);
    // Money milestones must go through recordRecoveryEvent, which validates an amount/date and keeps the timeline in sync.
    if (patch.status === "credit_issued" || patch.status === "recovered") return;
    if (patch.status === "dismissed" && before && (before.status === "credit_issued" || caseFigures(before).promised || caseFigures(before).resolved.gt(0))) return;
    if (before && patch.status && patch.status !== before.status) celebrate({ kind: "step", message: `Moved to ${patch.status.replace("_", " ")}` });
    if (patch.notes !== undefined) patch = { ...patch, notes: patch.notes.slice(0, 5000) };
    const run = () => update((s) => ({
      ...s,
      recovery: s.recovery.map((r) => {
        if (r.id !== id) return r;
        const changed = patch.status && patch.status !== r.status;
        const events = changed ? [...(r.events ?? []), { id: newId().slice(0, 12), at: new Date().toISOString(), kind: "status" as const, text: `Status set to ${patch.status!.replace("_", " ")} by you`, from: r.status, to: patch.status }].slice(-MAX_EVENTS) : r.events;
        const legacy = changed ? caseFigures(r) : null;
        return { ...r, ...(legacy?.legacy ? { recoveredAmount: legacy.received.toFixed(2) } : {}), ...patch, ...(events ? { events } : {}), updatedAt: today() };
      }),
    }));
    if (before && patch.status && patch.status !== before.status) withUndo(`Case moved to ${patch.status.replace("_", " ")}`, run); else run();
    });
  },
  setCaseProofs(id: string, proofs: ProofRef[]) {
    return tracked("Case proof updated", () => {
    update((s) => ({ ...s, recovery: s.recovery.map((r) => (r.id === id ? { ...r, proofs: proofs.slice(0, 50) } : r)) }));
    });
  },
  /** Record something that happened on a case (contact, reply, promise, applied credit, money received). Returns an error message, or null when saved. */
  recordRecoveryEvent(id: string, input: EventInput): string | null {
    return tracked("Case event recorded", () => {
    const before = current().recovery.find((r) => r.id === id);
    if (!before) return "That case no longer exists.";
    const error = validateEvent(before, input, today());
    if (error) return error;
    const after = applyEvent(before, input, today());
    if (caseFigures(after).resolved.gt(caseFigures(before).resolved)) play("chime");
    if (before.status !== "recovered" && after.status === "recovered") celebrate({ kind: "win", message: `${formatMoney(caseFigures(after).resolved, after.currency)} recorded as back` });
    else {
      const got = input.kind === "applied" || input.kind === "received" ? caseFigures(after).resolved.minus(caseFigures(before).resolved) : D(0);
      const owed = caseFigures(after).outstanding;
      celebrate({ kind: "step", message: got.gt(0) ? `${formatMoney(got.toFixed(2), after.currency)} recorded as back${owed.gt(0) ? `, ${formatMoney(owed.toFixed(2), after.currency)} still owed` : ""}` : "Saved to the case timeline" });
    }
    withUndo("Case updated", () => update((s) => ({ ...s, recovery: s.recovery.map((r) => (r.id === id ? after : r)) })));
    // The steps that matter in a chargeback or SEPA dossier go on the hash-chained timeline as they are recorded.
    const m = milestoneFromEvent(before, input);
    if (m && typeof window !== "undefined") void import("../leverage-store").then((x) => x.logMilestone(m)).catch(() => undefined);
    return null;
    });
  },
  /** One change and one Undo for many bills. Ids come from `payableChanges`. */
  bulkSetPayment(ids: string[], paymentStatus: "paid" | "unpaid") {
    const set = new Set(ids);
    if (!set.size) return;
    withUndo(`${set.size} marked ${paymentStatus}`, () => update((s) => ({ ...s, invoices: s.invoices.map((i) => (set.has(i.id) && !i.isCredit ? withStatus(i, paymentStatus) : i)) })));
  },
  /** Dismiss or resolve many findings at once. An old note about an earlier decision is dropped. */
  bulkDecide(findingIds: string[], decision: "dismissed" | "resolved") {
    if (!findingIds.length) return;
    withUndo(`${findingIds.length} finding${findingIds.length === 1 ? "" : "s"} ${decision}`, () => update((s) => {
      const set = new Set(findingIds);
      const decisions = { ...s.decisions };
      for (const id of set) decisions[id] = decision;
      const decisionReasons = Object.fromEntries(Object.entries(s.decisionReasons ?? {}).filter(([id]) => !set.has(id)));
      return { ...s, decisions, decisionReasons };
    }));
  },
  /** Move many cases at once, under the same rules as moving one. */
  bulkMoveCases(ids: string[], to: "disputed" | "dismissed") {
    const allowed = to === "disputed" ? canMarkDisputed : canDismissCase;
    const set = new Set(current().recovery.filter((r) => ids.includes(r.id) && allowed(r)).map((r) => r.id));
    if (!set.size) return;
    withUndo(`${set.size} case${set.size === 1 ? "" : "s"} ${to === "disputed" ? "marked disputed" : "dismissed"}`, () => update((s) => ({
      ...s,
      recovery: s.recovery.map((r) => (set.has(r.id) ? { ...r, status: to, updatedAt: today(), events: [...(r.events ?? []), { id: newId().slice(0, 12), at: new Date().toISOString(), kind: "status" as const, text: `Status set to ${to} by you`, from: r.status, to }].slice(-MAX_EVENTS) } : r)),
    })));
  },
  /** Set or clear the follow-up date and the next-step note the user wants to be reminded of. */
  setRecoveryFollowUp(id: string, followUpDate: string | undefined, nextStep?: string) {
    if (followUpDate && !/^\d{4}-\d{2}-\d{2}$/.test(followUpDate)) return; // shape only: a date box emits years like 0002 while one is being typed
    return tracked("Follow-up changed", () => {
    withUndo("Follow-up changed", () => update((s) => ({ ...s, recovery: s.recovery.map((r) => (r.id === id ? { ...r, followUpDate: followUpDate || undefined, nextStep: nextStep?.trim() || r.nextStep, updatedAt: today() } : r)) })));
    });
  },
  /** Credit notes: link to a bill, record what the user confirmed happened, reverse a mistake, add a note. */
  linkCredit(creditId: string, invoiceId: string | null) { return tracked("Credit note link changed", () => creditAction((s) => linkCredit(s, creditId, invoiceId, creditCtx()))); },
  recordCreditSettlement(creditId: string, input: SettlementInput) { return tracked("Credit settlement recorded", () => creditAction((s) => recordSettlement(s, creditId, input, { ...creditCtx(), today: today() }))); },
  reverseCreditSettlement(creditId: string, eventId: string, reason: string) { return tracked("Credit settlement reversed", () => creditAction((s) => reverseSettlement(s, creditId, eventId, reason, creditCtx()))); },
  addCreditNote(creditId: string, text: string) { return tracked("Credit note comment added", () => creditAction((s) => addCreditNote(s, creditId, text, creditCtx()))); },
  /** Writes the figures tried out in the what-if sandbox onto the bill. Each changed figure keeps its original, and the change can be undone. */
  applySandbox(id: string, edits: SandboxEdits): string | null {
    const inv = current().invoices.find((i) => i.id === id);
    if (!inv) return "That bill no longer exists.";
    const result = simulate(inv, edits);
    if (result.error) return result.error;
    if (!result.changes.length) return "Nothing changed.";
    if (inv.paidAmount && D(result.invoice.total).lte(D(inv.paidAmount))) return `You recorded a part payment of ${inv.paidAmount}. Remove it before lowering the total that far.`;
    keepCopy("Before applying sandbox figures");
    const next = recordEdits(inv, result, today());
    withUndo("Sandbox figures applied", () => update((s) => ({ ...s, invoices: s.invoices.map((i) => (i.id === id ? next : i)) })));
    return null;
  },
  /** Payment instructions for one bill, typed by the person. Null clears them. */
  setPayDetails(invoiceId: string, details: import("../types").PayDetails | null) {
    const clean = details ? cleanPayDetails(details) : null;
    return tracked("Payment details saved", () => update((s) => withWork({ ...s, invoices: s.invoices.map((i) => { if (i.id !== invoiceId) return i; const { payDetails: _p, ...rest } = i; void _p; return clean ? { ...rest, payDetails: clean } : rest; }) }, { kind: "override", ref: `inv:${invoiceId}`, summary: clean ? "Payment details entered by hand" : "Typed payment details removed", detail: { account: clean?.iban ? `…${clean.iban.slice(-4)}` : clean?.accountSuffix ? `…${clean.accountSuffix}` : "none", method: clean?.method ?? "none", payee: clean?.payee ?? "none" } })));
  },
  /** Confirms (or clears) where this vendor really wants to be paid. Later bills are compared with it. */
  setPayeeBaseline(vendorId: string, details: import("../types").PayDetails | null) {
    const clean = details ? cleanPayDetails(details) : null;
    return tracked("Payment baseline saved", () => update((s) => {
      const { [vendorId]: _old, ...others } = s.ap?.payeeBaselines ?? {}; void _old;
      const payeeBaselines = clean ? { ...others, [vendorId]: { ...clean, confirmedOn: today() } } : others;
      return withWork({ ...s, ap: { ...s.ap, payeeBaselines } }, { kind: "baseline", ref: `vendor:${vendorId}`, summary: clean ? `Confirmed payment details for ${s.vendors.find((v) => v.id === vendorId)?.name ?? "vendor"}` : "Confirmed payment details cleared", detail: { account: clean?.iban ? `…${clean.iban.slice(-4)}` : clean?.accountSuffix ? `…${clean.accountSuffix}` : "none", method: clean?.method ?? "none", payee: clean?.payee ?? "none" } });
    }));
  },
  /** Uses one bill's payment details as the vendor's confirmed baseline. Returns false when the bill shows none. */
  baselineFromBill(invoiceId: string): boolean {
    const inv = current().invoices.find((i) => i.id === invoiceId);
    const b = inv ? baselineFromInvoice(inv, today()) : null;
    if (!inv || !b) return false;
    actions.setPayeeBaseline(inv.vendorId, b);
    return true;
  },
  /** "I checked these details with the vendor": clears the hold for exactly the details found now. A later change holds the bill again. */
  verifyPayee(invoiceId: string, note?: string) {
    return tracked("Payment details checked", () => update((s) => {
      const inv = s.invoices.find((i) => i.id === invoiceId);
      if (!inv) return s;
      const r = checkPayeeDrift(inv, s.ap?.payeeBaselines?.[inv.vendorId]);
      return withWork({ ...s, ap: { ...s.ap, verified: { ...s.ap?.verified, [invoiceId]: { sig: r.sig, on: today() } } } }, { kind: "override", ref: `inv:${invoiceId}`, summary: `Payment details checked with the vendor: hold released${note ? ` (${note.slice(0, 100)})` : ""}`, detail: { diffs: r.diffs.map((d) => `${d.field}: ${d.expected} → ${d.actual}`), ...(note ? { note: note.slice(0, 200) } : {}) } });
    }));
  },
  /** The person's own bucket for a bill. This is what automatic coding learns from. */
  setCoding(invoiceId: string, bucket: string) {
    const b = cleanBucket(bucket);
    return tracked("Bill coded", () => update((s) => {
      if (!s.invoices.some((i) => i.id === invoiceId)) return s;
      const prior = s.ap?.coding?.[invoiceId];
      const { [invoiceId]: _old, ...others } = s.ap?.coding ?? {}; void _old;
      const coding = b ? { ...others, [invoiceId]: { bucket: b, by: "manual" as const, at: today() } } : others;
      return withWork({ ...s, ap: { ...s.ap, coding } }, { kind: "coding", ref: `inv:${invoiceId}`, summary: b ? `Coded ${b}${prior ? ` (was ${prior.bucket}, ${prior.by})` : ""}` : "Code removed", detail: { bucket: b || "none", was: prior?.bucket ?? "none", wasBy: prior?.by ?? "none" } });
    }));
  },
  /** Codes bills that have no bucket yet from vendor history. Returns how many were coded. */
  autoCodeBills(period?: string): number {
    let n = 0;
    tracked("Bills auto-coded", () => update((s) => {
      const add = autoCode(s.invoices, s.vendors, s.ap?.coding, today(), period);
      n = Object.keys(add).length;
      return n ? withWork({ ...s, ap: { ...s.ap, coding: { ...s.ap?.coding, ...add } } }, { kind: "coding", ref: period ? `period:${period}` : "all", summary: `Auto-coded ${n} bill${n === 1 ? "" : "s"} from vendor history`, detail: { count: n, by: "vendor history" } }) : s;
    }));
    return n;
  },
  setCash(cash: { available: string; buffer: string; currency: string } | null) {
    return tracked("Cash figures saved", () => update((s) => { const { cash: _c, ...rest } = s.ap ?? {}; void _c; return { ...s, ap: cash ? { ...rest, cash } : rest }; }));
  },
  /** Adds evaluation snapshots (computed by the caller) to the workpaper. */
  logWorkpaper(entries: WorkpaperInput[]) {
    if (entries.length) update((s) => withWork(s, entries));
  },
  /** Records the month as reviewed, with how many items were still open. */
  signOffPeriod(period: string, openItems: number, note?: string) {
    return tracked("Period signed off", () => update((s) => withWork({ ...s, ap: { ...s.ap, signoffs: { ...s.ap?.signoffs, [period]: { period, at: new Date().toISOString(), openItems, snapshot: closeSnapshot(s, period), ...(note?.trim() ? { note: note.trim().slice(0, 300) } : {}) } } } }, { kind: "signoff", ref: `period:${period}`, summary: `Period ${period} signed off with ${openItems} item${openItems === 1 ? "" : "s"} open`, detail: { openItems, ...(note?.trim() ? { note: note.trim().slice(0, 300) } : {}) } })));
  },
  /** Notes that a file was exported, by name only. Called for every download. */
  logExport(name: string) {
    update((s) => withWork(s, { kind: "export", ref: `file:${name}`.slice(0, 120), summary: `Exported ${name.slice(0, 120)}`, detail: { file: name.slice(0, 120) } }));
  },
  updateVendor(id: string, patch: Partial<Vendor>) {
    return tracked("Vendor updated", () => {
    update((s) => ({ ...s, vendors: s.vendors.map((v) => (v.id === id ? { ...v, ...patch } : v)) }));
    });
  },
  addContractRate(rate: Omit<ContractRate, "id">) {
    return tracked("Agreed rate added", () => {
    update((s) => ({ ...s, contractRates: [...s.contractRates, { ...rate, match: rate.match.slice(0, 200), unit: rate.unit.slice(0, 50), id: uid("cr") }] }));
    });
  },
  removeContractRate(id: string) {
    withUndo("Agreed rate removed", () => update((s) => ({ ...s, contractRates: s.contractRates.filter((r) => r.id !== id) })));
  },
  /** "Expected, remember this": stop one check from flagging one vendor. Undoable, and removable from Settings. */
  addVendorException(vendorId: string, ruleId: ExceptionRuleId, reason: string) {
    if (current().settings.exceptions.some((e) => e.vendorId === vendorId && e.ruleId === ruleId)) return;
    withUndo("Got it. We won't flag this for this vendor again", () => update((s) => ({
      ...s, settings: { ...s.settings, exceptions: [...s.settings.exceptions, { id: uid("ex"), vendorId, ruleId, reason: reason.trim().slice(0, 200), createdAt: today() }] },
    })));
  },
  removeVendorException(id: string) {
    return tracked("Exception removed", () => {
    update((s) => ({ ...s, settings: { ...s.settings, exceptions: s.settings.exceptions.filter((e) => e.id !== id) } }));
    });
  },
  updateSettings(patch: Partial<UserSettings>) {
    update((s) => ({ ...s, settings: { ...s.settings, ...patch } }));
  },
  updateUser(patch: Partial<AppState["user"]>) {
    update((s) => {
      const u = { ...s.user, ...patch };
      return { ...s, user: { ...u, name: u.name.slice(0, 200), company: u.company.slice(0, 200), email: u.email.slice(0, 320) } };
    });
  },
  /** Restore the labelled demo dataset (settings are kept). */
  resetDemo(kind: SampleKind = "demo") {
    keepCopy("Before loading sample data");
    const seed = createSampleState(kind);
    withUndo("Sample data loaded", () => update((s) => ({ ...seed, settings: s.settings, user: s.user.name ? s.user : seed.user })));
  },
  /** Replace everything with a backup file. Returns how many invalid records were skipped, or null if the file is not an Overbill backup. */
  restore(raw: string): { dropped: number } | null {
    const parsed = parseStoredState(raw);
    if (!parsed) return null;
    clearHistory(); // used by unlock and recovery: there is nothing sensible to undo back to
    commit(parsed.state);
    return { dropped: parsed.dropped };
  },
  /** The person chose to replace their data with a backup file: keep a copy of what is here, and allow undo. */
  importBackup(raw: string): { dropped: number } | null {
    const parsed = parseStoredState(raw);
    if (!parsed) return null;
    keepCopy("Before restoring a backup");
    withUndo("Backup restored", () => commit(parsed.state));
    return { dropped: parsed.dropped };
  },
  restoreRolling(id: string): boolean {
    const snap = listRolling().find((x) => x.id === id);
    const parsed = snap ? parseStoredState(snap.raw) : null;
    if (!parsed) return false;
    keepCopy("Before restoring a snapshot");
    withUndo("Snapshot restored", () => commit(parsed.state));
    return true;
  },
  /** Remove only the fictional sample invoices (and what hangs off them). Anything the person added is kept. */
  removeSample() {
    keepCopy("Before removing sample data");
    withUndo("Sample data removed", () => update((s) => {
      const demo = new Set(s.invoices.filter((i) => i.source === "demo").map((i) => i.id));
      const seedIds = new Set(seedRecovery.map((r) => r.id)); // saved data from before records were labelled
      const invoices = s.invoices.filter((i) => !demo.has(i.id));
      const demoVendors = new Set(s.invoices.filter((i) => demo.has(i.id)).map((i) => i.vendorId));
      // Only vendors that belonged to the sample set go, and only when nothing the person added still uses them.
      // A sample vendor the person added their own contract rate to is theirs now, so it stays.
      const seedRateIds = new Set(createSeedState().contractRates.map((r) => r.id));
      const ownRate = (vendorId: string) => s.contractRates.some((r) => r.vendorId === vendorId && !seedRateIds.has(r.id));
      const vendors = s.vendors.filter((v) => !demoVendors.has(v.id) || invoices.some((i) => i.vendorId === v.id) || ownRate(v.id));
      const kept = new Set(vendors.map((v) => v.id));
      const stillUsed = (vendorId: string) => invoices.some((i) => i.vendorId === vendorId);
      const prefixes = [...demo].map((id) => `${id}:`);
      const decisions = Object.fromEntries(Object.entries(s.decisions).filter(([findingId]) => !prefixes.some((prefix) => findingId.startsWith(prefix))));
      const decisionReasons = Object.fromEntries(Object.entries(s.decisionReasons ?? {}).filter(([findingId]) => !prefixes.some((prefix) => findingId.startsWith(prefix))));
      const medicalBills = Object.fromEntries(Object.entries(s.medicalBills ?? {}).filter(([invId]) => !demo.has(invId)));
      const removedCases = new Set(s.recovery.filter((r) => r.source === "demo" || seedIds.has(r.id)).map((r) => r.id));
      return pruneLinks(pruneVisits(pruneCredits({ ...s, invoices, vendors, decisionReasons, medicalBills, contractRates: s.contractRates.filter((r) => kept.has(r.vendorId) && (!seedRateIds.has(r.id) || stillUsed(r.vendorId))),
        // Sample cases go. A case the person created stays, even if it pointed at a sample invoice: it just loses that link.
        recovery: s.recovery.filter((r) => !(r.source === "demo" || seedIds.has(r.id))).map((r) => (r.invoiceId && demo.has(r.invoiceId) ? { ...r, invoiceId: undefined, findingId: undefined } : r)), decisions }, creditCtx())), { invoices: demo, vendors: new Set(s.vendors.filter((v) => !kept.has(v.id)).map((v) => v.id)), cases: removedCases }, invoices.length);
    }));
  },
  /** Put a promised discount, fee waiver or credit on watch. It is checked against the vendor's next bill. */
  addDeal(input: Omit<Deal, "id" | "vendorName">): { ok: true; id: string } | { ok: false; error: string } {
    const s = current();
    const vendor = s.vendors.find((v) => v.id === input.vendorId);
    if (!vendor) return { ok: false, error: "Choose the vendor." };
    const err = validateDeal(input);
    if (err) return { ok: false, error: err };
    if ((s.guard?.deals?.length ?? 0) >= MAX_DEALS) return { ok: false, error: "Too many deals on watch. Remove finished ones first." };
    const id = uid("deal");
    const deal: Deal = { ...input, id, vendorName: vendor.name };
    tracked("Deal put on watch", () => update((st) => ({ ...st, guard: { ...st.guard, deals: [...(st.guard?.deals ?? []), deal] } })));
    return { ok: true, id };
  },
  /** Set a failed check aside. A newer bill that fails again re-opens it. */
  ackDeal(id: string, invoiceId: string | null) {
    tracked("Deal alert set aside", () => update((st) => ({ ...st, guard: { ...st.guard, deals: (st.guard?.deals ?? []).map((d) => { if (d.id !== id) return d; const { ack: _a, ...rest } = d; void _a; return invoiceId ? { ...rest, ack: invoiceId } : rest; }) } })));
  },
  removeDeal(id: string) {
    withUndo("Deal removed", () => update((st) => ({ ...st, guard: { ...st.guard, deals: (st.guard?.deals ?? []).filter((d) => d.id !== id) } })));
  },
  /** How a subscription is paid (Apple, PayPal, card…). `null` forgets it. */
  setRail(key: string, rail: Rail | null) {
    if (key.length > 120 || key === "__proto__" || key === "constructor") return;
    tracked("Billing rail set", () => update((st) => { const { [key]: _o, ...rest } = st.guard?.rails ?? {}; void _o; return { ...st, guard: { ...st.guard, rails: rail ? { ...rest, [key]: rail } : rest } }; }));
  },
  /** Clear the sample set but keep the profile and settings. */
  startEmpty() {
    keepCopy("Before clearing data");
    withUndo("Data cleared", () => update((s) => pruneLinks({ ...s, guard: undefined, medicalPlan: undefined, settings: { ...s.settings, exceptions: [] }, vendors: [], invoices: [], contractRates: [], recovery: [], credits: [], decisions: {}, decisionReasons: {}, medicalBills: {}, medicalVisits: {} }, { invoices: new Set(s.invoices.map((i) => i.id)), vendors: new Set(s.vendors.map((v) => v.id)), cases: new Set(s.recovery.map((r) => r.id)) }, 0)));
  },
  /** Remove every invoice, vendor and record, and blank the profile. Preferences (currency, sensitivity, toggles) are kept. */
  /** Resolves false if an older copy could not be removed. */
  clearAll(): Promise<boolean> {
    erases++;
    clearHistory(); // erased data must not come back through undo
    forgetPins();
    const gone = clearSnapshot(); // "erase everything" must not leave an old copy behind
    if (typeof window !== "undefined") { writeViews([]); subActions.reset(); } // saved views name vendors and amounts; the subscription list names plans
    update((s) => ({ ...s, ap: undefined, guard: undefined, medicalPlan: undefined, settings: { ...s.settings, exceptions: [] }, user: { id: s.user.id, name: "", email: "", company: "" }, vendors: [], invoices: [], contractRates: [], recovery: [], credits: [], decisions: {}, decisionReasons: {}, medicalBills: {}, medicalVisits: {} }));
    return gone;
  },
};

/** True when there is anything in the browser the person created themselves, as opposed to the fictional sample set. */
export function hasOwnData(s: AppState): boolean {
  const seedIds = new Set(seedRecovery.map((r) => r.id));
  // A vendor or agreed rate you added counts too: loading the sample set replaces them even when you have no invoices yet.
  const seed = createSeedState();
  const seedVendors = new Set(seed.vendors.map((v) => v.id)), seedRates = new Set(seed.contractRates.map((r) => r.id));
  return s.invoices.some((i) => i.source !== "demo") || s.recovery.some((r) => r.source !== "demo" && !seedIds.has(r.id))
    || s.vendors.some((v) => !seedVendors.has(v.id)) || s.contractRates.some((r) => !seedRates.has(r.id));
}

/** Non-reactive read for event handlers. */
export function getSnapshotState(): AppState { return current(); }

// Every file saved from the app is noted in the audit workpaper (by name only).
if (typeof window !== "undefined") onDownload((name) => { try { actions.logExport(name); } catch { /* never block an export */ } });
