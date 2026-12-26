import { applyHold } from "./reconcile-gate";
import { RULES, auditInvoice, classify } from "./engine";
import type { AuditFinding, Invoice, RuleId } from "../types";
import type { AuditContext, AuditResult } from "./types";

/**
 * Two-stage audit. Stage 1 ("fast") runs only the exact-cent deterministic rules (cross-footing, duplicates, dates, contract rates,
 * fees, tax, price history) and gives an instant verdict. Stage 2 ("deep") is the full engine with the Level 1-3 quant detectors.
 * Every stage-1 finding is also in the stage-2 result: the deep stage only adds, merges amounts it would double count, or lowers them.
 */
export const FAST_RULES: readonly RuleId[] = RULES.map((r) => r.id as RuleId);
const SEV = { high: 0, medium: 1, low: 2 } as const;

export interface FastVerdict { invoiceId: string; classification: AuditResult["classification"]; findings: AuditFinding[]; stage: "fast"; ms: number }

export function fastAudit(invoice: Invoice, ctx: AuditContext): FastVerdict {
  const t0 = performance.now();
  const findings = applyHold(invoice, RULES.filter((r) => !ctx.config.disabledRules.includes(r.id as RuleId)).flatMap((r) => r.run(invoice, ctx)))
    .sort((a, b) => (a.classification === b.classification ? 0 : a.classification === "LIKELY_ERROR" ? -1 : 1) || SEV[a.severity] - SEV[b.severity]);
  return { invoiceId: invoice.id, classification: classify(findings), findings, stage: "fast", ms: performance.now() - t0 };
}

// ---- content-addressed cache -------------------------------------------------------------------------------------------------

/** 53-bit FNV-style string hash: short cache keys without hashing every byte twice. */
export function hash53(s: string): string {
  let h1 = 0xdeadbeef ^ s.length, h2 = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); h1 = Math.imul(h1 ^ c, 2654435761); h2 = Math.imul(h2 ^ c, 1597334677); }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

// State is replaced, never edited, so per-object memos are safe and keep a repeat audit from re-hashing anything.
const sigs = new WeakMap<object, string>();
const memo = <T extends object>(o: T | undefined, make: (o: T) => string): string => {
  if (!o) return "-";
  let s = sigs.get(o);
  if (s === undefined) { s = make(o); sigs.set(o, s); }
  return s;
};
const jsonSig = (o: object) => hash53(JSON.stringify(o, (_k, v) => (v instanceof Set ? [...v].sort() : v instanceof Map ? [...v] : v)));
// The whole record, not the content fingerprint: rules also read vendorId, extraction, dates, status and line ids, so any of them must miss.
const invoiceSig = (i: Invoice) => `${i.id}:${hash53(JSON.stringify(i))}`;

/** Everything one invoice's audit can depend on besides the invoice itself. Memoised per array, so a whole-state audit hashes the history once. */
function contextKey(ctx: AuditContext): string {
  return [ctx.today, memo(ctx.invoices, (a) => hash53(a.map((i) => memo(i, invoiceSig)).join("|"))), memo(ctx.contractRates, jsonSig), memo(ctx.config, jsonSig),
    memo(ctx.vendor, jsonSig), memo(ctx.medical, jsonSig), memo(ctx.baseline, jsonSig)].join("#");
}

const CACHE_MAX = 4000;
const cache = new Map<string, AuditResult>();
export const auditCacheStats = { hits: 0, misses: 0 };
export const clearAuditCache = () => { cache.clear(); auditCacheStats.hits = 0; auditCacheStats.misses = 0; };

/** The full audit, returned from cache when the bill's content and everything it is checked against are unchanged. */
export function auditCached(invoice: Invoice, ctx: AuditContext): AuditResult {
  const key = `${memo(invoice, invoiceSig)}#${contextKey(ctx)}`;
  const hit = cache.get(key);
  if (hit) { auditCacheStats.hits++; cache.delete(key); cache.set(key, hit); return hit; } // re-insert: most recently used last
  auditCacheStats.misses++;
  const result = auditInvoice(invoice, ctx);
  cache.set(key, result);
  if (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value as string);
  return result;
}

/** Instant verdict now, full result when the deep stage finishes (off the main thread in a browser, inline elsewhere). */
export function twoStageAudit(invoice: Invoice, ctx: AuditContext, deep: (i: Invoice, c: AuditContext) => Promise<AuditResult> = (i, c) => Promise.resolve().then(() => auditCached(i, c))) {
  return { fast: fastAudit(invoice, ctx), deep: deep(invoice, ctx) };
}
