/**
 * Importing another copy of a workspace without clobbering this one: a dry-run diff first, then a merge in which
 * nothing local is removed and anything that differs stays local unless the person picks the file's version.
 */
import type { AppState } from "../types";
import { canonicalize } from "../canonical-json";
import { parseStoredState } from "./validate-state";

export type Choice = "local" | "incoming";
export type Section = "vendors" | "invoices" | "contractRates" | "recovery" | "credits" | "decisions" | "medicalBills" | "medicalVisits" | "snoozes" | "triage" | "recalibrations";

export interface DiffItem { key: string; section: Section; id: string; label: string }
export interface Conflict extends DiffItem { fields: string[] }
export interface MergeDiff { added: DiffItem[]; conflicts: Conflict[]; unchanged: number; localOnly: number }

const LISTS = ["vendors", "invoices", "contractRates", "recovery", "credits"] as const;
const MAPS = ["decisions", "medicalBills", "medicalVisits", "snoozes", "triage", "recalibrations"] as const;
const SINGULAR: Record<Section, string> = { vendors: "Vendor", invoices: "Invoice", contractRates: "Agreed rate", recovery: "Dispute", credits: "Credit tracking", decisions: "Decision", medicalBills: "Medical tracking", medicalVisits: "Visit statement", snoozes: "Snooze", triage: "Review queue entry", recalibrations: "Baseline restart" };

type Rec = Record<string, unknown>;
const idOf = (section: string, r: Rec) => String(section === "credits" ? r.creditId : r.id);
const same = (a: unknown, b: unknown) => canonicalize(a ?? null) === canonicalize(b ?? null);
const changedFields = (a: unknown, b: unknown): string[] =>
  typeof a !== "object" || typeof b !== "object" || !a || !b ? ["value"]
    : [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => !same((a as Rec)[k], (b as Rec)[k])).sort();

function label(section: Section, id: string, r: unknown, states: AppState[]): string {
  const o = (r ?? {}) as Rec;
  const invoice = (invoiceId: string) => { for (const s of states) { const i = s.invoices.find((x) => x.id === invoiceId); if (i) return `${i.vendorName} ${i.number}`.trim(); } return invoiceId; };
  const what = section === "vendors" ? String(o.name)
    : section === "invoices" ? `${o.vendorName} ${o.number}`.trim()
    : section === "contractRates" ? String(o.match)
    : section === "recovery" ? `${o.vendorName}: ${o.title}`
    : section === "credits" || section === "medicalBills" || section === "triage" ? invoice(id)
    : section === "decisions" ? invoice(id.slice(0, id.indexOf(":")))
    : id;
  return `${SINGULAR[section]}: ${what}`;
}

/** The local case that already covers an incoming case's finding. Two cases for one finding cannot both be kept. */
const twin = (local: AppState, r: Rec) => (r.findingId ? local.recovery.find((c) => c.id !== r.id && c.findingId === r.findingId) : undefined);

export function diffStates(local: AppState, incoming: AppState): MergeDiff {
  const out: MergeDiff = { added: [], conflicts: [], unchanged: 0, localOnly: 0 };
  const compare = (section: Section, mine: Map<string, unknown>, theirs: Map<string, unknown>) => {
    for (const [id, b] of theirs) {
      const direct = mine.get(id);
      const a = direct ?? (section === "recovery" ? twin(local, b as Rec) : undefined);
      const item = { key: `${section}/${id}`, section, id, label: label(section, id, b, [local, incoming]) };
      if (a === undefined) out.added.push(item);
      // A decision's note belongs to the decision, so a different note is a difference too.
      else if (same(a, b) && (section !== "decisions" || same(local.decisionReasons?.[id], incoming.decisionReasons?.[id]))) out.unchanged++;
      else out.conflicts.push({ ...item, fields: section === "decisions" ? [`yours: ${a}`, `file: ${b}`] : changedFields(a, b) });
    }
    for (const id of mine.keys()) if (!theirs.has(id)) out.localOnly++;
  };
  for (const s of LISTS) compare(s, new Map((local[s] as unknown as Rec[]).map((r) => [idOf(s, r), r])), new Map((incoming[s] as unknown as Rec[]).map((r) => [idOf(s, r), r])));
  for (const s of MAPS) compare(s, new Map(Object.entries(local[s] ?? {})), new Map(Object.entries(incoming[s] ?? {})));
  return out;
}

/** Profile, settings and insurance plans are never merged: they stay as they are here. */
export function mergeStates(local: AppState, incoming: AppState, choices: Record<string, Choice> = {}): AppState {
  const diff = diffStates(local, incoming);
  const take = new Set([...diff.added.map((d) => d.key), ...diff.conflicts.filter((c) => choices[c.key] === "incoming").map((c) => c.key)]);
  const next = { ...local } as unknown as Rec;
  const moved = new Map<string, string>(); // replaced case id -> the case that took its place
  for (const s of LISTS) {
    const theirs = (incoming[s] as unknown as Rec[]).filter((r) => take.has(`${s}/${idOf(s, r)}`));
    if (!theirs.length) continue;
    const byId = new Map(theirs.map((r) => [idOf(s, r), r]));
    // A case replaces its twin only when it has no case of its own to replace: with an id match, the twin is a separate record that stays.
    const localIds = new Set((local[s] as unknown as Rec[]).map((r) => String(r.id)));
    const replaced = new Set(s === "recovery" ? theirs.filter((r) => !localIds.has(String(r.id))).map((r) => twin(local, r)?.id).filter(Boolean) : []);
    const mine = (local[s] as unknown as Rec[]).filter((r) => !replaced.has(String(r.id)));
    const kept = new Set(mine.map((r) => idOf(s, r)));
    next[s] = [...mine.map((r) => byId.get(idOf(s, r)) ?? r), ...theirs.filter((r) => !kept.has(idOf(s, r)))];
    if (s === "recovery") for (const r of theirs) { const t = localIds.has(String(r.id)) ? undefined : twin(local, r); if (t) moved.set(String(t.id), String(r.id)); }
  }
  // Credit settlements that pointed at a replaced case follow it to the case that took its place.
  if (moved.size) next.credits = (next.credits as AppState["credits"]).map((c) => ({ ...c, events: c.events.map((e) => (e.caseId && moved.has(e.caseId) ? { ...e, caseId: moved.get(e.caseId) } : e)) }));
  const reasons = { ...local.decisionReasons };
  for (const s of MAPS) {
    const entries = Object.entries(incoming[s] ?? {}).filter(([id]) => take.has(`${s}/${id}`));
    if (!entries.length) continue;
    next[s] = { ...(local[s] as Rec | undefined), ...Object.fromEntries(entries) };
    if (s === "decisions") for (const [id] of entries) { const r = incoming.decisionReasons?.[id]; if (r) reasons[id] = r; else delete reasons[id]; }
  }
  next.decisionReasons = reasons;
  return next as unknown as AppState;
}

export type MergeResult = { ok: true; state: AppState; diff: MergeDiff; skipped: number } | { ok: false; error: string };

/** Validates the file, merges it, then validates the result: a merge that would lose any record is refused. */
export function mergeBackupText(local: AppState, raw: string, choices: Record<string, Choice> = {}): MergeResult {
  const parsed = parseStoredState(raw);
  if (!parsed) return { ok: false, error: "That file is not an Overbill backup. Nothing was changed." };
  // Taking an incoming case that now covers the same finding as a different local case would leave two cases for one finding.
  const clash = parsed.state.recovery.find((r) => choices[`recovery/${r.id}`] === "incoming" && local.recovery.some((c) => c.id === r.id) && twin(local, r as unknown as Rec));
  if (clash) return { ok: false, error: "One incoming dispute covers the same finding as a different dispute of yours. Keep yours for it, or merge the other dispute first. Nothing was changed." };
  const merged = mergeStates(local, parsed.state, choices);
  const checked = parseStoredState(JSON.stringify(merged));
  if (!checked || checked.dropped > 0) return { ok: false, error: "Merging these would lose or exceed the limit on some records. Nothing was changed." };
  return { ok: true, state: checked.state, diff: diffStates(local, parsed.state), skipped: parsed.dropped };
}
