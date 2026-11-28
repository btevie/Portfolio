"use client";
import { kvDelete, kvGet, kvSet, mirrorClear } from "./idb-mirror";
import { passphraseProblem } from "../vault";
import { safeJsonParse } from "../safe-json";

/**
 * Optional encryption at rest. When on, the app's data lives in localStorage only as AES-256-GCM ciphertext (key from your
 * passphrase via PBKDF2, derived once per unlock and kept in memory). There is no plaintext copy, no IndexedDB mirror and
 * no recovery: a forgotten passphrase means the data cannot be opened. It protects the data on disk, not while the app is
 * unlocked and open.
 */
const SEALED_KEY = "overbill:vault";
const PLAIN_KEY = "overbill:v1";
const IDLE_KEY = "overbill:vault-idle";
const FORMAT = "overbill-vault-at-rest";
const ITERATIONS = 600_000;
const VERSION = 2;
const aad = (version: number, iterations: number) => new TextEncoder().encode(`${FORMAT}|v${version}|PBKDF2-SHA256|AES-256-GCM|${iterations}`) as BufferSource;
const SEALED_IDB = "vault-sealed";
/** localStorage holds about 5 MB for the whole site, so a sealed copy bigger than this goes to IndexedDB and localStorage keeps a small pointer. */
const inlineLimit = (): number => { try { const n = Number(window.localStorage.getItem("overbill:vault-inline-limit")); return n > 0 ? n : 3_000_000; } catch { return 3_000_000; } };

/** Stores a sealed envelope where it fits. The pointer keeps the salt and iterations, so "is the lock on?" and the key derivation stay synchronous. */
async function store(envelope: string) {
  if (envelope.length <= inlineLimit() && typeof indexedDB === "undefined") { window.localStorage.setItem(SEALED_KEY, envelope); return; }
  if (envelope.length <= inlineLimit()) {
    try { window.localStorage.setItem(SEALED_KEY, envelope); void kvDelete(SEALED_IDB).catch(() => {}); return; } catch { /* full: fall through to IndexedDB */ }
  }
  const x = JSON.parse(envelope);
  await kvSet(SEALED_IDB, envelope); // written first: the pointer is only switched once the data is safe
  window.localStorage.setItem(SEALED_KEY, JSON.stringify({ format: FORMAT, version: VERSION, iterations: x.iterations, salt: x.salt, inIdb: true }));
}

/** The full sealed envelope, wherever it is kept. */
async function readSealed(): Promise<string | null> {
  const raw = window.localStorage.getItem(SEALED_KEY);
  if (!raw) return null;
  try { if (JSON.parse(raw).inIdb) return (await kvGet<string>(SEALED_IDB)) ?? null; } catch { /* damaged: reported by the caller */ }
  return raw;
}

let key: CryptoKey | null = null;
let saltB64 = "";
let iters = ITERATIONS; // iteration count the in-memory key was derived with
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
export const subscribeLock = (l: () => void) => { listeners.add(l); return () => listeners.delete(l); };

const b64 = (b: Uint8Array) => { let s = ""; for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192)); return btoa(s); };
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

export function vaultEnabled(): boolean { try { return window.localStorage.getItem(SEALED_KEY) !== null; } catch { return false; } }
export const isUnlocked = () => key !== null;
export const isLocked = () => vaultEnabled() && !isUnlocked();

async function derive(passphrase: string, salt: Uint8Array, iterations: number): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey("raw", new TextEncoder().encode(passphrase), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey({ name: "PBKDF2", salt: salt as BufferSource, iterations, hash: "SHA-256" }, base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}

async function seal(json: string): Promise<string> {
  if (!key) throw new Error("locked");
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: aad(VERSION, iters) }, key, new TextEncoder().encode(json)));
  return JSON.stringify({ format: FORMAT, version: VERSION, iterations: iters, salt: saltB64, iv: b64(iv), data: b64(data) });
}

async function open(envelope: string, k: CryptoKey): Promise<string> {
  const x = safeJsonParse(envelope) as { version?: number; iterations: number; iv: string; data: string };
  // Version 2 binds the header as authenticated data (tampering or downgrade fails); version 1 data from older builds still opens and is resealed as 2 on the next save.
  const params: AesGcmParams = x.version === VERSION ? { name: "AES-GCM", iv: unb64(x.iv) as BufferSource, additionalData: aad(VERSION, x.iterations) } : { name: "AES-GCM", iv: unb64(x.iv) as BufferSource };
  return new TextDecoder().decode(await crypto.subtle.decrypt(params, k, unb64(x.data) as BufferSource));
}

/** Turns the lock on. The plaintext copy is removed only after the sealed copy has been read back and matches. */
export async function enableVault(passphrase: string, currentJson: string): Promise<void> {
  const weak = passphraseProblem(passphrase);
  if (weak) throw new Error(weak);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  iters = ITERATIONS;
  key = await derive(passphrase, salt, ITERATIONS);
  saltB64 = b64(salt);
  const sealed = await seal(currentJson);
  if ((await open(sealed, key)) !== currentJson) { key = null; throw new Error("The lock could not be verified, so nothing was changed."); }
  await store(sealed);
  window.localStorage.removeItem(PLAIN_KEY);
  await mirrorClear();
  emit();
}

/** Returns the saved data as JSON, or throws a message safe to show. */
export async function unlockVault(passphrase: string): Promise<string> {
  const raw = window.localStorage.getItem(SEALED_KEY);
  if (!raw) throw new Error("Nothing is locked on this device.");
  let x: { iterations?: number; salt?: string };
  try { x = JSON.parse(raw); } catch { throw new Error("The locked data on this device is damaged."); }
  if (!x.salt || !Number.isInteger(x.iterations) || x.iterations! < 100_000 || x.iterations! > 5_000_000) throw new Error("The locked data on this device is damaged.");
  const wait = lockWait();
  if (wait > 0) throw new Error(`Too many wrong attempts. Try again in ${wait} seconds.`);
  const k = await derive(passphrase, unb64(x.salt), x.iterations!);
  const sealed = await readSealed();
  if (!sealed) throw new Error("The locked data on this device is damaged.");
  let json: string;
  try { json = await open(sealed, k); } catch { noteFail(); throw new Error("Wrong passphrase."); }
  try { window.localStorage.removeItem(FAIL_KEY); } catch { /* ignore */ }
  key = k; saltB64 = x.salt; iters = x.iterations!; // the caller loads the data, then calls announceUnlocked(), so the app never renders before its data is in
  return json;
}

const FAIL_KEY = "overbill:vault-fail";
function lockWait(): number { try { const f = JSON.parse(window.localStorage.getItem(FAIL_KEY) ?? "{}") as { n?: number; t?: number }; const n = f.n ?? 0; return n < 3 ? 0 : Math.max(0, Math.ceil(((f.t ?? 0) + Math.min(2 ** (n - 3), 300) * 1000 - Date.now()) / 1000)); } catch { return 0; } }
function noteFail() { try { const f = JSON.parse(window.localStorage.getItem(FAIL_KEY) ?? "{}") as { n?: number }; window.localStorage.setItem(FAIL_KEY, JSON.stringify({ n: (f.n ?? 0) + 1, t: Date.now() })); } catch { /* ignore */ } }

export function lockVault() { key = null; saltB64 = ""; pending = null; if (timer) { clearTimeout(timer); timer = null; } emit(); }
export const announceUnlocked = () => emit();

let pending: string | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;
let writing: Promise<void> = Promise.resolve();

/** Seals and stores a snapshot. Called by the repository on every save; a no-op while locked, so a locked app can never overwrite the data. */
export function sealSoon(json: string) {
  if (!key) return;
  pending = json;
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => void flushSeal(), 150);
}

export function flushSeal(): Promise<void> {
  if (timer) { clearTimeout(timer); timer = null; }
  const json = pending;
  pending = null;
  if (json === null || !key) return writing;
  writing = writing.then(async () => { try { await store(await seal(json)); } catch { /* storage full: the next save tries again */ } });
  return writing;
}

/** Turns the lock off: the data is written back as it was before, then the sealed copy is removed. Needs the app unlocked. */
export async function disableVault(currentJson: string): Promise<void> {
  if (!key) throw new Error("Unlock first.");
  await flushSeal();
  try { window.localStorage.setItem(PLAIN_KEY, currentJson); }
  catch {
    // Too big for localStorage: write it back the way large data is normally kept (IndexedDB) and mark it so.
    const { entitySave } = await import("./entity-store");
    await entitySave(JSON.parse(currentJson));
    window.localStorage.setItem("overbill:big", "1");
  }
  window.localStorage.removeItem(SEALED_KEY);
  void kvDelete(SEALED_IDB).catch(() => {});
  key = null; saltB64 = "";
  emit();
}

/** Erases the locked data (the "forgot my passphrase" path). */
export function eraseVault() {
  try { window.localStorage.removeItem(SEALED_KEY); window.localStorage.removeItem(PLAIN_KEY); } catch { /* ignore */ }
  if (typeof indexedDB !== "undefined") void kvDelete(SEALED_IDB).catch(() => {});
  key = null; pending = null; emit(); void mirrorClear();
}

export const idleMinutes = (): number => { try { const n = Number(window.localStorage.getItem(IDLE_KEY)); return [1, 5, 15, 30].includes(n) ? n : 5; } catch { return 5; } };
export const setIdleMinutes = (n: number) => { try { window.localStorage.setItem(IDLE_KEY, String(n)); emit(); } catch { /* ignore */ } };
