"use client";
import { useSyncExternalStore } from "react";
import { cryptoClient } from "./crypto/client";
import { randomBytes } from "./crypto-guard";
import { subscribeLock, isLocked } from "./data/vault-session";
import { safeJsonParse } from "./safe-json";
import { passphraseProblem } from "./vault";

/**
 * Optional vault for vendor references (account IDs, support PINs, cancellation links): AES-256-GCM with a PBKDF2 key, through
 * the browser's own crypto.subtle (inside the crypto worker). Only ciphertext is stored. No recovery, and not part of backups.
 */
export const REF_KEY = "overbill:ref-vault";
const FORMAT = "overbill-ref-vault", ITERATIONS = 600_000, IDLE_MS = 10 * 60_000;
const aad = new TextEncoder().encode(`${FORMAT}|v1|PBKDF2-SHA256|AES-256-GCM|${ITERATIONS}`);
const b64 = (b: Uint8Array) => { let s = ""; for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192)); return btoa(s); };
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

export interface VendorRef { accountId?: string; supportPin?: string; portalUrl?: string; cancelUrl?: string }
export interface VaultView { exists: boolean; /** null while locked. */ entries: Record<string, VendorRef> | null }

let key: number | null = null, salt = "", entries: Record<string, VendorRef> | null = null, idle: ReturnType<typeof setTimeout> | null = null;
let queue: Promise<unknown> = Promise.resolve();
let gen = 0; // bumped on every lock and create: async work from an older session must not touch the current one
const listeners = new Set<() => void>();
const exists = () => { try { return window.localStorage.getItem(REF_KEY) !== null; } catch { return false; } };
const LOCKED: VaultView = { exists: false, entries: null };
let view: VaultView = LOCKED;
const emit = () => { view = { exists: exists(), entries }; listeners.forEach((l) => l()); };
function touch() { if (idle) clearTimeout(idle); idle = setTimeout(lockRefVault, IDLE_MS); (idle as { unref?: () => void }).unref?.(); }

export function lockRefVault() {
  gen++;
  const k = key; key = null; entries = null; salt = "";
  if (idle) { clearTimeout(idle); idle = null; }
  if (k !== null) void cryptoClient.drop(k).catch(() => {});
  emit();
}
export function deleteRefVault() { try { window.localStorage.removeItem(REF_KEY); } catch { /* nothing stored */ } lockRefVault(); }

async function write(k: number, s: string, next: Record<string, VendorRef>) {
  const { iv, data } = await cryptoClient.encrypt(k, JSON.stringify(next), aad);
  if (key !== k) throw new Error("The vault was locked.");
  window.localStorage.setItem(REF_KEY, JSON.stringify({ format: FORMAT, version: 1, salt: s, iv: b64(iv), data: b64(data) }));
}

export async function createRefVault(passphrase: string): Promise<void> {
  const weak = passphraseProblem(passphrase);
  if (weak) throw new Error(weak);
  if (exists()) throw new Error("A vault already exists. Unlock or delete it.");
  const mine = ++gen, s = randomBytes(16), k = await cryptoClient.derive({ kind: "pbkdf2", secret: passphrase, salt: s, iterations: ITERATIONS });
  if (mine !== gen) { void cryptoClient.drop(k).catch(() => {}); throw new Error("The vault was locked."); }
  key = k; salt = b64(s);
  try { await write(k, salt, {}); } catch (e) { if (mine === gen) lockRefVault(); throw e; }
  if (mine !== gen) throw new Error("The vault was locked.");
  entries = {}; touch(); emit();
}

export async function unlockRefVault(passphrase: string): Promise<void> {
  const mine = ++gen; // claimed before the first await, so a Lock pressed while this waits cancels it
  await queue.catch(() => {}); // a save that is still encrypting finishes first, so unlock never reads older ciphertext than it just wrote
  let k: number | null = null;
  if (mine !== gen) throw new Error("The vault was locked.");
  try {
    const x = safeJsonParse(window.localStorage.getItem(REF_KEY) ?? "") as { format?: string; salt: string; iv: string; data: string };
    if (x.format !== FORMAT) throw new Error("format");
    k = await cryptoClient.derive({ kind: "pbkdf2", secret: passphrase, salt: unb64(x.salt), iterations: ITERATIONS });
    const plain = safeJsonParse(await cryptoClient.decrypt(k, unb64(x.iv), unb64(x.data), aad)) as Record<string, VendorRef>;
    if (mine !== gen) throw new Error("locked");
    lockRefVault();
    key = k; salt = x.salt; entries = plain; touch(); emit();
  } catch {
    if (k !== null && k !== key) await cryptoClient.drop(k).catch(() => {});
    throw new Error("Wrong passphrase, or the vault has been changed.");
  }
}

/** Only plain https addresses without embedded credentials are kept. */
export function safeUrl(u: string | undefined): string | undefined {
  try { const x = new URL((u ?? "").trim()); return x.protocol === "https:" && !x.username && !x.password ? (x.href.length <= 500 ? x.href : undefined) : undefined; } catch { return undefined; }
}

export function saveRef(vendorId: string, patch: VendorRef): Promise<void> {
  const session = gen;
  const locks = typeof navigator !== "undefined" ? navigator.locks : undefined;
  const exclusive = async <T,>(fn: () => Promise<T>): Promise<T> => (locks ? ((await locks.request(REF_KEY, fn)) as T) : fn()); // one tab at a time reads, merges and writes
  const run = queue.then(() => exclusive(async () => {
    if (session !== gen) throw new Error("The vault was locked. Unlock it and try again.");
    if (key === null || !entries) throw new Error("Unlock the vault first.");
    // Another tab may have saved since this one unlocked: read what is stored now (under the cross-tab lock) so its references are kept.
    const stored = safeJsonParse(window.localStorage.getItem(REF_KEY) ?? "") as { salt?: string; iv: string; data: string };
    if (stored.salt !== salt) throw new Error("The vault was changed in another tab. Lock it and unlock again.");
    const fresh = safeJsonParse(await cryptoClient.decrypt(key, unb64(stored.iv), unb64(stored.data), aad)) as Record<string, VendorRef>;
    if (session !== gen || key === null) throw new Error("The vault was locked. Unlock it and try again.");
    entries = fresh;
    const merged = { ...fresh[vendorId], ...patch };
    for (const f of ["portalUrl", "cancelUrl"] as const) if (merged[f]?.trim() && !safeUrl(merged[f])) throw new Error("Links must start with https://");
    const clean = Object.fromEntries(Object.entries({ accountId: merged.accountId?.trim().slice(0, 80), supportPin: merged.supportPin?.trim().slice(0, 40), portalUrl: safeUrl(merged.portalUrl), cancelUrl: safeUrl(merged.cancelUrl) }).filter(([, v]) => v)) as VendorRef;
    const next = { ...entries };
    if (Object.keys(clean).length) next[vendorId] = clean; else delete next[vendorId];
    await write(key, salt, next);
    if (session !== gen) throw new Error("The vault was locked. Unlock it and try again.");
    entries = next; touch(); emit();
  }));
  queue = run.catch(() => {});
  return run;
}

/** Blanks in drafted letters that the account ID answers. The PIN is never put into a letter. */
export const refFills = (r: VendorRef | undefined): Record<string, string> => (r?.accountId ? { "[account number]": r.accountId, "[klantnummer]": r.accountId } : {});
export const refView = (): VaultView => ({ exists: exists(), entries });

if (typeof window !== "undefined") {
  window.addEventListener("storage", (e) => { if (e.key === REF_KEY || e.key === null) lockRefVault(); });
  subscribeLock(() => { if (isLocked()) lockRefVault(); });
}
const subscribe = (l: () => void) => { listeners.add(l); emit(); return () => { listeners.delete(l); }; };
const snapshot = () => (view.entries === entries && view.exists === exists() ? view : (view = { exists: exists(), entries }));
export const useVault = (): VaultView => useSyncExternalStore(subscribe, snapshot, () => LOCKED);
