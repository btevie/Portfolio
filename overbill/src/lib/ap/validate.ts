import { parseISO } from "../audit/normalize";
import { isValidDecimal } from "../audit/money";
import type { CloseSnapshot, ApState, CodingEntry, PayDetails, WorkpaperEntry } from "../types";
import { verifyWorkpaper, WORKPAPER_MAX } from "./workpaper";

type Obj = Record<string, unknown>;
const isObj = (x: unknown): x is Obj => typeof x === "object" && x !== null && !Array.isArray(x);
const str = (x: unknown, max: number): x is string => typeof x === "string" && x.length <= max;
const day = (x: unknown): x is string => typeof x === "string" && parseISO(x) !== null;
const METHODS = new Set(["bank_transfer", "direct_debit", "card", "cheque", "mobile_wallet", "other"]);
const KINDS = new Set(["rule_eval", "quant_eval", "override", "baseline", "coding", "signoff", "export"]);
const safeKey = (k: string) => k !== "__proto__" && k !== "constructor" && k.length <= 120;

const AMOUNT = /^-?\d{1,15}\.\d{2,8}$/;
function isSnapshot(x: unknown): x is CloseSnapshot {
  const s = x as CloseSnapshot | undefined;
  return !!s && typeof s.digest === "string" && /^[0-9a-f]{64}$/.test(s.digest) && Array.isArray(s.totals) && s.totals.length <= 50
    && s.totals.every((t) => !!t && typeof t.currency === "string" && /^[A-Z]{3}$/.test(t.currency) && Number.isInteger(t.bills) && [t.billed, t.credited, t.paid, t.outstanding].every((a) => typeof a === "string" && AMOUNT.test(a)));
}

/** A valid PayDetails, or null. Unknown keys are dropped. */
export function cleanDetails(x: unknown): PayDetails | null {
  if (!isObj(x)) return null;
  const out: PayDetails = {};
  if (x.iban !== undefined) { if (!str(x.iban, 34) || !/^[A-Z0-9]*$/.test(x.iban)) return null; if (x.iban) out.iban = x.iban; }
  if (x.accountSuffix !== undefined) { if (!str(x.accountSuffix, 6) || !/^\d*$/.test(x.accountSuffix)) return null; if (x.accountSuffix) out.accountSuffix = x.accountSuffix; }
  if (x.method !== undefined) { if (typeof x.method !== "string" || !METHODS.has(x.method)) return null; out.method = x.method as PayDetails["method"]; }
  if (x.payee !== undefined) { if (!str(x.payee, 80)) return null; if (x.payee) out.payee = x.payee; }
  if (x.reference !== undefined) { if (!str(x.reference, 60) || !/^[A-Za-z0-9 +*\/.\-]*$/.test(x.reference)) return null; if (x.reference) out.reference = x.reference; }
  if (x.swift !== undefined) { if (!str(x.swift, 11) || !/^[A-Z0-9]*$/.test(x.swift)) return null; if (x.swift) out.swift = x.swift; }
  if (x.account !== undefined) { if (!str(x.account, 30) || !/^\d*\|?\d*$/.test(x.account)) return null; if (x.account) out.account = x.account; }
  if (x.taxId !== undefined) { if (!str(x.taxId, 20) || !/^[A-Z0-9]*$/.test(x.taxId)) return null; if (x.taxId) out.taxId = x.taxId; }
  if (x.remitEmail !== undefined) { if (!str(x.remitEmail, 190) || !/^[^\s<>"]*$/.test(x.remitEmail)) return null; if (x.remitEmail) out.remitEmail = x.remitEmail; }
  return out;
}

/** Keeps what is valid in the saved payment controls and counts what it had to drop. A broken workpaper chain is kept as it is: the log must show the break, not hide it. */
export function cleanAp(x: unknown): { ap?: ApState; dropped: number; chainBroken?: number } {
  if (x === undefined) return { dropped: 0 };
  if (!isObj(x)) return { dropped: 1 };
  let dropped = 0;
  const ap: ApState = {};

  if (isObj(x.payeeBaselines)) {
    const o: NonNullable<ApState["payeeBaselines"]> = {};
    for (const [k, v] of Object.entries(x.payeeBaselines)) {
      const d = safeKey(k) && isObj(v) && day(v.confirmedOn) ? cleanDetails(v) : null;
      if (d && isObj(v)) o[k] = { ...d, confirmedOn: v.confirmedOn as string }; else dropped++;
    }
    if (Object.keys(o).length) ap.payeeBaselines = o;
  }
  if (isObj(x.verified)) {
    const o: NonNullable<ApState["verified"]> = {};
    for (const [k, v] of Object.entries(x.verified)) { if (safeKey(k) && isObj(v) && str(v.sig, 300) && day(v.on)) o[k] = { sig: v.sig, on: v.on }; else dropped++; }
    if (Object.keys(o).length) ap.verified = o;
  }
  if (isObj(x.timingOk)) {
    const o: NonNullable<ApState["timingOk"]> = {};
    for (const [k, v] of Object.entries(x.timingOk)) { if (safeKey(k) && isObj(v) && str(v.sig, 120) && day(v.on)) o[k] = { sig: v.sig, on: v.on }; else dropped++; }
    if (Object.keys(o).length) ap.timingOk = o;
  }
  if (isObj(x.gateOk)) {
    const o: NonNullable<ApState["gateOk"]> = {};
    for (const [k, v] of Object.entries(x.gateOk)) { if (safeKey(k) && isObj(v) && str(v.sig, 200) && str(v.reason, 300) && v.reason.trim() && day(v.on)) o[k] = { sig: v.sig, reason: v.reason, on: v.on }; else dropped++; }
    if (Object.keys(o).length) ap.gateOk = o;
  }
  if (isObj(x.shortPays)) {
    const o: NonNullable<ApState["shortPays"]> = {};
    const mn = (v: unknown) => typeof v === "string" && /^\d{1,18}$/.test(v);
    for (const [k, v] of Object.entries(x.shortPays)) {
      const ok = safeKey(k) && isObj(v) && v.invoiceId === k && str(v.invoiceNumber, 120) && typeof v.currency === "string" && /^[A-Z]{3}$/.test(v.currency) && [v.invoiceTotal, v.creditTotal, v.netPaid, v.creditLeft].every(mn) && Array.isArray(v.credits) && v.credits.length <= 50
        && v.credits.every((c) => isObj(c) && str(c.ref, 120) && str(c.amount, 30) && str(c.used, 30)) && str(v.equation, 1000) && str(v.remittance, 4000);
      if (ok) o[k] = v as unknown as NonNullable<ApState["shortPays"]>[string]; else dropped++;
    }
    if (Object.keys(o).length) ap.shortPays = o;
  }
  if (isObj(x.gateLimits)) {
    const o: NonNullable<ApState["gateLimits"]> = {};
    for (const [k, v] of Object.entries(x.gateLimits)) { if (/^[A-Z]{3}$/.test(k) && typeof v === "string" && /^\d{1,15}(\.\d{1,2})?$/.test(v)) o[k] = v; else dropped++; }
    if (Object.keys(o).length) ap.gateLimits = o;
  }
  if (isObj(x.coding)) {
    const o: Record<string, CodingEntry> = {};
    for (const [k, v] of Object.entries(x.coding)) {
      if (safeKey(k) && isObj(v) && str(v.bucket, 60) && v.bucket.trim() && (v.by === "auto" || v.by === "manual") && day(v.at) && (v.basis === undefined || str(v.basis, 300))) o[k] = { bucket: v.bucket, by: v.by, at: v.at, ...(v.basis ? { basis: v.basis as string } : {}) }; else dropped++;
    }
    if (Object.keys(o).length) ap.coding = o;
  }
  if (isObj(x.tags)) {
    const o: Record<string, string[]> = {};
    for (const [k, v] of Object.entries(x.tags)) {
      const t = Array.isArray(v) ? v.filter((n): n is string => str(n, 30) && n.trim() === n && n.length > 0) : [];
      if (safeKey(k) && t.length && t.length <= 8 && t.length === (v as unknown[]).length && new Set(t.map((n) => n.toLowerCase())).size === t.length) o[k] = t; else dropped++;
    }
    if (Object.keys(o).length) ap.tags = o;
  }
  if (isObj(x.signoffs)) {
    const o: NonNullable<ApState["signoffs"]> = {};
    for (const [k, v] of Object.entries(x.signoffs)) { if (/^\d{4}-\d{2}$/.test(k) && isObj(v) && v.period === k && str(v.at, 40) && Number.isInteger(v.openItems) && (v.note === undefined || str(v.note, 300))) o[k] = { period: k, at: v.at, openItems: v.openItems as number, ...(v.note ? { note: v.note as string } : {}), ...(isSnapshot(v.snapshot) ? { snapshot: v.snapshot } : {}) }; else dropped++; }
    if (Object.keys(o).length) ap.signoffs = o;
  }
  if (isObj(x.cash) && str(x.cash.available, 20) && str(x.cash.buffer, 20) && isValidDecimal(x.cash.available) && isValidDecimal(x.cash.buffer) && str(x.cash.currency, 3)) ap.cash = { available: x.cash.available, buffer: x.cash.buffer, currency: x.cash.currency };
  else if (x.cash !== undefined) dropped++;

  let chainBroken: number | undefined;
  if (Array.isArray(x.workpaper)) {
    const log: WorkpaperEntry[] = [];
    for (const e of x.workpaper.slice(-WORKPAPER_MAX)) {
      if (isObj(e) && Number.isInteger(e.seq) && str(e.at, 40) && typeof e.kind === "string" && KINDS.has(e.kind) && str(e.ref, 120) && str(e.summary, 300) && isObj(e.detail) && str(e.prev, 64) && str(e.hash, 64)
        && Object.values(e.detail).every((v) => typeof v === "string" || typeof v === "number" || typeof v === "boolean" || (Array.isArray(v) && v.length <= 200 && v.every((s) => typeof s === "string")))) log.push(e as unknown as WorkpaperEntry);
      else dropped++;
    }
    if (log.length) { ap.workpaper = log; const b = verifyWorkpaper(log); if (b >= 0) chainBroken = b; }
  }
  return { ap: Object.keys(ap).length ? ap : undefined, dropped, chainBroken };
}
