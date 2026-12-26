/**
 * Isolated local workspaces (a client entity, or personal vs business books). Only one workspace's data sits in the app's normal storage
 * keys at a time; every other workspace is parked under its own prefix, where nothing reads it. Switching moves whole key sets, so no
 * record, setting, currency or history can leak from one workspace into another. Everything stays in this browser.
 */
import type { AppState } from "../types";
import { createSeedState } from "../data/seed";

export interface WorkspaceInfo { id: string; name: string; kind: "personal" | "business" | "client"; currency: string; createdAt: string }
export interface WorkspaceRegistry { active: string; list: WorkspaceInfo[] }
export interface KeyStore { readonly length: number; key(i: number): string | null; getItem(k: string): string | null; setItem(k: string, v: string): void; removeItem(k: string): void }

export const REGISTRY_KEY = "overbill:ws-registry";
const PARK = "overbill-ws:";
export const MAX_WORKSPACES = 25;
export const DEFAULT_ID = "main";
/** Keys that describe this browser or this person's sign-in, not the books. They stay put when the workspace changes. */
const GLOBAL = /^overbill:(ws-registry|theme|density|sound|tactile|calm|celebrate|sidebar-collapsed|shortcuts|signed-in|admin-session-token|pw|pw-fail|vault-fail|vault-hidden-secs|vault-idle|vault-inline-limit|security-event|sw-cleared|toast|local-ai|local-ai-model|csv-templates|csv-maps|backup-nudge-dismissed|getting-started|gs|big-limit|undo|undo-stale|diag)$/;
const OWN = (k: string) => k.startsWith("overbill:") && !GLOBAL.test(k);
const keysOf = (s: KeyStore) => Array.from({ length: s.length }, (_, i) => s.key(i)).filter((k): k is string => k !== null);

export function readRegistry(s: KeyStore): WorkspaceRegistry {
  try {
    const v = JSON.parse(s.getItem(REGISTRY_KEY) ?? "null") as WorkspaceRegistry | null;
    if (v && typeof v.active === "string" && Array.isArray(v.list) && v.list.some((w) => w.id === v.active) && v.list.every((w) => typeof w.id === "string" && /^[a-z0-9-]{1,40}$/.test(w.id) && typeof w.name === "string")) return v;
  } catch { /* fall through */ }
  return { active: DEFAULT_ID, list: [{ id: DEFAULT_ID, name: "My books", kind: "personal", currency: "EUR", createdAt: "" }] };
}
const writeRegistry = (s: KeyStore, r: WorkspaceRegistry) => s.setItem(REGISTRY_KEY, JSON.stringify(r));
export const activeWorkspace = (s: KeyStore): WorkspaceInfo => { const r = readRegistry(s); return r.list.find((w) => w.id === r.active)!; };

const slug = (name: string, taken: Set<string>) => { const base = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 30) || "books"; let id = base, n = 2; while (taken.has(id)) id = `${base}-${n++}`; return id; };

/** An empty set of books in its own currency: no sample data, no vendors, nothing from any other workspace. */
export function blankState(from: Pick<AppState, "user" | "settings">, currency: string): AppState {
  const seed = createSeedState();
  return { ...seed, user: from.user, vendors: [], invoices: [], contractRates: [], recovery: [], credits: [], decisions: {}, settings: { ...from.settings, currency, exceptions: [], setup: { defaultsConfirmed: false, dismissed: false } } };
}

export type Result<T = object> = ({ ok: true } & T) | { ok: false; error: string };

/** A workspace can only be switched while its data is in plain local storage: not sealed by the lock, not moved to the large-data store. */
export function canSwitch(s: KeyStore): string | null {
  if (s.getItem("overbill:vault") !== null) return "Turn the app lock off before switching workspaces: locked data cannot be moved between them.";
  if (s.getItem("overbill:big") === "1") return "This workspace has outgrown simple storage, so it cannot be switched yet. Export a backup and start the other books in a new browser profile.";
  return null;
}

export function createWorkspace(s: KeyStore, input: { name: string; kind: WorkspaceInfo["kind"]; currency: string }, now: string): Result<{ id: string }> {
  const reg = readRegistry(s), name = input.name.replace(/[\u0000-\u001f]/g, " ").replace(/\s+/g, " ").trim().slice(0, 60);
  if (!name) return { ok: false, error: "Give the workspace a name." };
  if (!/^[A-Z]{3}$/.test(input.currency)) return { ok: false, error: "Choose the currency these books are kept in." };
  if (reg.list.length >= MAX_WORKSPACES) return { ok: false, error: `That is the maximum of ${MAX_WORKSPACES} workspaces.` };
  if (reg.list.some((w) => w.name.toLowerCase() === name.toLowerCase())) return { ok: false, error: "A workspace with that name already exists." };
  const id = slug(name, new Set(reg.list.map((w) => w.id)));
  try { writeRegistry(s, { ...reg, list: [...reg.list, { id, name, kind: input.kind, currency: input.currency, createdAt: now }] }); } catch { return { ok: false, error: "The browser could not save the new workspace (storage is full)." }; }
  return { ok: true, id };
}

/**
 * Makes `toId` the active workspace: parks the current one's keys, brings the other's back (or starts it blank). Everything is copied
 * before anything is removed, and a failure part-way puts things back, so a full disk can never lose a workspace.
 */
export function switchWorkspace(s: KeyStore, toId: string, seedBlank: (info: WorkspaceInfo, current: AppState | null) => string): Result<{ moved: number }> {
  const reg = readRegistry(s), to = reg.list.find((w) => w.id === toId);
  if (!to) return { ok: false, error: "That workspace no longer exists." };
  if (toId === reg.active) return { ok: true, moved: 0 };
  const blocked = canSwitch(s);
  if (blocked) return { ok: false, error: blocked };
  const outgoing = keysOf(s).filter(OWN);
  const incomingPrefix = `${PARK}${toId}:`, incoming = keysOf(s).filter((k) => k.startsWith(incomingPrefix));
  const written: string[] = [];
  const undo = () => { for (const k of written) { try { s.removeItem(k); } catch { /* best effort */ } } };
  const saved = new Map(outgoing.map((k) => [k, s.getItem(k)!]));
  const inbound = new Map(incoming.map((k) => [k.slice(incomingPrefix.length), s.getItem(k)!]));
  try {
    for (const [k, v] of saved) { const p = `${PARK}${reg.active}:${k}`; s.setItem(p, v); written.push(p); }
    for (const k of outgoing) s.removeItem(k);
    if (!inbound.size) { let cur: AppState | null = null; try { cur = JSON.parse(saved.get("overbill:v1") ?? "null") as AppState | null; } catch { /* none */ } inbound.set("overbill:v1", seedBlank(to, cur)); }
    for (const [k, v] of inbound) s.setItem(k, v);
    writeRegistry(s, { ...reg, active: toId }); // before the parked copy is removed: a failure here must not lose that workspace
    for (const k of incoming) s.removeItem(k);
  } catch {
    for (const k of inbound.keys()) { if (!saved.has(k)) { try { s.removeItem(k); } catch { /* best effort */ } } }
    for (const [k, v] of saved) { try { s.setItem(k, v); } catch { /* checked below */ } }
    // The parked copy is the only other copy of the outgoing workspace: it is removed only once every key is read back as it was.
    let restored = true;
    for (const [k, v] of saved) { try { if (s.getItem(k) !== v) restored = false; } catch { restored = false; } }
    if (!restored) return { ok: false, error: "The browser ran out of storage while switching, and the workspace could not be put back in place. A safe copy was kept; free some space and try again, or export a backup." };
    undo();
    return { ok: false, error: "The browser ran out of storage while switching. Nothing was changed." };
  }
  return { ok: true, moved: outgoing.length };
}

/** Deletes a parked workspace's data and its registry entry. The active workspace cannot be removed. */
export function deleteWorkspace(s: KeyStore, id: string): Result {
  const reg = readRegistry(s);
  if (id === reg.active) return { ok: false, error: "Switch to another workspace before deleting this one." };
  if (!reg.list.some((w) => w.id === id)) return { ok: false, error: "That workspace no longer exists." };
  for (const k of keysOf(s).filter((x) => x.startsWith(`${PARK}${id}:`))) s.removeItem(k);
  writeRegistry(s, { ...reg, list: reg.list.filter((w) => w.id !== id) });
  return { ok: true };
}
export function renameWorkspace(s: KeyStore, id: string, name: string): Result {
  const reg = readRegistry(s), n = name.replace(/\s+/g, " ").trim().slice(0, 60);
  if (!n) return { ok: false, error: "Give the workspace a name." };
  if (reg.list.some((w) => w.id !== id && w.name.toLowerCase() === n.toLowerCase())) return { ok: false, error: "A workspace with that name already exists." };
  writeRegistry(s, { ...reg, list: reg.list.map((w) => (w.id === id ? { ...w, name: n } : w)) });
  return { ok: true };
}
