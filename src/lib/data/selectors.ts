import { disputeRange, pendingCreditMinor } from "../audit/dispute-range";
import { closureBlocks, savedStatements } from "../closure";
import type { DisputeInterval } from "../engine/shadow-ledger";
import type { Sub } from "../subs/engine";
import { billPaymentDays, inTransit } from "../timing";
import { watchlist } from "../watchlist";
import { caseAging, caseFigures, localDay, nextAction as caseNextAction } from "../recovery";
import { deadlineState, deadlineWhen, emptyMedical, missingShort, needsChecks, withDetected } from "../medical-tracking";
import { fmtDate } from "../format";
import { baselinePolicy, creditedByInvoice, creditedForCopies } from "../credits";
import { isSimulated } from "../evidence";
import { isSnoozed } from "../polish";
import { configFromSettings, RULES } from "../audit/engine";
import { vendorTrust, WATCH_SCALE } from "../econ/trust";
import { auditCached, fastAudit } from "../audit/fast-path";
import { D, Decimal, pct, sum } from "../audit/money";
import { todayISO } from "../calendar-date";
import { compareToHistory, isDuplicateCopy, netOf } from "../audit/history";
import { daysBetween, normalizeDescription, normalizeInvoiceNumber, parseISO } from "../audit/normalize";
import type { AuditContext, AuditResult, BaselinePolicy } from "../audit/types";
import type { AppState, AuditFinding, Classification, Currency, Invoice, RecoveryRecord, Vendor } from "../types";
import { findingHref } from "../private-ref";
import { vendorHref } from "../private-ref";

/** Date-only invoice fields are calendar dates, so compare them in the user's local calendar. */
export const today = () => todayISO();

/** An unpaid invoice becomes overdue from its due date even if its stored status was never updated. */
export function paymentStatusAt(invoice: Invoice, asOf = today()): Invoice["paymentStatus"] {
  if (invoice.paymentStatus !== "unpaid") return invoice.paymentStatus;
  const due = parseISO(invoice.dueDate), now = parseISO(asOf);
  if (due === null || now === null || due >= now) return "unpaid";
  // Seen on the bank or card statement but not cleared yet: still in transit, not late.
  return inTransit(billPaymentDays(invoice), asOf) ? "unpaid" : "overdue";
}

export type Audits = Record<string, AuditResult>;

let lastAudit: { baseline: string; invoices: AppState["invoices"]; rates: AppState["contractRates"]; vendors: AppState["vendors"]; medical: AppState["medicalBills"]; settings: string; day: string; result: Audits } | null = null;

/**
 * Audits every invoice. Decisions, recovery cases, medical checks and the like never change what the checks see (except through
 * the price baseline: a confirmed overcharge leaves it, a credit note nets a bill), so while the invoices, that baseline, vendors,
 * agreed rates and settings are the same objects as last time (state is only ever replaced, never edited),
 * the previous result is reused instead of re-running every check on every change.
 */
/** What decides whether the last whole-state audit still applies to `state`. */
function auditKey(state: AppState, policy = baselinePolicy(state)) {
  const baseline = [[...policy.exclude].sort().join(","), [...policy.adjusted].map(([id, i]) => `${id}=${i.discounts}`).sort().join(",")].join("|");
  return { baseline, invoices: state.invoices, rates: state.contractRates, vendors: state.vendors, medical: state.medicalBills, settings: JSON.stringify(state.settings), day: today() };
}
const sameKey = (a: ReturnType<typeof auditKey>, b: ReturnType<typeof auditKey>) => a.baseline === b.baseline && a.invoices === b.invoices && a.rates === b.rates && a.vendors === b.vendors && a.medical === b.medical && a.settings === b.settings && a.day === b.day;

/** The full audit of `state` if it is already known (nothing is computed), else null. */
export function peekAudit(state: AppState): Audits | null {
  return lastAudit && sameKey(lastAudit, auditKey(state)) ? lastAudit.result : null;
}
/** Records a full audit computed elsewhere (the worker), so every later `auditAll` for this state is instant. */
export function primeAudit(state: AppState, result: Audits) { lastAudit = { ...auditKey(state), result }; }

export function auditAll(state: AppState): Audits {
  const key = auditKey(state);
  if (lastAudit && sameKey(lastAudit, key)) return lastAudit.result;
  const result = auditAllUncached(state, baselinePolicy(state));
  lastAudit = { ...key, result };
  return result;
}

function fastResult(inv: Invoice, ctx: AuditContext): AuditResult {
  const f = fastAudit(inv, ctx);
  return { invoiceId: inv.id, classification: f.classification, findings: f.findings, comparison: compareToHistory(inv, ctx), rulesRun: RULES.map((r) => r.id).filter((id) => !ctx.config.disabledRules.includes(id)) };
}

/** Stage-1 verdicts for every bill: the exact-cent rules only, with no quant detectors. Findings are a subset of the full audit's. */
export function auditAllFast(state: AppState, asOf = today()): Audits {
  const out: Audits = {};
  const full = auditAllUncached(state, baselinePolicy(state), asOf, undefined, "fast");
  for (const id of Object.keys(full)) out[id] = full[id];
  return out;
}

/** The same quick verdicts for a few named bills only. */
export function auditFast(state: AppState, ids: string[], asOf = today()): Audits {
  const baseline = baselinePolicy(state);
  return Object.assign({}, ...ids.map((id) => auditAllUncached(state, baseline, asOf, id, "fast"))) as Audits;
}

export function auditAllUncached(state: AppState, baseline: BaselinePolicy, asOf = today(), only?: string, stage: "full" | "fast" = "full"): Audits {
  const contextFor = auditContexts(state, baseline, asOf);
  const out: Audits = {};
  for (const inv of state.invoices) {
    if (only !== undefined && inv.id !== only) continue;
    const ctx = contextFor(inv);
    out[inv.id] = stage === "fast" ? fastResult(inv, ctx) : auditCached(inv, ctx);
  }
  return out;
}

/** What each bill is checked against. One place, so a shadow reading of a bill is audited exactly as the saved one is. */
function auditContexts(state: AppState, baseline: BaselinePolicy, asOf: string): (inv: Invoice) => AuditContext {
  const baseConfig = configFromSettings(state.settings);
  // Per-vendor and per-category rules from Quant & Audit Controls: the vendor's own override beats its category's, which beats the workspace setting.
  const configs = new Map<string, ReturnType<typeof configFromSettings>>();
  const configFor = (vendorId: string, category?: string) => {
    if (!state.settings.quant || (!Object.keys(state.settings.quant.overrides?.vendors ?? {}).length && !Object.keys(state.settings.quant.overrides?.categories ?? {}).length)) return baseConfig;
    const key = `${vendorId}|${category ?? ""}`;
    let c = configs.get(key);
    if (!c) { c = configFromSettings(state.settings, { vendorId, category }); configs.set(key, c); }
    return c;
  };
  const vendorById = new Map(state.vendors.map((v) => [v.id, v]));
  // "Expected, remember this": a vendor-level exception switches that one check off for that vendor until it expires or is removed.
  const excepted = state.settings.exceptions.filter((e) => !e.expiresOn || e.expiresOn >= asOf);
  const bills = auditedBills(state.invoices); // credit notes are tracked, not audited, and are not price history; simulated invoices are invented, so they are never evidence about real ones
  return (inv) => {
    const config = configFor(inv.vendorId, vendorById.get(inv.vendorId)?.category);
    let ctx = {
      today: asOf, invoices: bills, baseline, contractRates: state.contractRates,
      vendor: vendorById.get(inv.vendorId), medical: state.medicalBills?.[inv.id], config: inv.isCredit ? { ...config, disabledRules: RULES.map((r) => r.id) } : excepted.length ? { ...config, disabledRules: [...new Set([...config.disabledRules, ...excepted.filter((e) => e.vendorId === inv.vendorId).map((e) => e.ruleId)])] } : config,
    };
    // A vendor with a record of hard errors gets tighter price thresholds.
    if (!inv.isCredit && vendorTrust(inv.vendorName, ctx, inv).watch) ctx = { ...ctx, config: { ...ctx.config, sensitivityScale: ctx.config.sensitivityScale * WATCH_SCALE } };
    return ctx;
  };
}

/** The dispute interval for a bill whose figures or credits are in doubt, or null when its findings' own amounts stand. */
export function disputeRangeFor(state: AppState, invoiceId: string): DisputeInterval | null {
  const inv = state.invoices.find((i) => i.id === invoiceId);
  if (!inv || inv.isCredit || inv.voided || isSimulated(inv)) return null;
  const ctx = auditContexts(state, baselinePolicy(state), today())(inv);
  // A finding the person dismissed or settled is not disputed under any reading.
  return disputeRange(inv, ctx, pendingCreditMinor(state, inv), (id) => !["dismissed", "resolved"].includes(state.decisions[id] ?? "open") && !RESOLVED.has(recoveryByFinding(state).get(id)?.status as never));
}

/** The audit of one invoice as of a given day, from the same inputs as the full audit. Used to replay audit receipts. */
export const auditOne = (state: AppState, invoiceId: string, asOf: string): AuditResult | null => auditAllUncached(state, baselinePolicy(state), asOf, invoiceId)[invoiceId] ?? null;

/** The bills the checks see. One array per invoice list, so per-history memos survive from one audit to the next. */
const billsCache = new WeakMap<Invoice[], Invoice[]>();
function auditedBills(all: Invoice[]): Invoice[] {
  let b = billsCache.get(all);
  if (!b) billsCache.set(all, (b = all.filter((i) => !i.isCredit && !isSimulated(i) && !i.voided)));
  return b;
}

const RESOLVED = new Set(["recovered", "credit_issued", "dismissed"]);

/** Per-state lookups, built once per array identity (state is replaced, never edited) so isOpen is O(1) instead of scanning recovery per finding. */
const recoveryIndex = new WeakMap<RecoveryRecord[], { n: number; byFinding: Map<string, RecoveryRecord> }>();
function recoveryByFinding(state: AppState): Map<string, RecoveryRecord> {
  const hit = recoveryIndex.get(state.recovery);
  if (hit && hit.n === state.recovery.length) return hit.byFinding;
  const byFinding = new Map<string, RecoveryRecord>();
  for (const r of state.recovery) if (r.findingId !== undefined && !byFinding.has(r.findingId)) byFinding.set(r.findingId, r); // first match, like Array.find
  recoveryIndex.set(state.recovery, { n: state.recovery.length, byFinding });
  return byFinding;
}
const invoiceVendorIndex = new WeakMap<AppState["invoices"], { n: number; byId: Map<string, string> }>();
function vendorOfInvoice(state: AppState, invoiceId: string): string | undefined {
  let hit = invoiceVendorIndex.get(state.invoices);
  if (!hit || hit.n !== state.invoices.length) {
    const byId = new Map<string, string>();
    for (const i of state.invoices) if (!byId.has(i.id)) byId.set(i.id, i.vendorId);
    hit = { n: state.invoices.length, byId };
    invoiceVendorIndex.set(state.invoices, hit);
  }
  return hit.byId.get(invoiceId);
}

/** Signature for recurring vendor fee patterns so dismissing an agreed fee suppresses future repeats for that vendor. */
function feeSignature(state: AppState, f: AuditFinding): string | null {
  if (f.ruleId !== "unexpected_fee") return null;
  const vendorId = vendorOfInvoice(state, f.invoiceId) ?? f.invoiceId;
  const label = f.title.split(":")[0] ?? f.title;
  return `${vendorId}::${f.ruleId}::${normalizeDescription(label)}::${normalizeDescription(f.actual)}`;
}

const sigCache = new WeakMap<Audits, { decisions: AppState["decisions"]; invoices: AppState["invoices"]; sigs: Set<string> }>();
function dismissedFeeSignatures(state: AppState, audits?: Audits): Set<string> {
  if (!audits) return new Set();
  const hit = sigCache.get(audits);
  if (hit && hit.decisions === state.decisions && hit.invoices === state.invoices) return hit.sigs;
  const sigs = new Set<string>();
  for (const res of Object.values(audits)) {
    for (const f of res.findings) {
      if (state.decisions[f.id] === "dismissed") {
        const sig = feeSignature(state, f);
        if (sig) sigs.add(sig);
      }
    }
  }
  sigCache.set(audits, { decisions: state.decisions, invoices: state.invoices, sigs });
  return sigs;
}

/** A finding is "open" until the user dismisses it, its recovery record is resolved, or the user already dismissed the exact same fee pattern for this vendor. */
export function isOpen(state: AppState, f: AuditFinding, audits?: Audits): boolean {
  if (f.informational) return false; // a notice about the document, not something to resolve
  if (state.decisions[f.id] === "dismissed" || state.decisions[f.id] === "resolved") return false;
  const rec = recoveryByFinding(state).get(f.id);
  if (rec && RESOLVED.has(rec.status)) return false;
  // An explicit "open" or "confirmed" from the person wins over suppression by a look-alike dismissal, so Reopen works.
  if (audits && !state.decisions[f.id]) {
    const sig = feeSignature(state, f);
    if (sig && dismissedFeeSignatures(state, audits).has(sig)) return false;
  }
  return true;
}

export function openFindings(state: AppState, audits: Audits): AuditFinding[] {
  return Object.values(audits).flatMap((a) => a.findings).filter((f) => isOpen(state, f, audits));
}

export function effectiveClassification(state: AppState, a: AuditResult, audits?: Audits): Classification {
  const open = a.findings.filter((f) => isOpen(state, f, audits));
  if (open.some((f) => f.classification === "LIKELY_ERROR")) return "LIKELY_ERROR";
  if (open.length) return "REVIEW_NEEDED";
  return closureOf(state, a.invoiceId).length ? "REVIEW_NEEDED" : "CLEAR";
}

const byIdCache = new WeakMap<Invoice[], Map<string, Invoice>>();
/** What is still open around a bill with no findings (credits, statements), so it does not read as clean. */
export function closureOf(state: AppState, invoiceId: string): string[] {
  let byId = byIdCache.get(state.invoices);
  if (!byId) byIdCache.set(state.invoices, (byId = new Map(state.invoices.map((i) => [i.id, i]))));
  const inv = byId.get(invoiceId);
  return inv ? closureBlocks(state, inv, savedStatements()) : [];
}

export function invoiceSort(a: Invoice, b: Invoice) {
  return (parseISO(b.date) ?? 0) - (parseISO(a.date) ?? 0) || b.createdAt - a.createdAt || b.id.localeCompare(a.id);
}

export interface DashboardMetrics {
  currency: Currency;
  /** Currency of the `monthly` series: the home currency, or the one the real invoices are actually in when none are in the home currency. */
  spendCurrency: Currency;
  /** Real invoices in other currencies, not in the chart. */
  otherCurrencySpendInvoices: number;
  invoicesChecked: number;
  potentialOvercharges: Decimal;
  excludedCurrencies: number;
  /** At-stake per currency (preferred first). Never summed across currencies. */
  atStake: CurrencyTotal[];
  recovered: Decimal;
  recoveryStats: RecoveryStats;
  needsReview: Invoice[];
  /** `flagged` = spend on invoices that still carry an open anomaly (re-sent copies counted once). */
  monthly: { label: string; total: number; flagged: number }[];
}

/** Re-sent copies of one bill collapse to the latest copy; `flagged` is true if any copy carried an open finding. */
export function dedupeCopies(invoices: Invoice[], flaggedIds: Set<string> = new Set()): { invoice: Invoice; flagged: boolean; ids: string[] }[] {
  const grouped = new Map<string, { invoice: Invoice; flagged: boolean; ids: string[] }[]>();
  const chronological = [...invoices].sort((a, b) =>
      (parseISO(a.date) ?? 0) - (parseISO(b.date) ?? 0) || a.createdAt - b.createdAt || a.id.localeCompare(b.id),
  );
  for (const i of chronological) {
    const number = normalizeInvoiceNumber(i.number);
    // An absent number cannot identify a resend; keep each such invoice separate.
    const key = `${i.vendorId}|${number || `invoice:${i.id}`}`;
    const candidates = grouped.get(key) ?? [];
    const existing = number ? candidates.find((group) => isDuplicateCopy(group.invoice, i)) : undefined;
    if (existing) { existing.invoice = i; existing.flagged ||= flaggedIds.has(i.id); existing.ids.push(i.id); }
    else candidates.push({ invoice: i, flagged: flaggedIds.has(i.id), ids: [i.id] });
    grouped.set(key, candidates);
  }
  return [...grouped.values()].flat();
}

export interface OwedBill { bill: Invoice; ids: string[] }

/**
 * Unpaid bills as they are actually owed. A re-sent copy is the same bill: it is listed once, under its earliest copy, and is
 * not owed at all once any copy is paid. A copy whose duplicate finding the person dismissed is a bill of its own.
 * Credit notes, voided bills and scripted examples are never owed.
 */
export function owedBills(invoices: Invoice[], decisions: AppState["decisions"] = {}): OwedBill[] {
  const real = invoices.filter((i) => !i.isCredit && !isSimulated(i) && !i.voided);
  const distinct = new Set(Object.entries(decisions).filter(([id, d]) => d === "dismissed" && id.includes("duplicate_invoice")).map(([id]) => id.split(":")[0]));
  const byId = new Map(real.map((i) => [i.id, i]));
  const groups = [...dedupeCopies(real.filter((i) => !distinct.has(i.id))), ...real.filter((i) => distinct.has(i.id)).map((i) => ({ invoice: i, ids: [i.id] }))];
  return groups.flatMap(({ ids }) => {
    const members = ids.map((id) => byId.get(id)!); // oldest first
    if (members.some((m) => m.paymentStatus === "paid")) return [];
    if (D(members[0].total).isNegative()) return []; // a credit balance is money owed to you, not a payable
    // A part payment recorded on any copy is a payment on the one bill.
    const best = members.reduce((a, m) => (D(m.paidAmount ?? "0").gt(D(a.paidAmount ?? "0")) ? m : a), members[0]);
    return [{ bill: best.paidAmount && best !== members[0] ? { ...members[0], paidAmount: best.paidAmount } : members[0], ids }];
  });
}

/** Bills past their due date and still unpaid. A re-sent copy is the same bill, so it counts once; credits and scripted examples never count. */
export function pastDueCount(state: AppState, asOf?: string): number {
  return owedBills(state.invoices, state.decisions).filter(({ bill }) => paymentStatusAt(bill, asOf) === "overdue").length;
}

/** Once the person has a bill of their own, headline numbers are theirs alone: the sample bills stay in the list but never count towards them. */
export function headlineState(input: AppState): AppState {
  const own = input.invoices.some((i) => i.source !== undefined && i.source !== "demo" && !i.isCredit && !isSimulated(i));
  return own ? { ...input, invoices: input.invoices.filter((i) => i.source !== "demo"), recovery: input.recovery.filter((r) => r.source !== "demo") } : input;
}

export function dashboardMetrics(input: AppState, audits: Audits, monthCount = 6): DashboardMetrics {
  const state = headlineState(input);
  const currency = state.settings.currency;
  const open = openFindings(state, audits);
  const stake = atStakeByCurrency(state, audits);
  const potential = stake.totals.find((t) => t.currency === currency)?.amount ?? D(0);
  const excluded = stake.totals.filter((t) => t.currency !== currency).reduce((n, t) => n + t.invoices, 0);
  const rec = recoveryStats(state.recovery, currency, state);
  const needsReview = state.invoices
    .filter((i) => !i.isCredit && !isSimulated(i) && !i.voided && effectiveClassification(state, audits[i.id], audits) !== "CLEAR")
    .sort(invoiceSort);

  // last N (default 6) calendar months ending at the latest invoice month
  const real = state.invoices.filter((i) => !i.isCredit && !isSimulated(i) && !i.voided);
  // With nothing in the home currency the trend would be six flat zeros; chart the currency that has the most real invoices instead (never mixed).
  const counts = new Map<Currency, number>();
  for (const i of real) counts.set(i.currency, (counts.get(i.currency) ?? 0) + 1);
  const spendCurrency = counts.has(currency) || counts.size === 0 ? currency : [...counts.entries()].sort((a, b) => b[1] - a[1])[0][0];
  const currencyInvoices = real.filter((i) => i.currency === spendCurrency); // credits and scripted examples are not real spend
  const latest = currencyInvoices.reduce((m, i) => Math.max(m, parseISO(i.date) ?? 0), 0) || Date.now();
  const end = new Date(latest);
  const months: { key: string; label: string; total: Decimal; flagged: Decimal }[] = [];
  for (let k = monthCount - 1; k >= 0; k--) {
    const d = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth() - k, 1));
    months.push({ key: d.toISOString().slice(0, 7), label: d.toLocaleString("en", { month: "short", timeZone: "UTC" }), total: D(0), flagged: D(0) });
  }
  const flaggedInvoices = new Set(open.map((f) => f.invoiceId));
  const groups = dedupeCopies(currencyInvoices, flaggedInvoices);
  const credited = creditedByInvoice(state); // a bill reversed by a credit note is spend only for what was kept
  for (const { invoice, flagged, ids } of groups) {
    const m = months.find((x) => x.key === invoice.date.slice(0, 7));
    const kept = D(invoice.total).minus(creditedForCopies(credited, ids, invoice.total));
    if (m) { m.total = m.total.plus(kept); if (flagged) m.flagged = m.flagged.plus(kept); }
  }
  return {
    currency, spendCurrency, otherCurrencySpendInvoices: real.length - currencyInvoices.length, invoicesChecked: state.invoices.filter((i) => !i.isCredit && !isSimulated(i) && !i.voided).length, potentialOvercharges: potential, excludedCurrencies: excluded, atStake: stake.totals,
    recovered: rec.recovered, recoveryStats: rec, needsReview, monthly: months.map((m) => ({ label: m.label, total: m.total.toNumber(), flagged: m.flagged.toNumber() })),
  };
}

export interface VendorStats {
  vendor: Vendor;
  invoices: Invoice[]; // newest first, all copies
  unique: Invoice[]; // oldest first, re-sends removed, latest invoice's currency only
  otherCurrencyInvoices: number; // invoices excluded from the statistics because of a different currency
  invoiceCount: number;
  average: Decimal | null; // average of charges before the latest
  latest: Invoice | null;
  /** Change in net price (ex fees/tax) vs previous invoice (fixed) or prior average (usage-based). */
  changePct: number | null;
  trend: "up" | "down" | "flat";
  lastInvoiceDate: string | null;
  status: "Needs review" | "Price change" | "Building baseline" | "Stable" | "Paused";
  openFindings: AuditFinding[];
}

export function vendorStats(state: AppState, audits: Audits): VendorStats[] {
  return state.vendors.map((vendor) => {
    const all = state.invoices.filter((i) => i.vendorId === vendor.id && !i.isCredit && !isSimulated(i) && !i.voided);
    const copyGroups = new Map<string, Invoice[]>(), copyIds = new Map<string, string[]>();
    for (const i of [...all].sort((a, b) => (parseISO(a.date) ?? 0) - (parseISO(b.date) ?? 0) || a.createdAt - b.createdAt || a.id.localeCompare(b.id))) {
      const number = normalizeInvoiceNumber(i.number);
      const key = `${i.currency}|${number || `invoice:${i.id}`}`;
      const copies = copyGroups.get(key) ?? [];
      const duplicateIndex = number ? copies.findIndex((copy) => isDuplicateCopy(copy, i)) : -1;
      // A credit note may be matched to any of the copies, so the one kept remembers them all.
      copyIds.set(i.id, [...(duplicateIndex >= 0 ? copyIds.get(copies[duplicateIndex].id)! : []), i.id]);
      if (duplicateIndex >= 0) copies[duplicateIndex] = i;
      else copies.push(i);
      copyGroups.set(key, copies);
    }
    const unique = [...copyGroups.values()].flat().sort((a, b) => (parseISO(a.date) ?? 0) - (parseISO(b.date) ?? 0) || a.createdAt - b.createdAt || a.id.localeCompare(b.id));
    // Statistics only ever compare amounts in one currency: that of the most recent invoice.
    const newest = unique[unique.length - 1] ?? null;
    const series = newest ? unique.filter((i) => i.currency === newest.currency) : [];
    const latest = series[series.length - 1] ?? null;
    // The baseline leaves out confirmed overcharges and dismissed one-off spikes, and counts credited bills net of the credit.
    const policy = baselinePolicy(state), credited = creditedByInvoice(state);
    const prior = series.slice(0, -1).filter((i) => !policy.exclude.has(i.id)).map((i) => policy.adjusted.get(i.id) ?? i);
    const average = prior.length ? sum(prior.map((i) => D(i.total).minus(creditedForCopies(credited, copyIds.get(i.id) ?? [i.id], i.total)))).div(prior.length) : null;
    let changePct: number | null = null;
    if (latest && prior.length) {
      // Net pricing (before fees and tax), so a new fee or an arithmetic slip isn't reported as a price change.
      const nets = prior.map(netOf);
      const ref = vendor.billing === "variable" ? sum(nets).div(nets.length) : nets[nets.length - 1];
      changePct = ref.isZero() ? null : pct(netOf(latest).minus(ref), ref).toDecimalPlaces(1).toNumber();
    }
    const open = all.flatMap((i) => audits[i.id]?.findings ?? []).filter((f) => isOpen(state, f, audits));
    const variableLimit = vendor.billing === "variable" ? 15 : 5;
    const status: VendorStats["status"] = !vendor.monitoring.enabled ? "Paused"
      : open.length ? "Needs review"
      : changePct !== null && changePct >= variableLimit ? "Price change"
      : series.length < 3 ? "Building baseline" : "Stable";
    return {
      vendor, invoices: [...all].sort(invoiceSort), unique: series, otherCurrencyInvoices: unique.length - series.length, invoiceCount: all.length, average, latest, changePct,
      trend: changePct === null || Math.abs(changePct) < 2 ? "flat" : changePct > 0 ? "up" : "down",
      lastInvoiceDate: all.length ? all.map((i) => i.date).sort().pop()! : null, status, openFindings: open,
    };
  });
}

export function detectRecurring(unique: Invoice[]): { monthly: Decimal; nextExpected: string } | null {
  if (unique.length < 3) return null;
  const gaps = unique.slice(1).map((inv, i) => daysBetween(parseISO(unique[i].date)!, parseISO(inv.date)!));
  if (!gaps.every((g) => g >= 25 && g <= 35)) return null;
  const totals = unique.map((i) => D(i.total));
  const avg = sum(totals).div(totals.length);
  if (avg.isZero()) return null;
  if (!totals.every((t) => t.minus(avg).abs().div(avg).lte("0.25"))) return null;
  const last = parseISO(unique[unique.length - 1].date)!;
  const next = new Date(last + 30 * 86_400_000).toISOString().slice(0, 10);
  return { monthly: D(unique[unique.length - 1].total), nextExpected: next };
}

export interface RecoveryStats {
  /** Still to collect: flagged, disputed, awaiting a reply, or a credit issued but not yet applied. */
  potential: Decimal;
  disputed: Decimal;
  /** The rest of `potential`: not raised with the vendor yet. potential = notRaised + disputed + promisedOutstanding. */
  notRaised: Decimal;
  /** Money actually received: refunds paid and credits applied (status "recovered"). */
  recovered: Decimal;
  /** Of `recovered`: refund money the user reports as received, and credit the user reports as applied. Both are self-reported. */
  received: Decimal;
  applied: Decimal;
  /** Promised by the vendor and not yet applied or received. */
  promisedOutstanding: Decimal;
  /** Credits the vendor has issued that haven't been applied/received yet (status "credit_issued"). */
  pendingCredit: Decimal;
  pendingCreditCount: number;
  /** Share of *closed* cases that paid out. Pending credits are not closed, so they count neither way. */
  rate: number | null;
  resolved: number;
  won: number;
}

const FURTHEST = ["credit_issued", "vendor_responded", "disputed", "flagged"];
/**
 * What each open case may still add to the totals. Findings on one bill can overlap (a repeat bill and a price rise on it), so the cases on a
 * bill never add up to more than that bill, counted from the furthest along. A case never raised whose finding you have since called fine or
 * settled adds nothing. The cases themselves are not changed.
 */
function openLeft(figs: { r: RecoveryRecord; f: ReturnType<typeof caseFigures> }[], state?: Pick<AppState, "invoices" | "decisions">): Map<string, Decimal> {
  const totals = new Map((state?.invoices ?? []).map((i) => [i.id, D(i.total)]));
  const room = new Map<string, Decimal>();
  for (const { r, f } of figs) { const t = r.invoiceId ? totals.get(r.invoiceId) : undefined; if (t?.gt(0)) room.set(r.invoiceId!, Decimal.max((room.get(r.invoiceId!) ?? t).minus(f.resolved), 0)); }
  const out = new Map<string, Decimal>();
  for (const { r, f } of [...figs].sort((a, b) => FURTHEST.indexOf(a.r.status) - FURTHEST.indexOf(b.r.status))) {
    const decided = r.findingId ? state?.decisions[r.findingId] : undefined;
    if (!FURTHEST.includes(r.status) || (r.status === "flagged" && (decided === "dismissed" || decided === "resolved"))) continue;
    let left = Decimal.max(f.claimed.minus(f.resolved), 0);
    const cap = r.invoiceId ? room.get(r.invoiceId) : undefined;
    if (cap) { left = Decimal.min(left, cap); room.set(r.invoiceId!, cap.minus(left)); }
    out.set(r.id, left);
  }
  return out;
}

/** Single source of truth for recovery figures. The dashboard and the tracker must both use this. */
export function recoveryStats(records: RecoveryRecord[], currency: Currency, state?: Pick<AppState, "invoices" | "decisions">): RecoveryStats {
  const mine = records.filter((r) => r.currency === currency);
  const figs = mine.map((r) => ({ r, f: caseFigures(r) }));
  const OPEN = ["flagged", "disputed", "vendor_responded", "credit_issued"];
  // Open cases count only what has not arrived yet; whatever arrived (applied credit or refund) moves to "recovered".
  const counted = openLeft(figs, state);
  const left = (st: string[]) => sum(figs.filter(({ r }) => st.includes(r.status)).map(({ r }) => counted.get(r.id) ?? D(0)));
  const won = mine.filter((r) => r.status === "recovered").length;
  const resolved = won + mine.filter((r) => r.status === "dismissed").length;
  return {
    potential: left(OPEN),
    disputed: left(["disputed", "vendor_responded"]),
    notRaised: left(["flagged"]),
    recovered: sum(figs.map(({ f }) => f.resolved)),
    received: sum(figs.map(({ f }) => f.received)),
    applied: sum(figs.map(({ f }) => f.applied)),
    promisedOutstanding: sum(figs.filter(({ r }) => r.status === "credit_issued").map(({ f }) => f.outstanding)),
    pendingCredit: sum(figs.filter(({ r }) => r.status === "credit_issued").map(({ f }) => f.outstanding)),
    pendingCreditCount: figs.filter(({ r, f }) => r.status === "credit_issued" && f.outstanding.gt(0)).length,
    rate: resolved ? Math.round((won / resolved) * 100) : null,
    resolved, won,
  };
}

/** Shared wording so both screens describe the numbers identically. */
export function pendingCreditNote(s: RecoveryStats, fmt: (d: Decimal) => string): string | null {
  return s.pendingCreditCount ? `${fmt(s.pendingCredit)} in credit issued, not yet applied` : null;
}

export interface QueueItem { finding: AuditFinding; invoice: Invoice }

/** Open anomalies, most urgent first: unpaid before paid, then severity, then earliest due date, then amount at risk. */
export function actionQueue(state: AppState, audits: Audits): QueueItem[] {
  const byId = new Map(state.invoices.map((i) => [i.id, i]));
  const sev = { high: 0, medium: 1, low: 2 } as const;
  return Object.values(audits).flatMap((a) => a.findings).filter((f) => isOpen(state, f, audits))
    .flatMap((finding) => { const invoice = byId.get(finding.invoiceId); return invoice && !isSimulated(invoice) ? [{ finding, invoice }] : []; })
    .sort((a, b) =>
      Number(paymentStatusAt(a.invoice) === "paid") - Number(paymentStatusAt(b.invoice) === "paid")
      || Number(Boolean(b.invoice.medical)) - Number(Boolean(a.invoice.medical)) // medical bills first: a mistake there costs the most
      || sev[a.finding.severity] - sev[b.finding.severity]
      // Within the same severity, the most money first; the nearer due date only breaks a tie.
      || D(b.finding.amountAtRisk).comparedTo(D(a.finding.amountAtRisk))
      || a.invoice.dueDate.localeCompare(b.invoice.dueDate));
}

export type Urgency = "overdue" | "soon" | "later" | "paid";
export interface NextAction {
  id: string;
  kind: "invoice" | "followup";
  urgency: Urgency;
  severity: "high" | "medium" | "low";
  vendorName: string;
  /** Why it matters, in plain words. */
  reason: string;
  /** Possible (not confirmed) amount, always in its own currency. Null when no amount is evidenced. */
  amount: { value: string; currency: Currency } | null;
  /** Days until due (negative = overdue) for invoices, days since last update for follow-ups. */
  days: number | null;
  /** Follow-ups: true when `days` counts days past a date the user set, false when it counts days of silence. */
  dated?: boolean;
  findings: number;
  href: string;
  cta: string;
}

const DAY = 86_400_000;
/** Whole calendar days since the last recorded contact: the same figure the dispute drawer shows. */
const quietDays = (c: RecoveryRecord, now: number) => caseAging(c, localDay(now)).daysQuiet;
const SEV = { high: 0, medium: 1, low: 2 } as const;
const TIER = { overdue: 0, soon: 1, later: 2, paid: 3 } as const;

/**
 * One ranked list for the dashboard: one row per invoice (its open findings are rolled up, never listed twice) plus
 * disputes that have gone quiet. Unpaid and overdue come first, then severity, then the larger amount, but amounts are
 * only compared inside one currency, so nothing is ever converted or added across currencies.
 */
export function nextActions(state: AppState, audits: Audits, now = Date.now()): NextAction[] {
  const out: NextAction[] = [];
  const soonDays = state.settings.reminders.dueWithinDays;
  const todayMs = parseISO(today()) ?? 0;
  for (const inv of state.invoices) {
    if (inv.isCredit || isSimulated(inv) || inv.voided) continue;
    const open = (audits[inv.id]?.findings ?? []).filter((f) => isOpen(state, f, audits));
    if (!open.length) continue;
    const status = paymentStatusAt(inv);
    // Already paid and every open finding has its own case: the case carries the next step, so the invoice would be a second queue entry.
    if (status === "paid" && open.every((f) => state.recovery.some((r) => r.findingId === f.id && r.status !== "dismissed"))) continue;
    const dueMs = parseISO(inv.dueDate);
    const days = dueMs === null ? null : Math.round((dueMs - todayMs) / DAY);
    const urgency: Urgency = status === "paid" ? "paid" : status === "overdue" || (days !== null && days < 0) ? "overdue" : days !== null && days <= soonDays ? "soon" : "later";
    const severity = open.reduce<"high" | "medium" | "low">((m, f) => (SEV[f.severity] < SEV[m] ? f.severity : m), "low");
    const exposure = invoiceExposure(open, inv.total);
    const top = [...open].sort((a, b) => SEV[a.severity] - SEV[b.severity])[0];
    const more = open.length > 1 ? ` and ${open.length - 1} more` : "";
    out.push({
      id: `inv:${inv.id}`, kind: "invoice", urgency, severity, vendorName: inv.vendorName,
      reason: `${top.title}${more}`,
      amount: exposure.gt(0) ? { value: exposure.toFixed(2), currency: inv.currency } : null,
      days, findings: open.length,
      href: findingHref(inv.id, top.id),
      cta: urgency === "paid" ? "Review and ask for a refund" : "Review before paying",
    });
  }
  // Medical bills: one entry for a bill still waiting on the person's checks (unless a finding already put it in the list), and dates they entered.
  for (const inv of state.invoices) {
    if (!inv.medical || inv.isCredit || isSimulated(inv) || inv.voided) continue;
    const med = withDetected(inv, state.medicalBills?.[inv.id] ?? emptyMedical());
    const dueMs = parseISO(inv.dueDate);
    const days = dueMs === null ? null : Math.round((dueMs - todayMs) / DAY);
    if (inv.paymentStatus !== "paid" && needsChecks(med) && !out.some((a) => a.id === `inv:${inv.id}`)) {
      const status = paymentStatusAt(inv);
      out.push({ id: `inv:${inv.id}`, kind: "invoice", urgency: status === "overdue" || (days !== null && days < 0) ? "overdue" : days !== null && days <= soonDays ? "soon" : "later", severity: "medium", vendorName: inv.vendorName,
        reason: `Medical bill waiting on you: ${missingShort(med).join(" and ")}`, amount: null, days, findings: 0, href: `/invoices/${inv.id}`, cta: "Check this bill" });
    }
    for (const d of med.deadlines) {
      const st = deadlineState(d, today(), soonDays);
      if (st.status === "later") continue;
      out.push({ id: `med:${inv.id}:${d.id}`, kind: "followup", urgency: st.status === "overdue" ? "overdue" : "soon", severity: "high", vendorName: inv.vendorName,
        reason: `${d.label} (${fmtDate(d.date)}, ${deadlineWhen(st.days)}). Source you gave: ${d.source}`, amount: null, days: -st.days, dated: true, findings: 0, href: `/invoices/${inv.id}`, cta: "Open the bill" });
    }
  }
  const replyAfter = state.settings.reminders.replyAfterDays;
  for (const c of state.recovery) {
    if (c.status === "dismissed" || c.status === "recovered") continue;
    const href = `/disputes?case=${encodeURIComponent(c.id)}`;
    const figs = caseFigures(c);
    const owed = figs.outstanding.gt(0) ? figs.outstanding : Decimal.max(figs.claimed.minus(figs.resolved), 0);
    const amount = owed.gt(0) ? { value: owed.toFixed(2), currency: c.currency } : null;
    // A follow-up date the user set (or an expected refund date that passed) comes first.
    const step = caseNextAction(c, today());
    if (step && step.overdueDays > 0) {
      out.push({ id: `case:${c.id}`, kind: "followup", urgency: "overdue", severity: "medium", vendorName: c.vendorName, reason: `${step.label}. ${c.title}`, amount, days: step.overdueDays, dated: true, findings: 0, href, cta: c.status === "credit_issued" ? "Check whether it arrived" : "Follow up with the vendor" });
      continue;
    }
    if (c.status !== "disputed" || c.followUpDate) continue; // a dated follow-up that is not due yet is not a nudge
    const quiet = quietDays(c, now);
    if (quiet < replyAfter) continue;
    out.push({ id: `case:${c.id}`, kind: "followup", urgency: "overdue", severity: "medium", vendorName: c.vendorName, reason: `Dispute with no contact for ${quiet} days: ${c.title}`, amount, days: quiet, dated: false, findings: 0, href, cta: "Follow up with the vendor" });
  }
  const awake = out.filter((a) => !isSnoozed(state.snoozes, a.id, today()));
  return awake.sort((a, b) =>
    TIER[a.urgency] - TIER[b.urgency]
    || SEV[a.severity] - SEV[b.severity]
    // Amounts are only comparable inside one currency, so group by currency first: a consistent order, with no cross-currency comparison.
    || (a.amount?.currency ?? "").localeCompare(b.amount?.currency ?? "")
    || (a.amount && b.amount ? D(b.amount.value).comparedTo(D(a.amount.value)) : 0)
    || (a.days ?? 9999) - (b.days ?? 9999));
}

export interface VendorStake { vendorId: string; vendorName: string; amount: Decimal; findings: number }

/** Amount at stake per vendor (only findings in `currency`, nothing converted), largest first. */
export function stakeByVendor(queue: QueueItem[], currency: Currency): VendorStake[] {
  const by = new Map<string, VendorStake>();
  const perInvoice = new Map<string, { invoice: Invoice; findings: AuditFinding[] }>();
  for (const { finding, invoice } of queue) {
    if (invoice.currency !== currency) continue;
    const group = perInvoice.get(invoice.id) ?? { invoice, findings: [] };
    group.findings.push(finding);
    perInvoice.set(invoice.id, group);
  }
  for (const { invoice, findings } of perInvoice.values()) {
    const amount = invoiceExposure(findings, invoice.total);
    if (!amount.gt(0)) continue;
    const cur = by.get(invoice.vendorId) ?? { vendorId: invoice.vendorId, vendorName: invoice.vendorName, amount: D(0), findings: 0 };
    cur.amount = cur.amount.plus(amount); cur.findings += findings.length;
    by.set(invoice.vendorId, cur);
  }
  return [...by.values()].sort((a, b) => b.amount.comparedTo(a.amount));
}

/**
 * What is really at stake on one invoice. Several findings can describe the SAME money (a bad line total also makes the
 * subtotal and total wrong; a duplicate invoice makes every other finding on it moot), so summing them inflates exposure.
 * Rules: a duplicate invoice covers the whole total; arithmetic findings are one cascade, so only the largest counts;
 * rules that flag the same line (agreed rate, price history, fee) count the largest once; every other rule adds up. Never more than the invoice total.
 */
export function invoiceExposure(open: AuditFinding[], invoiceTotal: string): Decimal {
  const total = D(invoiceTotal);
  if (open.some((f) => f.ruleId === "duplicate_invoice" && D(f.amountAtRisk).gt(0))) return total;
  const arithmetic = open.filter((f) => f.ruleId === "arithmetic").reduce((m, f) => (D(f.amountAtRisk).gt(m) ? D(f.amountAtRisk) : m), D(0));
  // A rise over earlier bills (or over the expected total) already contains the agreed-rate and fee overcharges behind it: count the larger, not both.
  const isRise = (f: AuditFinding) => f.ruleId === "price_history" || !!f.id?.endsWith(":contract_rate:expected-amount");
  const sameMoney = (f: AuditFinding) => f.ruleId === "contract_rate" || f.ruleId === "price_history" || f.ruleId === "unexpected_fee";
  const perLine = new Map<string, Decimal>();
  for (const f of open) if (f.lineId && sameMoney(f)) perLine.set(f.lineId, Decimal.max(perLine.get(f.lineId) ?? D(0), D(f.amountAtRisk)));
  const whole = open.filter((f) => !(f.lineId && sameMoney(f)));
  const rise = whole.filter(isRise).reduce((m, f) => (D(f.amountAtRisk).gt(m) ? D(f.amountAtRisk) : m), D(0));
  const behind = sum([...perLine.values(), ...whole.filter((f) => !isRise(f) && (f.ruleId === "contract_rate" || f.ruleId === "unexpected_fee")).map((f) => D(f.amountAtRisk))]);
  // The price-history rise compares charges without fees, so a fee is money on top of it. An expected-total rise already holds the fees.
  const fees = sum(open.filter((f) => f.ruleId === "unexpected_fee").map((f) => D(f.amountAtRisk)));
  const history = whole.filter((f) => f.ruleId === "price_history").reduce((m, f) => (D(f.amountAtRisk).gt(m) ? D(f.amountAtRisk) : m), D(0));
  const rest = sum(open.filter((f) => !isRise(f) && !["arithmetic", "contract_rate", "unexpected_fee"].includes(f.ruleId)).map((f) => D(f.amountAtRisk)));
  const exposure = arithmetic.plus(rest).plus(Decimal.max(rise, behind, history.gt(0) ? history.plus(fees) : D(0)));
  return total.isNegative() ? D(0) : total.gt(0) && exposure.gt(total) ? total : exposure;
}

export interface FindingTotals { open: Decimal; resolved: Decimal; dismissed: Decimal; openCount: number; resolvedCount: number; dismissedCount: number }

/** Open, resolved-with-vendor and dismissed money on one invoice. Open uses the same overlap rules as the headline figure. */
export function findingTotals(state: AppState, findings: AuditFinding[], invoiceTotal: string, audits?: Audits): FindingTotals {
  const real = findings.filter((f) => !f.informational);
  const open = real.filter((f) => isOpen(state, f, audits));
  // Suppressed by an identical dismissed fee counts as dismissed, not as resolved with the vendor.
  const sigs = dismissedFeeSignatures(state, audits);
  const dismissed = real.filter((f) => state.decisions[f.id] === "dismissed" || (!open.includes(f) && !state.decisions[f.id] && sigs.has(feeSignature(state, f) ?? "")));
  const resolved = real.filter((f) => !open.includes(f) && !dismissed.includes(f));
  return { open: invoiceExposure(open, invoiceTotal), resolved: invoiceExposure(resolved, invoiceTotal), dismissed: invoiceExposure(dismissed, invoiceTotal), openCount: open.length, resolvedCount: resolved.length, dismissedCount: dismissed.length };
}

export interface CurrencyTotal { currency: Currency; amount: Decimal; invoices: number }

export interface StakeSplit { currency: Currency; total: Decimal; disputed: Decimal; drafted: Decimal; noCase: Decimal }

/**
 * The money at stake, divided by what has been done about it. total = disputed + drafted + noCase to the cent, with the same
 * overlap rules as the headline: each part is what it adds on top of the ones before it. A case tied to a bill but to no
 * particular finding covers the whole bill.
 */
export function stakeSplit(state: AppState, audits: Audits): StakeSplit[] {
  const cases = state.recovery.filter((r) => r.status !== "dismissed");
  return atStakeByCurrency(state, audits).totals.map(({ currency, amount }) => {
    let disputed = D(0), filed = D(0);
    for (const inv of state.invoices) {
      if (inv.isCredit || isSimulated(inv) || inv.voided || inv.currency !== currency || !audits[inv.id]) continue;
      const open = audits[inv.id].findings.filter((f) => isOpen(state, f, audits));
      if (!open.length) continue;
      const caseFor = (f: AuditFinding) => cases.find((r) => r.findingId === f.id) ?? cases.find((r) => !r.findingId && r.invoiceId === inv.id);
      filed = filed.plus(invoiceExposure(open.filter((f) => caseFor(f)), inv.total));
      disputed = disputed.plus(invoiceExposure(open.filter((f) => { const c = caseFor(f); return c && c.status !== "flagged"; }), inv.total));
    }
    return { currency, total: amount, disputed, drafted: filed.minus(disputed), noCase: amount.minus(filed) };
  });
}

/** Money at stake per currency. Overbill never converts, so currencies are never added together. Preferred currency first. */
export function atStakeByCurrency(state: AppState, audits: Audits): { totals: CurrencyTotal[]; tone: "bad" | "warn" | null } {
  const map = new Map<Currency, CurrencyTotal>();
  let tone: "bad" | "warn" | null = null;
  for (const inv of state.invoices) {
    if (inv.isCredit || isSimulated(inv) || inv.voided) continue; // simulated figures are invented: never part of a money total
    const a = audits[inv.id];
    if (!a) continue;
    const open = a.findings.filter((f) => isOpen(state, f, audits));
    const amount = invoiceExposure(open, inv.total);
    if (!amount.gt(0)) continue;
    const t = map.get(inv.currency) ?? { currency: inv.currency, amount: D(0), invoices: 0 };
    map.set(inv.currency, { ...t, amount: t.amount.plus(amount), invoices: t.invoices + 1 });
    if (effectiveClassification(state, a, audits) === "LIKELY_ERROR") tone = "bad"; else tone ??= "warn";
  }
  const pref = state.settings.currency;
  const totals = [...map.values()].sort((a, b) => (a.currency === pref ? -1 : b.currency === pref ? 1 : b.amount.comparedTo(a.amount)));
  return { totals, tone };
}

const fmtShortDate = (t: number) => new Date(t).toISOString().slice(0, 10);

export interface Reminder { id: string; kind: "review" | "due" | "reply" | "renewal" | "credit"; text: string; href: string }

/** In-app reminders only (nothing is emailed or pushed). Each type honours its Settings toggle. */
export function activeReminders(state: AppState, audits: Audits, now = Date.now(), subs: Sub[] = [], covers: Record<string, string> = {}): Reminder[] {
  const r = state.settings.reminders;
  const out: Reminder[] = [];
  const day = 86_400_000;
  const vendors = new Map(state.vendors.map((v) => [v.id, v]));
  const canNotify = (vendorId: string) => {
    const vendor = vendors.get(vendorId);
    return !vendor || vendor.monitoring.notify;
  };
  const withOpen = state.invoices.filter((i) => canNotify(i.vendorId) && !isSimulated(i) && audits[i.id]?.findings.some((f) => isOpen(state, f, audits)));
  if (r.overdueReview) {
    const stale = withOpen.filter((i) => (now - i.createdAt) / day >= r.reviewAfterDays);
    if (stale.length) out.push({ id: `review:${stale.map((i) => i.id).sort().join(",")}`, kind: "review", text: `${stale.length} flagged invoice${stale.length === 1 ? " has" : "s have"} waited over ${r.reviewAfterDays} days for review`, href: "/invoices?status=attention" });
  }
  if (r.upcomingDue) {
    for (const i of withOpen.filter((x) => x.paymentStatus !== "paid")) {
      const due = parseISO(i.dueDate);
      if (due === null) continue;
      const days = Math.round((due - (parseISO(today()) ?? due)) / day);
      if (days <= r.dueWithinDays) {
        const invoiceLabel = i.number.trim() ? ` ${i.number}` : "";
        const dueLabel = days < 0 ? `was due ${-days} day${days === -1 ? "" : "s"} ago` : days === 0 ? "is due today" : `is due in ${days} day${days === 1 ? "" : "s"}`;
        out.push({ id: `due:${i.id}:${i.dueDate}`, kind: "due", text: `${i.vendorName}${invoiceLabel} ${dueLabel}, with open findings`, href: `/invoices/${i.id}` });
      }
    }
  }
  if (r.upcomingDue) {
    // Renewals you entered: the date that matters is the notice deadline, not the renewal itself.
    for (const v of state.vendors) {
      const c = v.contract;
      const renew = c?.renewalDate ? parseISO(c.renewalDate) : null;
      if (!c || renew === null || !canNotify(v.id)) continue;
      const notice = c.noticeDays ?? 0;
      const toRenewal = Math.round((renew - (parseISO(today()) ?? renew)) / day);
      const toNotice = toRenewal - notice;
      if (toRenewal < 0 || toNotice > 30) continue;
      const when = toNotice > 0 ? `Decide by ${fmtShortDate(renew - notice * day)} (${toNotice} day${toNotice === 1 ? "" : "s"})` : `The notice period has started; renewal is in ${toRenewal} day${toRenewal === 1 ? "" : "s"}`;
      out.push({ id: `renewal:${v.id}:${c.renewalDate}`, kind: "renewal", text: `${v.name} renews on ${c.renewalDate}. ${when} if you want to cancel or renegotiate.`, href: vendorHref(v.id) });
    }
  }
  if (r.upcomingDue) {
    // Trials about to turn into a charge, and plans you want to cancel whose last day is near.
    for (const s of subs) {
      if (s.mark === "cancelled" || s.lapsed) continue;
      if (s.trialDaysLeft !== undefined && s.trialDaysLeft >= 0 && s.trialDaysLeft <= 7) out.push({ id: `trial:${s.key}:${s.trialEnds}`, kind: "renewal", text: `${s.name} trial ends ${s.trialDaysLeft === 0 ? "today" : `on ${s.trialEnds}`}. Cancel first if you don't want to be charged.`, href: "/subscriptions" });
      const left = Math.round(((parseISO(s.cutoffDate) ?? 0) - (parseISO(today()) ?? 0)) / day);
      if (s.mark === "cancel" && left >= 0 && left <= r.dueWithinDays) out.push({ id: `cancel:${s.key}:${s.cutoffDate}`, kind: "renewal", text: `Cancel ${s.name} by ${s.cutoffDate} to avoid the next charge`, href: "/subscriptions" });
    }
  }
  if (r.upcomingDue) {
    for (const i of state.invoices) {
      if (isSimulated(i) || !canNotify(i.vendorId)) continue;
      const end = parseISO(covers[i.id] ?? "");
      const left = end === null ? -1 : Math.round((end - (parseISO(today()) ?? 0)) / day);
      if (left >= 0 && left <= r.dueWithinDays) out.push({ id: `cover:${i.id}:${covers[i.id]}`, kind: "renewal", text: `Return or warranty date for ${i.vendorName} is ${left === 0 ? "today" : `on ${covers[i.id]}`}`, href: `/invoices/${i.id}` });
    }
  }
  if (r.vendorReply) {
    for (const i of state.invoices) {
      if (!canNotify(i.vendorId)) continue;
      for (const q of state.medicalBills?.[i.id]?.requests ?? []) {
        if (!q.repliedOn && q.replyBy < today()) out.push({ id: `request:${q.id}:${q.replyBy}`, kind: "reply", text: `Reply overdue from ${i.vendorName}: ${q.kind === "hold" ? "hold request" : "itemised bill request"} sent ${q.sentOn}`, href: `/invoices/${i.id}` });
      }
    }
    for (const c of state.recovery.filter((x) => x.status === "disputed" && canNotify(x.vendorId))) {
      const quiet = quietDays(c, now);
      if (quiet >= r.replyAfterDays) out.push({ id: `reply:${c.id}:${c.updatedAt}`, kind: "reply", text: `No contact with ${c.vendorName} for ${quiet} days on "${c.title}"`, href: "/disputes" });
    }
  }
  // Due bills that already have their own reminder above are not repeated.
  out.push(...watchlist(state, today(), new Set(r.upcomingDue ? withOpen.map((i) => i.id) : [])));
  return out;
}
