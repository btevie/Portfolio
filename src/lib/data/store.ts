"use client";
import { cleanText } from "../extraction/sanitize";
import { cleanPayloads } from "../niche/validate";
import { MAX_PAYLOADS, MAX_PAYLOAD_CHARS, type NicheTerms, type PayloadKind } from "../niche/types";
import { closeSnapshot } from "../ledger/snapshot";
import { clearChainPending, markChainPending, saveChain } from "../state-ledger";
import { useSyncExternalStore } from "react";
import type {
  BillResend, InvoiceLineItem, OutOfPocketPlan, RuleId, TriageEntry, AppState, ContractRate, ExceptionRuleId, FindingDecision, FxCharged, FxPin, Invoice, Retention, MedicalBill, MedicalPlan, RecoveryRecord, ProofRef, RecoveryStatus, UserSettings, Vendor,
} from "../types";
import { newId } from "../ids";
import { todayISO } from "../calendar-date";
import { withCarried, withResend } from "../import-dupes";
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
import { parseStoredState, MAX_RECORDS } from "./validate-state";
import { clearSnapshot, migrate, readSnapshot } from "./snapshot";
import { onSaveStatus, saveBroken } from "./save-status";
import { clearHistory, record, step } from "./history";
import { listRolling, takeRolling } from "./rolling-snapshots";
import { pruneLinks } from "./prune-links";
import { vaultEnabled } from "./vault-session";
import { notify } from "../toast";
import { forgetPins } from "../prefs";
import { timingFlag } from "../ap/pre-payment";
import { confirmGate, type GateItem } from "../ap/export-gates";
import type { ShortPay } from "../short-pay";
import { applyEdit, carryEdits, validateEdit, validateFx, validateFxCharged, validatePartial } from "../bill-ops";
import { recordEdits, simulate, type SandboxEdits } from "../sim/what-if";
import { normalizeVendor } from "../audit/normalize";
import { addAlias, mergeBlocked, mergeVendorRecords, resolveVendor } from "../ap/vendor-links";
import { SNOOZE_KEY, validateSnooze } from "../polish";
import { onDownload } from "../download";
import { appendWorkpaper, type WorkpaperInput } from "../ap/workpaper";
import { autoCode, cleanBucket } from "../ap/coding";
import { withTags } from "../ap/category";
import { baselineFromInvoice, checkPayeeDrift, cleanPayDetails } from "../ap/payee-drift";
import { masterDataGate, scanRails } from "../forensic/rail-signals";
import { cleanForensic } from "../forensic/validate";
import { createSeedState, recovery as seedRecovery, createSampleState, type SampleKind } from "./seed";
import { validateDeal } from "../guard/deals";
import { subActions } from "../subs/store";
import { MAX_DEALS } from "../guard/validate";
import type { Deal, Rail } from "../types";
import { addCreditNote, linkCredit, pruneCredits, recordSettlement, reverseSettlement, type CreditResult, type SettlementInput } from "../credits";
import { sealInvoice } from "../invoice-integrity";
import { residualOf } from "../audit/reconcile-gate";
import { logChange, undoActivity as undoLogged } from "../pro/event-log";
import { addRetainer as addRetainerTo, type RetainerInput } from "../pro/retainer";
import { splitLine, mergeLines, fixLine, type LineEditResult, type LinePatch, type SplitPart } from "../pro/line-edit";
import { MAX_APPROVED_DOCS } from "../pro/approved";
import type { ApprovedDoc } from "../types";
import { applyRetainer as applyRetainerTo, guardCreditApplication, refundRetainer as refundRetainerOn, reverseRetainerApplication as reverseApplication, type ApplyInput } from "../pro/drawdown";
import { restoreInvoice as restoreBill, voidInvoice as voidBill } from "../ledger/adjustments";
import { recordSettlementRate } from "../engine/fx-settlement";
import { parseISO } from "../audit/normalize";
import { validateRetention } from "../engine/retention";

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

let saveFrozen = false;
/** After a workspace switch the page is about to reload: nothing more may be saved, or the old workspace's data could land in the new one. */
export function freezeSaves() { saveFrozen = true; if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; } }

export function flushSave() {
  if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
  if (saveFrozen || !dirty || state === null) return;
  // Another tab saved since this tab last looked: writing now would silently replace its work. Keep this tab's copy aside and say so.
  if (repo.changedElsewhere?.()) { adoptOtherTab(); return; }
  dirty = false;
  markChainPending(); // if the device dies between the data and its ledger entry, the next start knows it was a cut-off save, not tampering
  const failed = !repo.save(state);
  if (!failed) saveChain(state); // tamper-evident ledger, refreshed with every successful save
  clearChainPending();
  if (failed) logEvent("save", "The browser refused to save (storage full or blocked)");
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

/** Adds one line to the local change log for what `before` to `after` changed. A caller that set the log itself (an undo, a restore) is left alone. */
function withLog(label: string, before: AppState, after: AppState): AppState {
  if (after.activity !== before.activity) return after;
  // An erase must leave nothing behind, so its own log line (which would name every removed record) is not written.
  if (label === "Sample data removed" || (before.invoices.length > 0 && after.invoices.length === 0 && after.vendors.length === 0)) return after;
  const log = logChange(before.activity, label, before, after, new Date().toISOString());
  return log ? { ...after, activity: log } : after;
}
/** The name the next un-named change should carry in the log (set by undo/redo). */
let nextLabel: string | null = null;
function commit(next: AppState) {
  const prev = state ?? current();
  setState(depth === 0 ? withLog(nextLabel ?? "Change", prev, next) : next);
}
/** The tariff engine is fetched only once a vendor has a declared tariff, so nobody else (the public pages included) downloads it. */
let proofFor: typeof import("@/quant/frontier5/billProof").proofFor | null = null;
let proofLoad: Promise<void> | null = null;
export function loadTariffProofs(s: AppState): Promise<void> {
  if (proofFor || !s.vendors.some((v) => v.contract?.tariffs?.length)) return Promise.resolve();
  return (proofLoad ??= import("@/quant/frontier5/billProof").then((m) => { proofFor = m.proofFor; }, () => { proofLoad = null; }));
}
function setState(next: AppState) {
  void loadTariffProofs(next);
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
const today = () => todayISO();
/** Adds one line to the audit workpaper inside an update. The log only grows: nothing here edits or removes a line. */
const withWork = (s: AppState, e: WorkpaperInput | WorkpaperInput[]): AppState => ({ ...s, ap: { ...s.ap, workpaper: (Array.isArray(e) ? e : [e]).reduce((log, x) => appendWorkpaper(log, x, new Date().toISOString()), s.ap?.workpaper ?? []) } });
/** Line proofs point at a line by position, so they follow their line when lines are added or removed. */
const moveProofs = (i: Invoice, lines: Invoice["lineItems"]) => (i.lineProofs ?? []).flatMap((p) => {
  const at = lines.findIndex((l) => l.id === i.lineItems[p.line]?.id);
  return at < 0 ? [] : [{ ...p, line: at }];
});
/** `cleanText` for a note that may have several lines: each is cleaned on its own, so the line breaks stay. */
const cleanLines = (text: string, max: number) => text.split(/\r?\n/).map((l) => cleanText(l, max)).join("\n").trim().slice(0, max);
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
  try { return fn(); } finally {
    if (--depth === 0) {
      const after = current();
      record(label, before, after);
      const logged = withLog(label, before, after);
      if (logged !== after) setState(logged);
    }
  }
}
function travel(direction: "undo" | "redo", quiet = false) {
  const r = step(current(), direction);
  if (!r.ok) {
    if (!quiet) notify({ message: r.reason === "empty" ? `Nothing to ${direction}` : `Can’t ${direction}: that data has changed since`, tone: "bad" });
    return;
  }
  nextLabel = `${direction === "undo" ? "Undone" : "Redone"}: ${r.label}`;
  try { commit(r.state); } finally { nextLabel = null; }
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

/**
 * Another tab changed the data. This tab takes the newer copy. If it had changes of its own that were not saved yet, they are not thrown away:
 * they wait here as a `TabConflict` until the person chooses (keep the other tab's data, or put this tab's changes back over it).
 */
export interface TabConflict { mine: AppState; at: number }
let conflict: TabConflict | null = null;
const conflictListeners = new Set<() => void>();
const announceConflict = () => conflictListeners.forEach((l) => l());
const CONFLICT_KEY = "overbill:conflict-mine";
/** This tab's unsaved copy is also kept aside, so closing the tab before choosing does not lose it. Never written while the lock is on (it would be readable). */
function stashConflict() {
  try {
    if (!conflict || vaultEnabled()) { if (!conflict) window.localStorage.removeItem(CONFLICT_KEY); return; }
    window.localStorage.setItem(CONFLICT_KEY, JSON.stringify(conflict.mine));
  } catch { /* storage full: the in-memory copy still waits */ }
}
function restoreConflict() {
  try {
    if (vaultEnabled()) return;
    const raw = window.localStorage.getItem(CONFLICT_KEY);
    const mine = raw ? parseStoredState(raw)?.state : null;
    if (mine) { conflict = { mine, at: Date.now() }; }
  } catch { /* ignore */ }
}
const ERASED_KEY = "overbill:erased";
function dropConflict() { conflict = null; stashConflict(); announceConflict(); }
/** Another tab erased everything: nothing this tab still holds may be saved back. */
function followErase() {
  if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
  dirty = false;
  clearHistory(); state = null;
  dropConflict();
  // A fresh page holds nothing in memory: no store, statements or key that a later edit could write back.
  window.location.reload();
}
function adoptOtherTab() {
  const mine = dirty && state !== null ? state : null;
  if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
  dirty = false;
  clearHistory(); state = null;
  if (mine) { conflict = { mine, at: Date.now() }; stashConflict(); announceConflict(); }
  else if (typeof window !== "undefined" && !vaultEnabled()) notify({ message: "Updated with changes made in another tab" });
  listeners.forEach((l) => l());
}
export const tabConflict = (): TabConflict | null => conflict;
export const useTabConflict = (): TabConflict | null => useSyncExternalStore((l) => { conflictListeners.add(l); return () => conflictListeners.delete(l); }, () => conflict, () => null);
/** Keep what the other tab saved and drop this tab's unsaved changes. */
export function keepOtherTab() { conflict = null; stashConflict(); announceConflict(); }
/** Put this tab's unsaved changes back over what the other tab saved. One undoable change, so the other tab's version is still recoverable. */
export function keepThisTab() {
  const c = conflict;
  if (!c) return;
  conflict = null; stashConflict(); announceConflict();
  tracked("Kept this tab's changes over another tab's", () => update(() => c.mine));
}

if (typeof window !== "undefined") {
  restoreConflict();
  // Another tab wrote new data: adopt it instead of overwriting it with a stale copy on the next save.
  window.addEventListener("storage", (e) => {
    if (e.key === ERASED_KEY) { followErase(); return; }
    if (e.key === "overbill:v1" && !isKnownRaw(e.newValue)) {
      if (e.newValue && !parseStoredState(e.newValue)) return; // never adopt a damaged copy
      adoptOtherTab();
    }
  });
}

/** Loads data that outgrew localStorage from IndexedDB, then tells the app. Call once, before the app is shown. */
export async function hydrateStore(): Promise<void> {
  const loaded = await hydrateBig();
  clearHistory();
  state = loaded?.state ?? createSeedState();
  await loadTariffProofs(state);
  status = { ...status, dropped: loaded?.dropped ?? 0 };
  statusListeners.forEach((l) => l());
  listeners.forEach((l) => l());
}

if (typeof window !== "undefined") {
  // Another tab saved big data (kept in IndexedDB): reload it here, unless this tab is still opening or has no big data.
  onBigDataChanged(() => {
    if (needsHydration() || window.localStorage.getItem("overbill:big") !== "1") return;
    const mine = dirty && state !== null ? state : null;
    // Keep the unsaved changes pending until the other tab's data has actually loaded.
    void hydrateStore().then(
      () => {
        if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
        dirty = false;
        if (mine) { conflict = { mine, at: Date.now() }; stashConflict(); announceConflict(); }
      },
      () => {
        // The other tab's data could not be read: this tab's edits stay saveable, and the person is told.
        if (mine) { state = mine; dirty = true; if (!saveTimer) saveTimer = setTimeout(flushSave, SAVE_DELAY_MS); }
        notify({ message: "Another tab saved changes that could not be loaded here. Reload this page.", tone: "bad" });
      },
    );
  });
}

export function useAppState(): AppState {
  return useSyncExternalStore(
    (l) => { listeners.add(l); return () => listeners.delete(l); },
    current,
    () => SERVER_STATE,
  );
}

/** Test/ops hook: replace the persistence backend. */
export function setRepository(r: Repository) {
  flushSave(); clearHistory(); repo = r; state = null; dirty = false;
  // Locking comes through here: the offered Undo holds a whole decrypted copy of the data, so it goes too.
  if (undoable) { undoable = null; if (typeof window !== "undefined") window.dispatchEvent(new Event("overbill:undo-stale")); } // the toast drops its copy too
  if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
}

/** True when adding this many would pass what a saved file can hold. */
export const isFull = (s: AppState, bills: number, vendors: number): boolean => s.invoices.length + bills > MAX_RECORDS.invoices || s.vendors.length + vendors > MAX_RECORDS.vendors;

export const actions = {
  undo() { travel("undo"); },
  redo() { travel("redo"); },
  addInvoices(invoices: Invoice[], newVendors: Vendor[] = []) {
    // Past these limits the next load would skip the extra records, so nothing is added.
    if (isFull(current(), invoices.length, newVendors.length)) return;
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
  /** The same bill arrived again and the person chose "link as re-sent copy": remember it on the saved bill and add no second record. */
  /** `read`: the earlier balance from this reading, kept only if the saved bill has none (bills saved before it was recorded). */
  linkResend(id: string, resend: BillResend, read?: { priorBalance?: string; priorPayments?: string }) {
    return tracked("Re-sent copy linked", () => {
      update((s) => ({ ...s, invoices: s.invoices.map((i) => (i.id === id ? withCarried(withResend(i, resend), read) : i)) }));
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
  /** Removes a set of invoices and the vendors in `vendorIds` that nothing else uses. For the built-in reconciliation sample, which must go without touching anything the person added. */
  removeInvoicesAndVendors(ids: string[], vendorIds: string[] = []) {
    const gone = new Set(ids);
    if (!gone.size) return;
    keepCopy("Before removing sample bills");
    withUndo("Sample bills removed", () => update((s) => {
      const invoices = s.invoices.filter((i) => !gone.has(i.id));
      const prefixes = [...gone].map((id) => `${id}:`), mine = (k: string) => prefixes.some((p) => k.startsWith(p));
      const drop = new Set(vendorIds.filter((v) => !invoices.some((i) => i.vendorId === v) && !s.contractRates.some((r) => r.vendorId === v) && !s.retainers?.some((r) => r.vendorId === v)));
      return pruneVisits(pruneCredits({ ...s, invoices, vendors: s.vendors.filter((v) => !drop.has(v.id)),
        decisions: Object.fromEntries(Object.entries(s.decisions).filter(([k]) => !mine(k))), decisionReasons: Object.fromEntries(Object.entries(s.decisionReasons ?? {}).filter(([k]) => !mine(k))),
        medicalBills: Object.fromEntries(Object.entries(s.medicalBills ?? {}).filter(([k]) => !gone.has(k))),
        recovery: s.recovery.map((r) => (r.invoiceId && gone.has(r.invoiceId) ? { ...r, invoiceId: undefined, findingId: undefined } : r)) }, creditCtx()));
    }));
  },
  /** Folds one vendor into another after the person confirms they are the same company. Invoices, cases, contract rates and exceptions move across; nothing is deleted except the duplicate vendor record. */
  mergeVendors(keepId: string, dropId: string): string | null {
    const blocked = mergeBlocked(current(), keepId, dropId);
    if (blocked) return blocked;
    keepCopy("Before merging vendors");
    withUndo("Vendors merged", () => update((s) => mergeVendorRecords(s, keepId, dropId)));
    return null;
  },
  /** Links another name (a card statement descriptor, a trading name) to a vendor, so bills under it are filed there. Returns an error message, or null when saved. */
  addVendorAlias(vendorId: string, alias: string): string | null {
    const s = current(), v = s.vendors.find((x) => x.id === vendorId);
    if (!v) return "That vendor no longer exists.";
    const r = addAlias(v, alias, s.vendors);
    if ("error" in r) return r.error;
    withUndo("Name linked", () => update((st) => ({ ...st, vendors: st.vendors.map((x) => (x.id === vendorId ? r.vendor : x)) })));
    return null;
  },
  removeVendorAlias(vendorId: string, alias: string) {
    withUndo("Name unlinked", () => update((s) => ({ ...s, vendors: s.vendors.map((v) => { if (v.id !== vendorId) return v; const aliases = (v.aliases ?? []).filter((a) => a !== alias); const { aliases: _a, ...rest } = v; void _a; return aliases.length ? { ...rest, aliases } : rest; }) })));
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
    return withUndo("Statement line removed", () => {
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
    return withUndo("Deadline removed", () => {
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
  updateInvoice(id: string, patch: Partial<Pick<Invoice, "number" | "date" | "dueDate" | "total" | "lineItems" | "subtotal" | "discounts" | "fees" | "taxAmount">>) {
    withUndo("Bill corrected", () => update((s) => ({ ...s, invoices: s.invoices.map((i) => (i.id === id ? { ...i, ...patch, ...(patch.lineItems && i.lineProofs ? { lineProofs: moveProofs(i, patch.lineItems) } : {}) } : i)) })));
  },
  /** "The bill really prints these figures": releases the reconciliation hold for exactly the figures shown now. */
  confirmFigures(id: string) {
    withUndo("Figures confirmed", () => update((s) => ({ ...s, invoices: s.invoices.map((i) => { const r = i.id === id ? residualOf(i) : null; return r ? { ...i, figuresConfirmed: r.stamp } : i; }) })));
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
    withUndo(decision === "confirmed" ? "Marked as confirmed" : decision === "dismissed" ? "Finding dismissed" : decision === "resolved" ? "Marked as resolved" : decision === "held" ? "Finding put on hold" : "Finding reopened", () => actions.setDecision(findingId, decision, reason));
  },
  setInvoicePaymentStatus(id: string, paymentStatus: "paid" | "unpaid") {
    withUndo(paymentStatus === "paid" ? "Marked paid" : "Marked unpaid", () => update((s) => ({ ...s, invoices: s.invoices.map((i) => i.id === id ? withStatus(i, paymentStatus) : i) })));
  },
  /** Void a bill the vendor cancelled, or one a corrected bill replaced. It stays on record, but is no longer owed, spend or price history. Returns an error, or null. */
  voidInvoice(id: string, on: string, opts: { reason?: string; supersededBy?: string } = {}): string | null {
    const r = voidBill(current().invoices, id, on, opts);
    if (!r.ok) return r.error;
    withUndo("Bill voided", () => update((s) => withWork({ ...s, invoices: r.invoices }, { kind: "override", ref: `inv:${id}`, summary: "Bill voided", detail: { on, ...(opts.reason ? { reason: opts.reason.slice(0, 120) } : {}), ...(opts.supersededBy ? { supersededBy: opts.supersededBy } : {}) } })));
    return null;
  },
  restoreInvoice(id: string) {
    withUndo("Void removed", () => update((s) => withWork({ ...s, invoices: restoreBill(s.invoices, id) }, { kind: "override", ref: `inv:${id}`, summary: "Void removed", detail: {} })));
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
    const old = inv.fx;
    if (old?.settledRate && (!pin || pin.to !== old.to || pin.rate !== old.rate || pin.date !== old.date)) return "The pinned rate cannot change once a settlement rate is recorded.";
    withUndo(pin ? "Rate pinned" : "Rate removed", () => update((s) => ({ ...s, invoices: s.invoices.map((i) => {
      if (i.id !== id) return i;
      const { fx: _f, ...rest } = i; void _f;
      return pin ? { ...rest, fx: pin } : rest;
    }) })));
    return null;
  },
  /** Record the rate the payment actually settled at, beside the pinned capture rate. Recorded once; the capture figures never change. */
  recordSettlement(id: string, rate: string, date: string): string | null {
    const r = recordSettlementRate(current().invoices, id, rate, date);
    if (!r.ok) return r.error;
    withUndo("Settlement rate recorded", () => update((s) => ({ ...s, invoices: r.invoices })));
    return null;
  },
  /** Record (or with null, remove) an agreed holdback on a bill, kept apart from any disputed difference. */
  setRetention(id: string, value: Retention | null): string | null {
    const inv = current().invoices.find((i) => i.id === id);
    if (!inv) return "That bill no longer exists.";
    const error = value ? validateRetention(inv, value) : null;
    if (error) return error;
    withUndo(value ? "Retention recorded" : "Retention removed", () => update((s) => ({ ...s, invoices: s.invoices.map((i) => {
      if (i.id !== id) return i;
      const { retention: _r, ...rest } = i; void _r;
      return value ? { ...rest, retention: value } : rest;
    }) })));
    return null;
  },
  /** Record (or with null, remove) when a promotion on this bill ends, so the rise that follows is told apart from an unannounced one. */
  setPromo(id: string, value: Invoice["promo"] | null): string | null {
    if (!current().invoices.some((i) => i.id === id)) return "That bill no longer exists.";
    if (value && parseISO(value.ends) === null) return "Enter the last day of the discounted price.";
    if (value?.standardPrice !== undefined && !/^\d{1,12}(\.\d{1,6})?$/.test(value.standardPrice)) return "The price afterwards must be an amount, zero or more.";
    withUndo(value ? "Promo end recorded" : "Promo end removed", () => update((s) => ({ ...s, invoices: s.invoices.map((i) => {
      if (i.id !== id) return i;
      const { promo: _p, ...rest } = i; void _p;
      return value ? { ...rest, promo: value } : rest;
    }) })));
    return null;
  },
  /** Record (or with null, remove) how the vendor converted its price into this bill's currency, for the markup check. */
  setFxCharged(id: string, value: FxCharged | null): string | null {
    const inv = current().invoices.find((i) => i.id === id);
    if (!inv) return "That bill no longer exists.";
    const error = value ? validateFxCharged(inv, value) : null;
    if (error) return error;
    withUndo(value ? "Conversion recorded" : "Conversion removed", () => update((s) => ({ ...s, invoices: s.invoices.map((i) => {
      if (i.id !== id) return i;
      const { fxCharged: _c, ...rest } = i; void _c;
      return value ? { ...rest, fxCharged: value } : rest;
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
        let v = resolveVendor(next.vendorName, vendors);
        if (!v) { v = { id: uid("v"), name: next.vendorName, category: "Other", billing: "fixed", monitoring: { enabled: true, notify: false } }; vendors = [...vendors, v]; }
        next = { ...next, vendorId: v.id, ...(normalizeVendor(v.name) !== normalizeVendor(next.vendorName) ? { vendorName: v.name } : {}) }; // typed an alias: file it under the vendor it belongs to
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
    const rec: RecoveryRecord = { ...r, vendorName: cleanText(r.vendorName, 200), title: cleanText(r.title, 300), notes: cleanLines(r.notes, 5000), status: r.status ?? "flagged", id: uid("rec"), createdAt: today(), updatedAt: today() };
    const inv = current().invoices.find((i) => i.id === rec.invoiceId);
    void loadTariffProofs(current()); // data opened without a save or a reload since the tariff was declared
    const proof = inv && proofFor?.(inv, current().vendors.find((v) => v.id === inv.vendorId));
    if (proof) rec.tariffProof = proof;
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
      const { outstanding: owed, promised } = caseFigures(after);
      celebrate({ kind: "step", message: got.gt(0) ? `${formatMoney(got.toFixed(2), after.currency)} recorded as back${owed.gt(0) ? `, ${formatMoney(owed.toFixed(2), after.currency)} ${promised ? "still to come" : "still claimed"}` : ""}` : "Saved to the case timeline" });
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
  /** Mark bills paid and record the credit taken off them as one change, so one Undo puts both back. */
  markPaidWithCredits(ids: string[], settlements: { creditId: string; input: SettlementInput }[]): string | null {
    const set = new Set(ids);
    if (!set.size) return null;
    let error: string | null = null;
    withUndo(`${set.size} marked paid`, () => {
      const before = current();
      for (const x of settlements) { const r = actions.recordCreditSettlement(x.creditId, x.input); if (r && "ok" in r && !r.ok) { error = r.error; break; } }
      if (error) { update(() => before); return; } // all or nothing: no bill is marked paid on a credit that did not apply
      update((s) => ({ ...s, invoices: s.invoices.map((i) => (set.has(i.id) && !i.isCredit ? withStatus(i, "paid") : i)) }));
    });
    return error;
  },
  /** Confirm, hold, dismiss or resolve many findings at once, with one Undo. An old note about an earlier decision is dropped. */
  bulkDecide(findingIds: string[], decision: "dismissed" | "resolved" | "confirmed" | "held") {
    if (!findingIds.length) return;
    const verb = { dismissed: "dismissed", resolved: "resolved", confirmed: "confirmed", held: "put on hold" }[decision];
    withUndo(`${findingIds.length} finding${findingIds.length === 1 ? "" : "s"} ${verb}`, () => update((s) => {
      const set = new Set(findingIds);
      const decisions = { ...s.decisions };
      for (const id of set) decisions[id] = decision;
      const decisionReasons = Object.fromEntries(Object.entries(s.decisionReasons ?? {}).filter(([id]) => !set.has(id)));
      return { ...s, decisions, decisionReasons };
    }));
  },
  /** Puts findings back to the decision they had (the keyboard Undo in the findings queue). One change; a finding put back to "open" has no entry. */
  restoreDecisions(entries: readonly (readonly [string, FindingDecision])[]) {
    if (!entries.length) return;
    update((s) => {
      const decisions = { ...s.decisions };
      for (const [id, d] of entries) { if (d === "open") delete decisions[id]; else decisions[id] = d; }
      return { ...s, decisions };
    });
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
  /** Which letter tone went into a case, so results can be compared later. */
  setLetterTone(id: string, letterTone: NonNullable<RecoveryRecord["letterTone"]>) {
    if (current().recovery.find((r) => r.id === id)?.letterTone === letterTone) return;
    update((s) => ({ ...s, recovery: s.recovery.map((r) => (r.id === id ? { ...r, letterTone } : r)) }));
  },
  setSentMessage(id: string, message: string) {
    update((s) => ({ ...s, recovery: s.recovery.map((r) => (r.id === id ? { ...r, sentMessage: message.slice(0, 4000) } : r)) }));
  },
  setRecoveryFollowUp(id: string, followUpDate: string | undefined, nextStep?: string) {
    if (followUpDate && !/^\d{4}-\d{2}-\d{2}$/.test(followUpDate)) return; // shape only: a date box emits years like 0002 while one is being typed
    return tracked("Follow-up changed", () => {
    withUndo("Follow-up changed", () => update((s) => ({ ...s, recovery: s.recovery.map((r) => (r.id === id ? { ...r, followUpDate: followUpDate || undefined, nextStep: nextStep?.trim() || r.nextStep, updatedAt: today() } : r)) })));
    });
  },
  /** Credit notes: link to a bill, record what the user confirmed happened, reverse a mistake, add a note. */
  linkCredit(creditId: string, invoiceId: string | null) { return tracked("Credit note link changed", () => creditAction((s) => linkCredit(s, creditId, invoiceId, creditCtx()))); },
  recordCreditSettlement(creditId: string, input: SettlementInput) {
    if (input.kind === "applied") { const blocked = guardCreditApplication(current(), creditId, { appliedToId: input.appliedToId, amount: input.amount, reference: input.reference }); if (blocked) return { ok: false as const, error: blocked }; }
    return tracked("Credit settlement recorded", () => creditAction((s) => recordSettlement(s, creditId, input, { ...creditCtx(), today: today() })));
  },
  /** Prepaid retainers and deposits: record one, then draw it down across bills in parts. */
  addRetainer(input: RetainerInput) { return tracked("Retainer added", () => creditAction((s) => addRetainerTo(s, input, { ...creditCtx(), today: today() }))); },
  applyRetainer(retainerId: string, input: ApplyInput) { return tracked("Retainer applied to a bill", () => creditAction((s) => applyRetainerTo(s, retainerId, input, { ...creditCtx(), today: today() }))); },
  reverseRetainerApplication(retainerId: string, eventId: string, reason: string) { return tracked("Retainer application reversed", () => creditAction((s) => reverseApplication(s, retainerId, eventId, reason, creditCtx()))); },
  refundRetainer(retainerId: string, amount: string, date: string, reference: string) { return tracked("Retainer paid back", () => creditAction((s) => refundRetainerOn(s, retainerId, amount, date, reference, { ...creditCtx(), today: today() }))); },
  /** Put one entry of the change log back. The undo is itself logged. */
  undoActivity(seq: number): { ok: true } | { ok: false; error: string } {
    const r = undoLogged(current(), seq, new Date().toISOString());
    if (!r.ok) return r;
    clearHistory(); // the quick undo stack no longer matches
    commit(r.state);
    return { ok: true };
  },
  /** Split, merge or fix the lines of a bill. The result is checked and recorded as a hand correction. */
  editLines(invoiceId: string, op: { kind: "split"; lineId: string; parts: SplitPart[]; lastTakesRest?: boolean } | { kind: "merge"; ids: string[]; description?: string } | { kind: "fix"; lineId: string; patch: LinePatch }): string | null {
    const inv = current().invoices.find((i) => i.id === invoiceId);
    if (!inv) return "That bill no longer exists.";
    if (inv.paymentStatus === "paid" && op.kind !== "fix") return "This bill is marked paid. Mark it unpaid before changing its lines.";
    const r: LineEditResult = op.kind === "split" ? splitLine(inv, op.lineId, op.parts, today(), (b, n) => `${b}-${n + 1}`, { lastTakesRest: op.lastTakesRest }) : op.kind === "merge" ? mergeLines(inv, op.ids, today(), { description: op.description }) : fixLine(inv, op.lineId, op.patch, today());
    if (!r.ok) return r.error;
    if (r.invoice === inv) return null;
    withUndo(op.kind === "split" ? "Line split" : op.kind === "merge" ? "Lines combined" : "Line corrected", () => update((s) => ({ ...s, invoices: s.invoices.map((i) => (i.id === invoiceId ? r.invoice : i)) })));
    return null;
  },
  /** Attach a quote, purchase order, timesheet or rate card to a bill so its units and prices are checked against it. */
  attachApproved(invoiceId: string, doc: Omit<ApprovedDoc, "id" | "addedOn">): string | null {
    const inv = current().invoices.find((i) => i.id === invoiceId);
    if (!inv) return "That bill no longer exists.";
    if ((inv.approved?.length ?? 0) >= MAX_APPROVED_DOCS) return `A bill can have at most ${MAX_APPROVED_DOCS} attached documents.`;
    if (!doc.lines.length) return "There is nothing to attach.";
    tracked("Document attached to a bill", () => update((s) => ({ ...s, invoices: s.invoices.map((i) => (i.id === invoiceId ? { ...i, approved: [...(i.approved ?? []), { ...doc, name: doc.name.trim().slice(0, 120) || "Attached document", id: uid("ap"), addedOn: today() }] } : i)) })));
    return null;
  },
  /** Keep a Swiss QR-bill, ISO 20022 or e-invoice file with a bill, to compare with what the bill shows. Stays in this browser. */
  attachPayload(invoiceId: string, kind: PayloadKind, text: string, name?: string): string | null {
    const inv = current().invoices.find((i) => i.id === invoiceId);
    if (!inv) return "That bill no longer exists.";
    const clean = cleanPayloads([{ kind, text: text.trim(), ...(name ? { name: name.slice(0, 200) } : {}) }]);
    if (!clean) return text.length > MAX_PAYLOAD_CHARS ? "That file is too large to keep." : "Paste the text of the code or file first.";
    if ((inv.payloads?.length ?? 0) >= MAX_PAYLOADS) return `A bill can keep at most ${MAX_PAYLOADS} such files.`;
    tracked("Payment file attached to a bill", () => update((s) => ({ ...s, invoices: s.invoices.map((i) => (i.id === invoiceId ? { ...i, payloads: [...(i.payloads ?? []), ...clean] } : i)) })));
    return null;
  },
  removePayload(invoiceId: string, index: number) {
    withUndo("Payment file removed", () => update((s) => ({ ...s, invoices: s.invoices.map((i) => { if (i.id !== invoiceId) return i; const left = (i.payloads ?? []).filter((_, n) => n !== index); const { payloads: _p, ...rest } = i; void _p; return left.length ? { ...rest, payloads: left } : rest; }) })));
  },
  /** Opt-in terms for the niche audit packs on one vendor. Null clears them. */
  setNicheTerms(vendorId: string, terms: NicheTerms | null) {
    return tracked("Niche audit terms saved", () => update((s) => ({ ...s, vendors: s.vendors.map((v) => { if (v.id !== vendorId) return v; const { niche: _n, ...rest } = v.contract ?? {}; void _n; const contract = terms ? { ...rest, niche: terms } : rest; return { ...v, contract: Object.keys(contract).length ? contract : undefined }; }) })));
  },
  removeApproved(invoiceId: string, docId: string) {
    withUndo("Attached document removed", () => update((s) => ({ ...s, invoices: s.invoices.map((i) => { if (i.id !== invoiceId) return i; const left = (i.approved ?? []).filter((d) => d.id !== docId); const { approved: _a, ...rest } = i; void _a; return left.length ? { ...rest, approved: left } : rest; }) })));
  },
  reverseCreditSettlement(creditId: string, eventId: string, reason: string) { return tracked("Credit settlement reversed", () => creditAction((s) => reverseSettlement(s, creditId, eventId, reason, creditCtx()))); },
  addCreditNote(creditId: string, text: string) { return tracked("Credit note comment added", () => creditAction((s) => addCreditNote(s, creditId, cleanLines(text, 2000), creditCtx()))); },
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
  setPayeeBaseline(vendorId: string, details: import("../types").PayDetails | null): { ok: true } | { ok: false; error: string } {
    const clean = details ? cleanPayDetails(details) : null;
    // Master-data change: a vendor's confirmed account is not rewritten while a bill with changed details is still unreviewed.
    if (clean) {
      const s = current(), gate = masterDataGate(scanRails(s.invoices.filter((i) => i.vendorId === vendorId), s.vendors, { baselines: s.ap?.payeeBaselines, forensic: s.forensic }), s.forensic?.reviews, vendorId);
      if (!gate.allowed) return { ok: false, error: gate.reason ?? "Review the changed payment details first." };
    }
    tracked("Payment baseline saved", () => update((s) => {
      const { [vendorId]: _old, ...others } = s.ap?.payeeBaselines ?? {}; void _old;
      const payeeBaselines = clean ? { ...others, [vendorId]: { ...clean, confirmedOn: today() } } : others;
      return withWork({ ...s, ap: { ...s.ap, payeeBaselines } }, { kind: "baseline", ref: `vendor:${vendorId}`, summary: clean ? `Confirmed payment details for ${s.vendors.find((v) => v.id === vendorId)?.name ?? "vendor"}` : "Confirmed payment details cleared", detail: { account: clean?.iban ? `…${clean.iban.slice(-4)}` : clean?.accountSuffix ? `…${clean.accountSuffix}` : "none", method: clean?.method ?? "none", payee: clean?.payee ?? "none" } });
    }));
    return { ok: true };
  },
  /** Contract limits typed from the agreement. Null removes them. Invalid input is cleaned the way a restored backup would be. */
  setContractTerms(vendorId: string, terms: import("../types").ContractTerms | null) {
    return tracked("Contract limits saved", () => update((s) => {
      if (!s.vendors.some((v) => v.id === vendorId)) return s;
      const { [vendorId]: _o, ...rest } = s.forensic?.terms ?? {}; void _o;
      const clean = terms ? cleanForensic({ terms: { [vendorId]: terms } }, new Set([vendorId])).forensic?.terms?.[vendorId] : undefined;
      const next = clean ? { ...rest, [vendorId]: clean } : rest;
      return { ...s, forensic: { ...s.forensic, terms: Object.keys(next).length ? next : undefined } };
    }));
  },
  /** A person's decision on one bill's payment-rail signals. It holds only for the exact signals shown (`sig`). */
  reviewRailSignals(invoiceId: string, sig: string, decision: "cleared" | "escalated", note?: string) {
    return tracked(decision === "cleared" ? "Payment signals cleared" : "Payment signals escalated", () => update((s) => withWork({ ...s, forensic: { ...s.forensic, reviews: { ...s.forensic?.reviews, [invoiceId]: { sig, decision, on: today(), ...(note?.trim() ? { note: note.trim().slice(0, 300) } : {}) } } } }, { kind: "override", ref: `inv:${invoiceId}`, summary: decision === "cleared" ? `Payment-rail signals reviewed and cleared${note?.trim() ? ` (${note.trim().slice(0, 100)})` : ""}` : "Payment-rail signals escalated: payment stays blocked", detail: { sig, decision } })));
  },
  /** The approval limit (`thresholds`) or the high-value claim size (`highValue`) for one currency. Null clears it. */
  setForensicLimit(kind: "thresholds" | "highValue", currency: string, amount: string | null) {
    return tracked("Forensic limit saved", () => update((s) => {
      const { [currency]: _o, ...rest } = s.forensic?.[kind] ?? {}; void _o;
      const clean = amount ? cleanForensic({ [kind]: { [currency]: amount.trim() } }, new Set()).forensic?.[kind]?.[currency] : undefined;
      const next = clean ? { ...rest, [currency]: clean } : rest;
      return { ...s, forensic: { ...s.forensic, [kind]: Object.keys(next).length ? next : undefined } };
    }));
  },
  /** Uses one bill's payment details as the vendor's confirmed baseline. Returns false when the bill shows none. */
  baselineFromBill(invoiceId: string): boolean {
    const inv = current().invoices.find((i) => i.id === invoiceId);
    const b = inv ? baselineFromInvoice(inv, today()) : null;
    if (!inv || !b) return false;
    return actions.setPayeeBaseline(inv.vendorId, b).ok;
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
  /** "This bill arriving at month end or before a holiday is expected": clears the timing hold for exactly that arrival. */
  confirmTiming(invoiceId: string) {
    return tracked("Arrival timing confirmed", () => update((s) => {
      const inv = s.invoices.find((i) => i.id === invoiceId);
      const f = inv ? timingFlag(inv, s.ap) : null;
      if (!inv || !f) return s;
      return withWork({ ...s, ap: { ...s.ap, timingOk: { ...s.ap?.timingOk, [invoiceId]: { sig: f.sig, on: today() } } } }, { kind: "override", ref: `inv:${invoiceId}`, summary: `Arrival timing confirmed as expected: hold released (${f.label})`, detail: { arrived: f.arrived, target: f.target } });
    }));
  },
  /** Confirms one pre-export gate (high value, new vendor, held bill included anyway) with the person's reason. Returns the problem, or null when it was recorded. */
  confirmGate(gate: Pick<GateItem, "ref" | "sig" | "kinds" | "amountMinor" | "currency">, reason: string): string | null {
    const r = confirmGate(current().ap, gate, reason, today());
    if (!r.ok) return r.error;
    tracked("Export gate confirmed", () => update((s) => withWork({ ...s, ap: { ...s.ap, gateOk: r.ap.gateOk } }, { kind: "override", ref: gate.ref.includes(":") ? gate.ref : `inv:${gate.ref}`, summary: `Confirmed before export: ${gate.kinds.join(", ")}`, detail: { amountMinor: gate.amountMinor, currency: gate.currency, reason: r.ap.gateOk![gate.ref].reason.slice(0, 200) } })));
    return null;
  },
  /** Keeps a short-pay offset on file once its remittance advice is sent, so it shows in the exception queue until the credit note arrives. */
  recordShortPay(plan: ShortPay) {
    return tracked("Short-pay recorded", () => update((s) => s.invoices.some((i) => i.id === plan.invoiceId) ? withWork({ ...s, ap: { ...s.ap, shortPays: { ...s.ap?.shortPays, [plan.invoiceId]: plan } } }, { kind: "override", ref: `inv:${plan.invoiceId}`, summary: "Paid short by a disputed credit", detail: { creditMinor: plan.creditTotal, netPaidMinor: plan.netPaid, currency: plan.currency, refs: plan.credits.map((c) => c.ref).join(", ").slice(0, 200) } }) : s));
  },
  /** The vendor's credit note arrived (or the offset was withdrawn): it leaves the exception queue. */
  clearShortPay(invoiceId: string) {
    return withUndo("Short-pay cleared", () => update((s) => { if (!s.ap?.shortPays?.[invoiceId]) return s; const { [invoiceId]: _x, ...rest } = s.ap.shortPays; void _x; return { ...s, ap: { ...s.ap, shortPays: Object.keys(rest).length ? rest : undefined } }; }));
  },
  /** Held bills the person chose to put on a payment list anyway, one line each, with what was holding them. */
  logHeldIncluded(items: { invoiceId: string; reasons: string[] }[]) {
    if (!items.length) return;
    update((s) => withWork(s, items.map((x) => ({ kind: "override" as const, ref: `inv:${x.invoiceId}`, summary: "Held bill included in the payment list anyway", detail: { reasons: x.reasons.map((r) => r.slice(0, 160)).slice(0, 8) } }))));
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
  /** The same category on many bills at once. Returns how many changed. */
  setCodingMany(invoiceIds: string[], bucket: string): number {
    const b = cleanBucket(bucket);
    let n = 0;
    withUndo("Bills coded", () => update((s) => {
      const ids = [...new Set(invoiceIds)].filter((id) => s.invoices.some((i) => i.id === id && !i.isCredit) && s.ap?.coding?.[id]?.bucket !== b);
      n = ids.length;
      if (!n || !b) { n = 0; return s; }
      const coding = { ...s.ap?.coding };
      for (const id of ids) coding[id] = { bucket: b, by: "manual", at: today() };
      return withWork({ ...s, ap: { ...s.ap, coding } }, { kind: "coding", ref: "all", summary: `Coded ${n} bill${n === 1 ? "" : "s"} ${b}`, detail: { bucket: b, count: n, by: "bulk" } });
    }));
    return n;
  },
  /** Adds and removes tags on one or many bills. Returns how many bills changed. */
  editTags(invoiceIds: string[], add: string[], remove: string[] = []): number {
    let n = 0;
    withUndo("Tags changed", () => update((s) => {
      const tags = { ...s.ap?.tags };
      for (const id of invoiceIds) {
        if (!s.invoices.some((i) => i.id === id)) continue;
        const was = tags[id] ?? [], next = withTags(was, add, remove);
        if (next.join("\u0000") === was.join("\u0000")) continue;
        n++;
        if (next.length) tags[id] = next; else delete tags[id];
      }
      if (!n) return s;
      const { tags: _t, ...rest } = s.ap ?? {}; void _t;
      return { ...s, ap: { ...rest, ...(Object.keys(tags).length ? { tags } : {}) } };
    }));
    return n;
  },
  /** Codes bills that have no bucket yet from vendor history. Returns how many were coded. */
  autoCodeBills(period?: string): number {
    let n = 0;
    withUndo("Bills auto-coded", () => update((s) => {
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
    update((s) => ({ ...s, contractRates: [...s.contractRates, { ...rate, match: cleanText(rate.match, 200), unit: cleanText(rate.unit, 50), id: uid("cr") }] }));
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
    return withUndo("Exception removed", () => {
    update((s) => ({ ...s, settings: { ...s.settings, exceptions: s.settings.exceptions.filter((e) => e.id !== id) } }));
    });
  },
  updateSettings(patch: Partial<UserSettings>) {
    update((s) => ({ ...s, settings: { ...s.settings, ...patch } }));
  },
  updateUser(patch: Partial<AppState["user"]>) {
    update((s) => {
      const u = { ...s.user, ...patch };
      return { ...s, user: { ...u, name: cleanText(u.name, 200), company: cleanText(u.company, 200), email: cleanText(u.email, 320) } };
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
    setState(parsed.state);
    return { dropped: parsed.dropped };
  },
  /** The person chose to replace their data with a backup file: keep a copy of what is here, and allow undo. */
  importBackup(raw: string): { dropped: number } | null {
    const parsed = parseStoredState(raw);
    if (!parsed) return null;
    keepCopy("Before restoring a backup");
    withUndo("Backup restored", () => commit({ ...parsed.state, activity: current().activity }));
    return { dropped: parsed.dropped };
  },
  restoreRolling(id: string): boolean {
    const snap = listRolling().find((x) => x.id === id);
    const parsed = snap ? parseStoredState(snap.raw) : null;
    if (!parsed) return false;
    keepCopy("Before restoring a snapshot");
    withUndo("Snapshot restored", () => commit({ ...parsed.state, activity: current().activity }));
    return true;
  },
  /** Remove only the fictional sample invoices (and what hangs off them). Anything the person added is kept. */
  removeSample() {
    keepCopy("Before removing sample data");
    withUndo("Sample data removed", () => actions.dropSample());
  },
  /** The same removal with no undo message, for when a visit ends. */
  dropSample() {
    if (!current().invoices.some((i) => i.source === "demo")) return;
    const named = nextLabel;
    nextLabel = "Sample data removed"; // the removal itself writes no log line
    update((s) => {
      const demo = new Set(s.invoices.filter((i) => i.source === "demo").map((i) => i.id));
      const seedIds = new Set(seedRecovery.map((r) => r.id)); // saved data from before records were labelled
      const invoices = s.invoices.filter((i) => !demo.has(i.id));
      const demoVendors = new Set(s.invoices.filter((i) => demo.has(i.id)).map((i) => i.vendorId));
      // Only vendors that belonged to the sample set go, and only when nothing the person added still uses them.
      // A sample vendor the person added their own contract rate to is theirs now, so it stays.
      const seedRateIds = new Set(createSeedState().contractRates.map((r) => r.id));
      const ownRate = (vendorId: string) => s.contractRates.some((r) => r.vendorId === vendorId && !seedRateIds.has(r.id));
      const vendors = s.vendors.filter((v) => !demoVendors.has(v.id) || invoices.some((i) => i.vendorId === v.id) || ownRate(v.id) || !!s.retainers?.some((r) => r.vendorId === v.id));
      const kept = new Set(vendors.map((v) => v.id));
      const stillUsed = (vendorId: string) => invoices.some((i) => i.vendorId === vendorId);
      const prefixes = [...demo].map((id) => `${id}:`);
      const decisions = Object.fromEntries(Object.entries(s.decisions).filter(([findingId]) => !prefixes.some((prefix) => findingId.startsWith(prefix))));
      const decisionReasons = Object.fromEntries(Object.entries(s.decisionReasons ?? {}).filter(([findingId]) => !prefixes.some((prefix) => findingId.startsWith(prefix))));
      const medicalBills = Object.fromEntries(Object.entries(s.medicalBills ?? {}).filter(([invId]) => !demo.has(invId)));
      const removedCases = new Set(s.recovery.filter((r) => r.source === "demo" || seedIds.has(r.id)).map((r) => r.id));
      return pruneLinks(pruneVisits(pruneCredits({ ...s, activity: hasOwnData(s) ? s.activity : undefined, invoices, vendors, decisionReasons, medicalBills, contractRates: s.contractRates.filter((r) => kept.has(r.vendorId) && (!seedRateIds.has(r.id) || stillUsed(r.vendorId))),
        // Sample cases go. A case the person created stays, even if it pointed at a sample invoice: it just loses that link.
        recovery: s.recovery.filter((r) => !(r.source === "demo" || seedIds.has(r.id))).map((r) => (r.invoiceId && demo.has(r.invoiceId) ? { ...r, invoiceId: undefined, findingId: undefined } : r)), decisions }, creditCtx())), { invoices: demo, vendors: new Set(s.vendors.filter((v) => !kept.has(v.id)).map((v) => v.id)), cases: removedCases }, invoices.length);
    });
    nextLabel = named;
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
    withUndo("Data cleared", () => update((s) => pruneLinks({ ...s, activity: undefined, retainers: undefined, guard: undefined, forensic: undefined, medicalPlan: undefined, settings: { ...s.settings, intake: undefined, exceptions: [] }, vendors: [], invoices: [], contractRates: [], recovery: [], credits: [], decisions: {}, decisionReasons: {}, medicalBills: {}, medicalVisits: {} }, { invoices: new Set(s.invoices.map((i) => i.id)), vendors: new Set(s.vendors.map((v) => v.id)), cases: new Set(s.recovery.map((r) => r.id)) }, 0)));
  },
  /** Remove every invoice, vendor and record, and blank the profile. Preferences (currency, sensitivity, toggles) are kept. */
  /** Resolves false if an older copy could not be removed. */
  clearAll(): Promise<boolean> {
    erases++;
    dropConflict();
    try { window.localStorage.setItem(ERASED_KEY, String(Date.now())); } catch { /* storage blocked: there is no other copy to tell about */ }
    clearHistory(); // erased data must not come back through undo
    forgetPins();
    const gone = clearSnapshot(); // "erase everything" must not leave an old copy behind
    if (typeof window !== "undefined") { writeViews([]); subActions.reset(); } // saved views name vendors and amounts; the subscription list names plans
    update((s) => ({ ...s, activity: undefined, retainers: undefined, ap: undefined, guard: undefined, forensic: undefined, medicalPlan: undefined, settings: { ...s.settings, intake: undefined, exceptions: [] }, user: { id: s.user.id, name: "", email: "", company: "" }, vendors: [], invoices: [], contractRates: [], recovery: [], credits: [], decisions: {}, decisionReasons: {}, medicalBills: {}, medicalVisits: {} }));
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
