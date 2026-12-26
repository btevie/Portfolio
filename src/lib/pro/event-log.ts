/**
 * Append-only local change log with undo. Every change to the saved data becomes one line holding exactly what moved (the records before
 * and after), chained by hash to the line before it. A line is undone by adding a new "undo" line that puts the records back, never by
 * deleting anything, and only while those records still hold what the change left there, so an undo can never wipe newer work.
 */
import { neutralizeCell } from "../csv-safe";
import { canonical, sha256Hex } from "../state-ledger";
import { retainerPosition } from "./retainer";
import type { ActivityChange, ActivityEntry, ActivityKind, AppState } from "../types";

export const ACTIVITY_GENESIS = "0".repeat(64);
export const ACTIVITY_MAX = 800;
const MAX_CHANGES = 60;
const MAX_BYTES = 40_000;

type Obj = Record<string, unknown>;
/** Parts of the saved data that are logged. Lists are matched by record id, maps by key, the rest as one value. The log itself is not logged. */
const LISTS = ["invoices", "vendors", "contractRates", "recovery", "credits", "retainers"] as const;
const MAPS = ["decisions", "decisionReasons", "triage", "snoozes", "medicalBills", "medicalVisits", "ap.payeeBaselines", "ap.verified", "ap.coding"] as const;
const VALUES = ["medicalPlan", "plan", "guard", "settings", "user"] as const;
const LIST = new Set<string>(LISTS);

const read = (o: unknown, path: string): unknown => path.split(".").reduce<unknown>((v, k) => (typeof v === "object" && v !== null ? (v as Obj)[k] : undefined), o);
function write(o: Obj, path: string, value: unknown): void {
  const [head, tail] = path.split(".");
  if (tail === undefined) { if (value === undefined) delete o[head]; else o[head] = value; return; }
  const inner = { ...((o[head] as Obj | undefined) ?? {}) };
  if (value === undefined) delete inner[tail]; else inner[tail] = value;
  o[head] = inner;
}

const isRec = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
/** One changed record as the smallest change that undoes it: only the fields that moved when the record existed before and after. */
function recordChange(key: string, id: string, o: unknown, n: unknown): ActivityChange {
  if (isRec(o) && isRec(n)) {
    const fields = [...new Set([...Object.keys(o), ...Object.keys(n)])].filter((f) => canonical(o[f] ?? null) !== canonical(n[f] ?? null) || (f in o) !== (f in n));
    if (fields.length && fields.length < Math.max(Object.keys(o).length, Object.keys(n).length)) {
      const pick = (r: Obj) => Object.fromEntries(fields.filter((f) => f in r).map((f) => [f, r[f]]));
      return { key, id, fields, before: pick(o), after: pick(n) };
    }
  }
  return { key, id, ...(o !== undefined ? { before: o } : {}), ...(n !== undefined ? { after: n } : {}) };
}

/** What differs between two states, record by record (lists by id, maps by key). Reference equality first: records are replaced, never edited. */
export function diffState(before: AppState, after: AppState): { changes: ActivityChange[]; partial: boolean } {
  const out: ActivityChange[] = [];
  let count = 0;
  const push = (c: ActivityChange) => { count++; if (out.length < MAX_CHANGES) out.push(c); };
  for (const key of LISTS) {
    const x = (before as unknown as Obj)[key] as { id: string }[] | undefined, y = (after as unknown as Obj)[key] as { id: string }[] | undefined;
    if (x === y) continue;
    const bm = new Map((x ?? []).map((r) => [r.id, r])), am = new Map((y ?? []).map((r) => [r.id, r]));
    for (const [id, r] of am) { const o = bm.get(id); if (o !== r && (o === undefined || canonical(o) !== canonical(r))) push(recordChange(key, id, o, r)); }
    for (const [id, r] of bm) if (!am.has(id)) push({ key, id, before: r });
  }
  for (const key of MAPS) {
    const x = read(before, key) as Obj | undefined, y = read(after, key) as Obj | undefined;
    if (x === y) continue;
    const bo = x ?? {}, ao = y ?? {};
    for (const k of new Set([...Object.keys(bo), ...Object.keys(ao)])) if (bo[k] !== ao[k] && canonical(bo[k] ?? null) !== canonical(ao[k] ?? null)) push(recordChange(key, k, bo[k], ao[k]));
  }
  for (const key of VALUES) {
    const x = (before as unknown as Obj)[key], y = (after as unknown as Obj)[key];
    if (x !== y && canonical(x ?? null) !== canonical(y ?? null)) push({ key, ...(x !== undefined ? { before: x } : {}), ...(y !== undefined ? { after: y } : {}) });
  }
  const partial = count > MAX_CHANGES || JSON.stringify(out).length > MAX_BYTES;
  return { changes: partial ? out.map(({ key, id }) => ({ key, ...(id !== undefined ? { id } : {}) })) : out, partial };
}

/** A plain label for the kind of change, from what moved and what the action was called. */
export function kindOf(label: string, changes: ActivityChange[]): ActivityKind {
  const keys = new Set(changes.map((c) => c.key)), l = label.toLowerCase();
  if (/^(undone|redone|undo|redo)/.test(l)) return "undo";
  if (keys.has("triage") || /triage/.test(l)) return "triage";
  if (keys.has("contractRates") || /\brate\b/.test(l)) return "rate";
  if (keys.has("recovery") || /dispute|recovery|case/.test(l)) return "dispute";
  if (keys.has("retainers")) return "retainer";
  if (keys.has("credits") || /credit/.test(l)) return "credit";
  if (keys.has("decisions") || keys.has("decisionReasons")) return "decision";
  if (/paid|payment/.test(l)) return "payment";
  if (/import|added|upload/.test(l)) return "import";
  if (/sign.?off|close|period/.test(l)) return "close";
  return keys.size ? "edit" : "other";
}

const body = (e: Omit<ActivityEntry, "hash">) => canonical({ seq: e.seq, at: e.at, kind: e.kind, label: e.label, changes: e.changes, partial: e.partial ?? false, undoes: e.undoes ?? null, prev: e.prev });

export function appendActivity(log: readonly ActivityEntry[], input: { kind: ActivityKind; label: string; changes: ActivityChange[]; partial?: boolean; undoes?: number }, at: string): ActivityEntry[] {
  const last = log[log.length - 1];
  const e: Omit<ActivityEntry, "hash"> = { seq: last ? last.seq + 1 : 0, at, kind: input.kind, label: input.label.slice(0, 160), changes: input.changes, ...(input.partial ? { partial: true } : {}), ...(input.undoes !== undefined ? { undoes: input.undoes } : {}), prev: last ? last.hash : ACTIVITY_GENESIS };
  const next = [...log, { ...e, hash: sha256Hex(body(e)) }];
  return next.length > ACTIVITY_MAX ? next.slice(next.length - ACTIVITY_MAX) : next;
}

const NOUN: Record<string, string> = { invoices: "bill", vendors: "vendor", contractRates: "agreed rate", recovery: "dispute", credits: "credit note", retainers: "retainer", decisions: "decision", decisionReasons: "decision", triage: "prioritise choice", snoozes: "reminder", medicalBills: "medical bill", medicalVisits: "visit statement", medicalPlan: "insurance plan", plan: "out-of-pocket plan", guard: "deal", settings: "setting", user: "profile", "ap.payeeBaselines": "payment details", "ap.verified": "payment check", "ap.coding": "cost code" };
/** A plain name for an otherwise unnamed change: "Updated bill". */
const nameOf = (changes: ActivityChange[]): string => {
  const c = changes[0], noun = NOUN[c.key] ?? "record", more = new Set(changes.map((x) => x.key)).size > 1 ? " and more" : "";
  return `${c.before === undefined && c.after !== undefined && !c.fields ? "Added" : c.after === undefined && c.before !== undefined ? "Removed" : "Updated"} ${noun}${more}`;
};

/** Logs the change between two states, or returns null when nothing worth logging changed. */
export function logChange(log: readonly ActivityEntry[] | undefined, label: string, before: AppState, after: AppState, at: string): ActivityEntry[] | null {
  const { changes, partial } = diffState(before, after);
  if (!changes.length) return null;
  const named = label === "Change" ? nameOf(changes) : label;
  return appendActivity(log ?? [], { kind: kindOf(named, changes), label: named, changes, partial }, at);
}

/** Index of the first line that does not check out, or -1. A log cut from the front still verifies from its first line. */
export function verifyActivity(log: readonly ActivityEntry[]): number {
  for (let i = 0; i < log.length; i++) {
    const { hash, ...rest } = log[i];
    if (i > 0 && (log[i].prev !== log[i - 1].hash || log[i].seq !== log[i - 1].seq + 1)) return i;
    if (sha256Hex(body(rest)) !== hash) return i;
  }
  return -1;
}

/** Which lines are currently undone: a line counts as undone while some undo line aimed at it has not itself been undone. */
export function undoneSet(log: readonly ActivityEntry[]): Set<number> {
  const undone = new Set<number>();
  for (let i = log.length - 1; i >= 0; i--) {
    const s = log[i].seq;
    if (log.some((e) => e.undoes === s && !undone.has(e.seq))) undone.add(s);
  }
  return undone;
}

const rec = (state: AppState, c: ActivityChange): unknown => {
  const v = read(state, c.key);
  if (c.id === undefined) return v;
  return LIST.has(c.key) ? (v as { id: string }[] | undefined)?.find((r) => r.id === c.id) : (v as Obj | undefined)?.[c.id];
};
const same = (a: unknown, b: unknown) => canonical(a ?? null) === canonical(b ?? null);
/** Does the saved data still hold what this change left there? */
function holds(state: AppState, c: ActivityChange): boolean {
  const r = rec(state, c);
  if (!c.fields) return same(r, c.after);
  if (!isRec(r)) return false;
  const after = (c.after ?? {}) as Obj;
  return c.fields.every((f) => (f in after ? f in r && same(r[f], after[f]) : !(f in r)));
}
/** The record as it should be once this change is put back (`to` is "before" to undo it). */
function restored(state: AppState, c: ActivityChange, to: "before" | "after"): unknown {
  const target = c[to];
  if (!c.fields) return target;
  const r = { ...(rec(state, c) as Obj) }, t = (target ?? {}) as Obj;
  for (const f of c.fields) { if (f in t) r[f] = t[f]; else delete r[f]; }
  return r;
}

function place(state: Obj, c: ActivityChange, value: unknown): void {
  if (c.id === undefined) { write(state, c.key, value); return; }
  if (LIST.has(c.key)) {
    const list = [...((state[c.key] as { id: string }[] | undefined) ?? [])], i = list.findIndex((r) => r.id === c.id);
    if (value === undefined) { if (i >= 0) list.splice(i, 1); } else if (i >= 0) list[i] = value as { id: string }; else list.push(value as { id: string });
    state[c.key] = list;
    return;
  }
  const map = { ...((read(state, c.key) as Obj | undefined) ?? {}) };
  if (value === undefined) delete map[c.id]; else map[c.id] = value;
  const [head, tail] = c.key.split(".");
  if (tail === undefined) { if (Object.keys(map).length || head === "decisions") state[head] = map; else delete state[head]; }
  else { const ap = { ...((state[head] as Obj | undefined) ?? {}) }; if (Object.keys(map).length) ap[tail] = map; else delete ap[tail]; state[head] = ap; }
}
// (`decisions` is the one map that is always present, so it is kept even when empty.)

export type UndoResult = { ok: true; state: AppState; entry: ActivityEntry } | { ok: false; error: string };

/**
 * Puts the records of one line back as they were, if (and only if) they still hold what that line left. The undo is itself a new line,
 * so undoing that line again is a redo. Nothing in the log is ever removed or edited.
 */
export function undoActivity(state: AppState, seq: number, now: string): UndoResult {
  const log = state.activity ?? [];
  const e = log.find((x) => x.seq === seq);
  if (!e) return { ok: false, error: "That entry is no longer in the log." };
  if (e.partial) return { ok: false, error: "That change touched too many records to be undone from the log." };
  if (undoneSet(log).has(seq)) return { ok: false, error: "That change has already been undone." };
  for (const c of e.changes) if (!holds(state, c)) return { ok: false, error: "That data has changed since, so putting it back would overwrite newer work." };
  const next = { ...(state as unknown as Obj) };
  for (const c of e.changes) place(next, c, restored(state, c, "before"));
  // A retainer application counts only while its bill can still take it. If putting this back would drop one, the undo is refused.
  const after = next as unknown as AppState;
  for (const r of state.retainers ?? []) {
    const had = retainerPosition(r, state.invoices).live.length, now2 = retainerPosition(after.retainers?.find((x) => x.id === r.id) ?? r, after.invoices).live.length;
    if (now2 < had) return { ok: false, error: `Putting that back would leave “${r.label}” applied to a bill that can no longer take it. Reverse that application first.` };
  }
  const verb = e.undoes !== undefined ? "Redone" : "Undone";
  const log2 = appendActivity(log, { kind: "undo", label: `${verb}: ${e.label.replace(/^(Undone|Redone): /, "")}`, changes: e.changes.map((c) => ({ key: c.key, ...(c.id !== undefined ? { id: c.id } : {}), ...(c.fields ? { fields: c.fields } : {}), ...(c.after !== undefined ? { before: c.after } : {}), ...(c.before !== undefined ? { after: c.before } : {}) })), undoes: seq }, now);
  return { ok: true, state: { ...(next as unknown as AppState), activity: log2 }, entry: log2[log2.length - 1] };
}

/** One line per change for a workpaper: when, what, how many records. */
export function activityCsv(log: readonly ActivityEntry[]): string {
  const q = (v: string | number) => `"${neutralizeCell(v).replace(/"/g, '""')}"`;
  const undone = undoneSet(log);
  const rows = log.map((e) => [e.seq, e.at, e.kind, e.label, e.changes.length, e.undoes ?? "", undone.has(e.seq) ? "undone" : "", e.hash.slice(0, 12)].map(q).join(","));
  return ["seq,at,kind,change,records,undoes,state,hash", ...rows].join("\n");
}
