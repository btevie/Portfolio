"use client";
import { useSyncExternalStore } from "react";
import { D } from "../audit/money";
import { parseISO } from "../audit/normalize";
import type { RateHold } from "./hold";
import type { Quote, Statement, StatementLine } from "./reconcile";

/** Quotes, statements, rate holds and dismissals. Kept apart from the bill data, in this browser only. */
const KEY = "overbill:recon:v1";
export interface ReconStore { quotes: Quote[]; statements: Statement[]; holds: RateHold[]; dismissed: string[] }
export const EMPTY_RECON: ReconStore = { quotes: [], statements: [], holds: [], dismissed: [] };

const S = (v: unknown, n: number) => (typeof v === "string" ? v.trim().slice(0, n) : "");
const AMT = (v: unknown): v is string => typeof v === "string" && /^\d{1,12}(\.\d{1,6})?$/.test(v);
const CUR = (v: unknown) => (typeof v === "string" && /^[A-Za-z]{3}$/.test(v) ? v.toUpperCase() : null);
const ISO = (v: unknown): v is string => typeof v === "string" && parseISO(v) !== null;
const arr = (v: unknown, n: number): Record<string, unknown>[] => (Array.isArray(v) ? v.slice(0, n).map((x) => (x && typeof x === "object" ? (x as Record<string, unknown>) : {})) : []);

export function cleanRecon(raw: unknown): ReconStore {
  const o = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const quotes: Quote[] = [];
  for (const q of arr(o.quotes, 200)) { const c = CUR(q.currency); if (S(q.id, 40) && S(q.vendorId, 60) && S(q.match, 80) && AMT(q.unitPrice) && D(q.unitPrice).gt(0) && c)
    quotes.push({ id: S(q.id, 40), vendorId: S(q.vendorId, 60), label: S(q.label, 80), match: S(q.match, 80), unitPrice: q.unitPrice, currency: c, ...(AMT(q.qty) && D(q.qty).gt(0) ? { qty: q.qty } : {}), ...(S(q.unit, 20) ? { unit: S(q.unit, 20) } : {}), ...(ISO(q.validFrom) ? { validFrom: q.validFrom } : {}), ...(ISO(q.validTo) ? { validTo: q.validTo } : {}) }); }
  const statements: Statement[] = [];
  for (const s of arr(o.statements, 100)) { const c = CUR(s.currency); if (!S(s.id, 40) || !S(s.vendorId, 60) || !c) continue;
    const lines: StatementLine[] = arr(s.lines, 500).filter((l) => ISO(l.date) && /^\d{1,10}(\.\d{1,2})?$/.test(String(l.amount)) && ["charge", "payment", "credit"].includes(l.kind as string)).map((l, n) => ({ id: S(l.id, 20) || `l${n + 1}`, date: l.date as string, ref: S(l.ref, 60), description: S(l.description, 120), amount: String(l.amount), kind: l.kind as StatementLine["kind"] }));
    if (lines.length) statements.push({ id: S(s.id, 40), vendorId: S(s.vendorId, 60), label: S(s.label, 80), currency: c, lines }); }
  const holds: RateHold[] = [];
  for (const h of arr(o.holds, 100)) { const c = CUR(h.currency); if (S(h.id, 40) && S(h.vendorId, 60) && S(h.match, 80) && AMT(h.agreedUnit) && ISO(h.start) && c)
    holds.push({ id: S(h.id, 40), vendorId: S(h.vendorId, 60), vendorName: S(h.vendorName, 80), match: S(h.match, 80), agreedUnit: h.agreedUnit, currency: c, start: h.start, ...(AMT(h.highUnit) ? { highUnit: h.highUnit } : {}), ...(S(h.caseId, 40) ? { caseId: S(h.caseId, 40) } : {}), ...(typeof h.days === "number" && h.days >= 1 && h.days <= 730 ? { days: Math.floor(h.days) } : {}) }); }
  return { quotes, statements, holds, dismissed: (Array.isArray(o.dismissed) ? o.dismissed : []).filter((x): x is string => typeof x === "string").slice(0, 3000).map((x) => x.slice(0, 160)) };
}

const listeners = new Set<() => void>();
let cache: ReconStore = EMPTY_RECON, loaded = false;
function load(): ReconStore {
  if (!loaded && typeof localStorage !== "undefined") { loaded = true; try { cache = cleanRecon(JSON.parse(localStorage.getItem(KEY) ?? "null")); } catch { cache = EMPTY_RECON; } }
  return cache;
}
function save(next: ReconStore) {
  cache = cleanRecon(next);
  try { localStorage.setItem(KEY, JSON.stringify(cache)); } catch { /* full or blocked: the change still shows until reload */ }
  listeners.forEach((l) => l());
}
const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };
const id = () => crypto.randomUUID();
/** For one-off reads outside a render (exports). */
export const loadStatements = () => load().statements;
export const useReconStore = () => useSyncExternalStore(subscribe, load, () => EMPTY_RECON);
export const reconActions = {
  addQuote: (q: Omit<Quote, "id">) => save({ ...load(), quotes: [...load().quotes, { ...q, id: id() }] }),
  removeQuote: (qid: string) => save({ ...load(), quotes: load().quotes.filter((q) => q.id !== qid) }),
  addStatement: (s: Omit<Statement, "id">) => save({ ...load(), statements: [...load().statements, { ...s, id: id() }] }),
  removeStatement: (sid: string) => save({ ...load(), statements: load().statements.filter((s) => s.id !== sid) }),
  addHold: (h: Omit<RateHold, "id">) => save({ ...load(), holds: [...load().holds, { ...h, id: id() }] }),
  removeHold: (hid: string) => save({ ...load(), holds: load().holds.filter((h) => h.id !== hid) }),
  dismiss: (findingId: string) => save({ ...load(), dismissed: [...new Set([...load().dismissed, findingId])] }),
  restore: (findingId: string) => save({ ...load(), dismissed: load().dismissed.filter((d) => d !== findingId) }),
};
