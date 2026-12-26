"use client";
import { setStatementSource } from "../closure";
import { useSyncExternalStore } from "react";
import { D } from "../audit/money";
import { sideStore } from "../data/side-store";
import { notify } from "../toast";
import { parseISO } from "../audit/normalize";
import type { StatementLink } from "./grouping";
import type { RateHold } from "./hold";
import type { RateRule } from "./rate-schedule";
import type { Quote, Statement, StatementLine } from "./reconcile";

/** Quotes, statements, rate holds and dismissals. Kept apart from the bill data, in this browser only. */
const KEY = "overbill:recon:v1";
export interface ReconStore { quotes: Quote[]; statements: Statement[]; holds: RateHold[]; dismissed: string[]; links: StatementLink[]; rejected: string[]; rates: RateRule[] }
export const EMPTY_RECON: ReconStore = { quotes: [], statements: [], holds: [], dismissed: [], links: [], rejected: [], rates: [] };

const S = (v: unknown, n: number) => (typeof v === "string" ? v.trim().slice(0, n) : "");
const AMT = (v: unknown): v is string => typeof v === "string" && /^\d{1,12}(\.\d{1,6})?$/.test(v);
const BAL = (v: unknown): v is string => typeof v === "string" && /^-?\d{1,10}(\.\d{1,2})?$/.test(v);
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
    const lines: StatementLine[] = arr(s.lines, 500).filter((l) => ISO(l.date) && /^\d{1,10}(\.\d{1,2})?$/.test(String(l.amount)) && ["charge", "payment", "credit"].includes(l.kind as string)).map((l, n) => ({ id: S(l.id, 20) || `l${n + 1}`, date: l.date as string, ref: S(l.ref, 60), description: S(l.description, 120), amount: String(l.amount), kind: l.kind as StatementLine["kind"], ...(ISO(l.settled) ? { settled: l.settled } : {}) }));
    if (lines.length) statements.push({ id: S(s.id, 40), vendorId: S(s.vendorId, 60), label: S(s.label, 80), currency: c, lines, ...(BAL(s.opening) ? { opening: s.opening } : {}), ...(BAL(s.closing) ? { closing: s.closing } : {}) }); }
  const holds: RateHold[] = [];
  for (const h of arr(o.holds, 100)) { const c = CUR(h.currency); if (S(h.id, 40) && S(h.vendorId, 60) && S(h.match, 80) && AMT(h.agreedUnit) && ISO(h.start) && c)
    holds.push({ id: S(h.id, 40), vendorId: S(h.vendorId, 60), vendorName: S(h.vendorName, 80), match: S(h.match, 80), agreedUnit: h.agreedUnit, currency: c, start: h.start, ...(AMT(h.highUnit) ? { highUnit: h.highUnit } : {}), ...(S(h.caseId, 40) ? { caseId: S(h.caseId, 40) } : {}), ...(typeof h.days === "number" && h.days >= 1 && h.days <= 730 ? { days: Math.floor(h.days) } : {}) }); }
  // Older saves have none of these: they read as empty.
  const ids = (v: unknown) => (Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === "string" && x.length > 0 && x.length <= 60))].slice(0, 500) : []);
  const stmt = new Map(statements.map((st) => [st.id, st]));
  const links: StatementLink[] = [];
  for (const l of arr(o.links, 500)) { const st = stmt.get(S(l.statementId, 40)), lineIds = ids(l.lineIds), invoiceIds = ids(l.invoiceIds);
    if (S(l.id, 80) && st && lineIds.length && invoiceIds.length && lineIds.every((x) => st.lines.some((y) => y.id === x)) && !links.some((k) => k.statementId === st.id && k.lineIds.some((x) => lineIds.includes(x)))) links.push({ id: S(l.id, 80), statementId: st.id, lineIds, invoiceIds, manual: l.manual === true }); }
  const rates: RateRule[] = [];
  for (const r of arr(o.rates, 500)) { const c = CUR(r.currency), from = ISO(r.effectiveFrom) ? r.effectiveFrom : undefined, to = ISO(r.effectiveTo) ? r.effectiveTo : undefined;
    if (S(r.id, 40) && S(r.vendorId, 60) && S(r.match, 80) && AMT(r.unitPrice) && D(r.unitPrice).gt(0) && c && !(from && to && to < from))
      rates.push({ id: S(r.id, 40), vendorId: S(r.vendorId, 60), label: S(r.label, 80), match: S(r.match, 80), unitPrice: r.unitPrice, currency: c, ...(S(r.unit, 20) ? { unit: S(r.unit, 20) } : {}), ...(from ? { effectiveFrom: from } : {}), ...(to ? { effectiveTo: to } : {}) }); }
  return { quotes, statements, holds, links, rates, rejected: (Array.isArray(o.rejected) ? o.rejected : []).filter((x): x is string => typeof x === "string").slice(0, 1000).map((x) => x.slice(0, 400)), dismissed: (Array.isArray(o.dismissed) ? o.dismissed : []).filter((x): x is string => typeof x === "string").slice(0, 3000).map((x) => x.slice(0, 160)) };
}

const SAMPLE = "sample:", SAMPLE_BILLS = "rsmp-";
const sampled = (x: string) => x.startsWith(SAMPLE) || x.includes(SAMPLE_BILLS) || x.includes(`:${SAMPLE}`);
export const hasSampleRecon = (s: ReconStore) => s.statements.some((x) => x.id.startsWith(SAMPLE)) || s.rates.some((x) => x.id.startsWith(SAMPLE));
function dropSample(s: ReconStore): ReconStore {
  return { ...s, statements: s.statements.filter((x) => !x.id.startsWith(SAMPLE)), rates: s.rates.filter((x) => !x.id.startsWith(SAMPLE)), quotes: s.quotes.filter((x) => !x.id.startsWith(SAMPLE)), holds: s.holds.filter((x) => !x.id.startsWith(SAMPLE)),
    links: s.links.filter((l) => !l.statementId.startsWith(SAMPLE)), rejected: s.rejected.filter((x) => !sampled(x)), dismissed: s.dismissed.filter((x) => !sampled(x)) };
}
const listeners = new Set<() => void>();
let cache: ReconStore = EMPTY_RECON, loaded = false;
const parse = (json: string | null): ReconStore => { try { return cleanRecon(JSON.parse(json ?? "null")); } catch { return EMPTY_RECON; } };
// Statements hold amounts and descriptions, so they are sealed with the rest of the data when the lock is on.
const side = sideStore(KEY, (json) => { cache = parse(json); loaded = true; listeners.forEach((l) => l()); });
function load(): ReconStore {
  if (!loaded && typeof localStorage !== "undefined") { loaded = true; cache = parse(side.read()); }
  return cache;
}
function save(next: ReconStore) {
  cache = cleanRecon(next);
  side.write(JSON.stringify(cache)); // full or blocked: the save-status banner is raised and the change still shows until reload
  listeners.forEach((l) => l());
}
const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };
const id = () => crypto.randomUUID();
/** Goes up when the store is erased or replaced: an Undo from before that must not bring anything back. */
let generation = 0;
const LIMIT = { quotes: 200, statements: 100, holds: 100, rates: 500 } as const;
type Listed = "quotes" | "statements" | "holds" | "rates";
/** Removes one saved entry and offers to put it back where it was. */
function removeWithUndo(kind: Listed, rid: string, what: string) {
  const cur = load(), at = cur[kind].findIndex((x) => x.id === rid);
  if (at < 0) return;
  const gone = cur[kind][at];
  const links = kind === "statements" ? cur.links.filter((l) => l.statementId === rid) : [];
  save({ ...cur, [kind]: cur[kind].filter((x) => x.id !== rid) });
  const since = generation;
  notify({ message: `${what} removed.`, actionLabel: "Undo", restore: () => {
    const now = load();
    if (generation !== since || now[kind].some((x) => x.id === rid)) return;
    if (now[kind].length >= LIMIT[kind]) { notify({ tone: "bad", message: `${what} was not put back: the list is full.` }); return; }
    const list: { id: string }[] = [...now[kind]];
    list.splice(at, 0, gone);
    save({ ...now, [kind]: list, links: [...now.links, ...links] } as ReconStore);
  } });
}
/** For one-off reads outside a render (exports). */
export const loadStatements = () => load().statements;
export const useReconStore = () => useSyncExternalStore(subscribe, load, () => EMPTY_RECON);
export const reconActions = {
  addQuote: (q: Omit<Quote, "id">) => save({ ...load(), quotes: [...load().quotes, { ...q, id: id() }] }),
  removeQuote: (qid: string) => removeWithUndo("quotes", qid, "Quote"),
  addStatement: (s: Omit<Statement, "id">) => save({ ...load(), statements: [...load().statements, { ...s, id: id() }] }),
  removeStatement: (sid: string) => removeWithUndo("statements", sid, "Statement"),
  addHold: (h: Omit<RateHold, "id">) => save({ ...load(), holds: [...load().holds, { ...h, id: id() }] }),
  removeHold: (hid: string) => removeWithUndo("holds", hid, "Rate hold"),
  addRate: (r: Omit<RateRule, "id">) => save({ ...load(), rates: [...load().rates, { ...r, id: id() }] }),
  removeRate: (rid: string) => removeWithUndo("rates", rid, "Rate"),
  /** Confirms a proposed group, or saves one you built by hand. A row belongs to one group: confirming another takes it over. */
  addLink: (l: Omit<StatementLink, "id"> & { id?: string }) => { const cur = load(), taken = new Set(l.lineIds); save({ ...cur, links: [...cur.links.filter((k) => k.statementId !== l.statementId || !k.lineIds.some((x) => taken.has(x))), { ...l, id: l.id ?? id() }] }); },
  removeLink: (lid: string) => save({ ...load(), links: load().links.filter((l) => l.id !== lid) }),
  /** "Not a group": hides the proposal until you restore it. */
  rejectGroup: (gid: string) => save({ ...load(), rejected: [...new Set([...load().rejected, gid])] }),
  restoreGroup: (gid: string) => save({ ...load(), rejected: load().rejected.filter((x) => x !== gid) }),
  /** Adds the sample statements and rates (the sample bills come with them from `loadReconSample`). Replaces an earlier copy. */
  addSample: (part: Pick<ReconStore, "statements" | "rates">) => { const cur = dropSample(load()); save({ ...cur, statements: [...cur.statements, ...part.statements], rates: [...cur.rates, ...part.rates] }); },
  /** Removes only what the sample added; your own quotes, statements, rates, groups and dismissals stay. */
  removeSample: () => save(dropSample(load())),
  dismiss: (findingId: string) => save({ ...load(), dismissed: [...new Set([...load().dismissed, findingId])] }),
  restore: (findingId: string) => save({ ...load(), dismissed: load().dismissed.filter((d) => d !== findingId) }),
};

/** After "Erase everything": drop what is held in memory, so nothing erased is shown or written out again. */
export function forgetRecon(): void { generation++; cache = EMPTY_RECON; loaded = false; listeners.forEach((l) => l()); }
/** For backups: the whole store, or undefined when there is nothing in it (so an empty one adds nothing to a file). */
setStatementSource(() => (typeof window === "undefined" ? undefined : load().statements));
export function reconSnapshot(): ReconStore | undefined {
  const s = load();
  return Object.values(s).some((v) => v.length) ? s : undefined;
}
/** A restored backup replaces the store, after the same cleaning as anything read from storage. */
export const restoreRecon = (raw: unknown): void => { generation++; save(cleanRecon(raw)); };
