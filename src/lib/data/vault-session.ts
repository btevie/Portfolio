"use client";
import { mirrorClear } from "./idb-mirror";
import { MIN_PASSPHRASE } from "../vault";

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

let key: CryptoKey | null = null;
let saltB64 = "";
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
  const data = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, new TextEncoder().encode(json)));
  return JSON.stringify({ format: FORMAT, version: 1, iterations: ITERATIONS, salt: saltB64, iv: b64(iv), data: b64(data) });
}

async function open(envelope: string, k: CryptoKey): Promise<string> {
  const x = JSON.parse(envelope);
  return new TextDecoder().decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(x.iv) as BufferSource }, k, unb64(x.data) as BufferSource));
}

/** Turns the lock on. The plaintext copy is removed only after the sealed copy has been read back and matches. */
export async function enableVault(passphrase: string, currentJson: string): Promise<void> {
  if (passphrase.length < MIN_PASSPHRASE) throw new Error(`Use a passphrase of at least ${MIN_PASSPHRASE} characters.`);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  key = await derive(passphrase, salt, ITERATIONS);
  saltB64 = b64(salt);
  const sealed = await seal(currentJson);
  if ((await open(sealed, key)) !== currentJson) { key = null; throw new Error("The lock could not be verified, so nothing was changed."); }
  window.localStorage.setItem(SEALED_KEY, sealed);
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
  const k = await derive(passphrase, unb64(x.salt), x.iterations!);
  let json: string;
  try { json = await open(raw, k); } catch { throw new Error("Wrong passphrase."); }
  key = k; saltB64 = x.salt; // the caller loads the data, then calls announceUnlocked(), so the app never renders before its data is in
  return json;
}

export function lockVault() { key = null; emit(); }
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
  writing = writing.then(async () => { try { window.localStorage.setItem(SEALED_KEY, await seal(json)); } catch { /* storage full: the next save tries again */ } });
  return writing;
}

/** Turns the lock off: the data is written back as it was before, then the sealed copy is removed. Needs the app unlocked. */
export async function disableVault(currentJson: string): Promise<void> {
  if (!key) throw new Error("Unlock first.");
  await flushSeal();
  window.localStorage.setItem(PLAIN_KEY, currentJson);
  window.localStorage.removeItem(SEALED_KEY);
  key = null; saltB64 = "";
  emit();
}

/** Erases the locked data (the "forgot my passphrase" path). */
export function eraseVault() {
  try { window.localStorage.removeItem(SEALED_KEY); window.localStorage.removeItem(PLAIN_KEY); } catch { /* ignore */ }
  key = null; pending = null; emit(); void mirrorClear();
}

export const idleMinutes = (): number => { try { const n = Number(window.localStorage.getItem(IDLE_KEY)); return [1, 5, 15, 30].includes(n) ? n : 5; } catch { return 5; } };
export const setIdleMinutes = (n: number) => { try { window.localStorage.setItem(IDLE_KEY, String(n)); emit(); } catch { /* ignore */ } };
