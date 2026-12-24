"use client";
import { clearIntake } from "../ingest/intake-keep";
import { limiter } from "../../security/backoff";
import { clearSnapshot } from "./snapshot";
import { reportSave } from "./save-status";
import { entityClear, entitySave, markLoaded } from "./entity-store";
import { needsHydration } from "./repository";
import { randomBytes } from "../crypto-guard";
import { cryptoClient } from "../crypto/client";
import { createPasskey, passkeyPrf } from "./passkey";
import { kvDelete, kvGet, kvSet, mirrorClear } from "./idb-mirror";
import { passphraseProblem } from "../vault";
import { setKnownRaw } from "./repository";
import { notify } from "../toast";
import { safeJsonParse } from "../safe-json";
import { clearAllDrafts } from "../session-draft";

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
const KDF_PASSPHRASE = "PBKDF2-SHA256", KDF_PASSKEY = "WEBAUTHN-PRF-HKDF-SHA256";
type Kdf = typeof KDF_PASSPHRASE | typeof KDF_PASSKEY;
/** The header is authenticated: format, version, key-derivation method and cost are all bound into the ciphertext. */
const aad = (version: number, iterations: number, kdf: Kdf = KDF_PASSPHRASE) => new TextEncoder().encode(`${FORMAT}|v${version}|${kdf}|AES-256-GCM|${iterations}`);
const SEALED_IDB = "vault-sealed";
/** localStorage holds about 5 MB for the whole site, so a sealed copy bigger than this goes to IndexedDB and localStorage keeps a small pointer. */
const inlineLimit = (): number => { try { const n = Number(window.localStorage.getItem("overbill:vault-inline-limit")); return n > 0 ? n : 3_000_000; } catch { return 3_000_000; } };

/** Stores a sealed envelope where it fits. The pointer keeps the salt and iterations, so "is the lock on?" and the key derivation stay synchronous. */
let sealSeq = 0;
async function store(envelope: string) {
  if (envelope.length <= inlineLimit() && typeof indexedDB === "undefined") { window.localStorage.setItem(SEALED_KEY, envelope); return; }
  if (envelope.length <= inlineLimit()) {
    try { window.localStorage.setItem(SEALED_KEY, envelope); void kvDelete(SEALED_IDB).catch(() => {}); return; } catch { /* full: fall through to IndexedDB */ }
  }
  const x = JSON.parse(envelope);
  await kvSet(SEALED_IDB, envelope); // written first: the pointer is only switched once the data is safe
  window.localStorage.setItem(SEALED_KEY, JSON.stringify({ format: FORMAT, version: VERSION, kdf: x.kdf, iterations: x.iterations, salt: x.salt, credentialId: x.credentialId, prfSalt: x.prfSalt, rpId: x.rpId, inIdb: true, seq: ++sealSeq, savedAt: Date.now() }));
}

/** The full sealed envelope, wherever it is kept. */
async function readSealed(): Promise<string | null> {
  const raw = window.localStorage.getItem(SEALED_KEY);
  if (!raw) return null;
  try { if (JSON.parse(raw).inIdb) return (await kvGet<string>(SEALED_IDB)) ?? null; } catch { /* damaged: reported by the caller */ }
  return raw;
}

/** Handle to a key held inside the crypto worker. This thread never has the key itself. */
let key: number | null = null;
let kdf: Kdf = KDF_PASSPHRASE;
let passkeyHeader: { credentialId: string; prfSalt: string; rpId?: string } | null = null;
let saltB64 = "";
let iters = ITERATIONS; // iteration count the in-memory key was derived with
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
export const subscribeLock = (l: () => void) => { listeners.add(l); return () => listeners.delete(l); };

const b64 = (b: Uint8Array) => { let s = ""; for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192)); return btoa(s); };
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

export function vaultEnabled(): boolean { try { return window.localStorage.getItem(SEALED_KEY) !== null; } catch { return false; } }
export const isUnlocked = () => key !== null;
/** How this device is locked, so the unlock screen can offer the right button. */
export function vaultKdf(): "passphrase" | "passkey" | null { try { const raw = window.localStorage.getItem(SEALED_KEY); if (raw === null) return null; return (safeJsonParse(raw) as { kdf?: string }).kdf === KDF_PASSKEY ? "passkey" : "passphrase"; } catch { return null; } }
export const isLocked = () => vaultEnabled() && !isUnlocked();

const dropKey = () => { const k = key; key = null; passkeyHeader = null; kdf = KDF_PASSPHRASE; if (k !== null) void cryptoClient.drop(k).catch(() => {}); };

async function seal(json: string): Promise<string> {
  const k = key;
  if (k === null) throw new Error("locked");
  // The header is captured before the await: a lock or erase that runs while the worker encrypts must not leave ciphertext next to reset metadata.
  const method = kdf, iterations = method === KDF_PASSKEY ? 0 : iters, salt = saltB64, header = method === KDF_PASSKEY ? passkeyHeader : null;
  const { iv, data } = await cryptoClient.encrypt(k, json, aad(VERSION, iterations, method)); // fresh 96-bit IV inside the worker
  if (key !== k) throw new Error("locked"); // the session changed while encrypting: this envelope is never written
  return JSON.stringify({ format: FORMAT, version: VERSION, kdf: method, iterations, salt, ...(header ?? {}), iv: b64(iv), data: b64(data) });
}

async function open(envelope: string, handle: number): Promise<string> {
  const x = safeJsonParse(envelope) as { version?: number; kdf?: string; iterations: number; iv: string; data: string };
  // Version 2 binds the header as authenticated data (tampering or downgrade fails); version 1 data from older builds still opens and is resealed as 2 on the next save.
  const method: Kdf = x.kdf === KDF_PASSKEY ? KDF_PASSKEY : KDF_PASSPHRASE;
  return cryptoClient.decrypt(handle, unb64(x.iv), unb64(x.data), x.version === VERSION ? aad(VERSION, x.iterations, method) : null);
}

/** Removes the unencrypted large-data copy in IndexedDB. Only call once a sealed copy has been stored or opened. */
async function clearBigPlaintext(): Promise<boolean> {
  try { await entityClear(); window.localStorage.removeItem("overbill:big"); return true; }
  catch { return false; } // the marker stays, so the next unlock tries again
}

/** Removes every unsealed copy once the sealed one is stored. Success is only reported if the recovery copy is really gone. */
async function removePlaintext() {
  window.localStorage.removeItem(PLAIN_KEY);
  window.localStorage.removeItem("overbill:conflict-mine"); // another tab's unsaved copy, kept aside, is readable too
  const snapshotGone = await clearSnapshot();
  const mirrorGone = await mirrorClear();
  const recordsGone = await clearBigPlaintext();
  emit();
  if (!snapshotGone || !mirrorGone || !recordsGone) throw new Error("The lock is on, but an older unencrypted copy could not be removed. Download a backup, then clear this site's data in your browser.");
}

const OFF_KEY = "overbill:lock-off";
const markLockOff = (off: boolean) => { try { if (off) window.localStorage.setItem(OFF_KEY, "1"); else window.localStorage.removeItem(OFF_KEY); } catch { /* storage blocked */ } };
/** True after the person turned the lock off themselves; signing in then leaves it off. */
export const lockTurnedOff = (): boolean => { try { return window.localStorage.getItem(OFF_KEY) !== null; } catch { return false; } };

/** A password profile whose data is still readable (made before the lock was automatic): seal it with the password just verified. */
export async function sealOnSignIn(password: string, snapshot: Snapshot): Promise<boolean> {
  if (vaultEnabled() || lockTurnedOff() || needsHydration() || passphraseProblem(password)) return false;
  await enableVault(password, snapshot);
  return true;
}

/** Turns the lock on. The plaintext copy is removed only after the sealed copy has been read back and matches. */
/** `currentJson` may be a function: it is called after the key exists, so edits made in another tab while the key was being derived are included. */
export type Snapshot = string | (() => string);
const snap = (s: Snapshot) => (typeof s === "function" ? s() : s);

/** Unfinished typing saved before the lock was on must not stay readable. */
const dropPlainDrafts = async () => {
  try { clearAllDrafts(window.localStorage); } catch { /* storage blocked */ }
  if (typeof indexedDB === "undefined") return;
  // Files kept for a restart are readable too, so success is only reported once they are gone.
  try { await clearIntake(); }
  catch { throw new Error("The lock is on, but an older unencrypted copy could not be removed. Download a backup, then clear this site's data in your browser."); }
};

export async function enableVault(passphrase: string, snapshot: Snapshot): Promise<void> {
  const weak = passphraseProblem(passphrase);
  if (weak) throw new Error(weak);
  const salt = randomBytes(16);
  iters = ITERATIONS; kdf = KDF_PASSPHRASE; passkeyHeader = null;
  key = await cryptoClient.derive({ kind: "pbkdf2", secret: passphrase, salt, iterations: ITERATIONS });
  saltB64 = b64(salt);
  const currentJson = snap(snapshot);
  const sealed = await seal(currentJson);
  if ((await open(sealed, key)) !== currentJson) { dropKey(); throw new Error("The lock could not be verified, so nothing was changed."); }
  await store(sealed);
  markLockOff(false);
  await removePlaintext();
  await dropPlainDrafts();
}

/** Returns the saved data as JSON, or throws a message safe to show. */
export async function unlockVault(passphrase: string): Promise<string> {
  const turn = ++unlockTurn;
  const raw = window.localStorage.getItem(SEALED_KEY);
  if (!raw) throw new Error("Nothing is locked on this device.");
  let x: { iterations?: number; salt?: string };
  try { x = JSON.parse(raw); } catch { throw new Error("The locked data on this device is damaged."); }
  if (!x.salt || !Number.isInteger(x.iterations) || x.iterations! < 100_000 || x.iterations! > 5_000_000) throw new Error("The locked data on this device is damaged.");
  const wait = lockWait();
  if (wait > 0) throw new Error(`Too many wrong attempts. Try again in ${wait} seconds.`);
  if ((x as { kdf?: string }).kdf === KDF_PASSKEY) throw new Error("This lock uses a passkey. Use “Unlock with passkey”.");
  const k = await cryptoClient.derive({ kind: "pbkdf2", secret: passphrase, salt: unb64(x.salt), iterations: x.iterations! });
  const sealed = await readSealed();
  if (!sealed) { void cryptoClient.drop(k); throw new Error("The locked data on this device is damaged."); }
  let json: string;
  try { json = await open(sealed, k); } catch { void cryptoClient.drop(k); noteFail(); throw new Error("Wrong passphrase."); }
  failedSinceOpen = failures.count();
  try { window.localStorage.removeItem(FAIL_KEY); } catch { /* ignore */ }
  await clearBigPlaintext(); // left behind by locks turned on before this was cleared
  if (turn !== unlockTurn) { void cryptoClient.drop(k); throw new UnlockSuperseded(); }
  dropKey();
  key = k; saltB64 = x.salt; iters = x.iterations!; kdf = KDF_PASSPHRASE; // the caller loads the data, then calls announceUnlocked(), so the app never renders before its data is in
  return json;
}

/** Bumped by every new unlock attempt and every lock, so only the newest attempt can open the session. */
let unlockTurn = 0;
export class UnlockSuperseded extends Error {
  constructor() { super("That unlock was replaced by a newer one."); this.name = "UnlockSuperseded"; }
}

let failedSinceOpen = 0;
/** Wrong passwords tried before the last successful unlock. Read once. */
export function takeFailedTries(): number { const n = failedSinceOpen; failedSinceOpen = 0; return n; }

/** Asks for the password (or passkey) again before a security setting is changed. Throws a message safe to show. */
export async function confirmOwner(passphrase: string): Promise<void> {
  const raw = window.localStorage.getItem(SEALED_KEY);
  const sealed = await readSealed();
  if (!raw || !sealed) throw new Error("The lock is not on.");
  const x = safeJsonParse(raw) as { kdf?: string; iterations?: number; salt?: string; credentialId?: string; prfSalt?: string; rpId?: string };
  let k: number;
  if (x.kdf === KDF_PASSKEY) {
    const secret = await passkeyPrf(x.credentialId!, x.prfSalt!, x.rpId).catch(() => { throw new Error("The passkey was not confirmed."); });
    k = await cryptoClient.derive({ kind: "prf", secret, salt: unb64(x.salt!), info: `${FORMAT}|v${VERSION}` });
  } else {
    const wait = lockWait();
    if (wait > 0) throw new Error(`Too many wrong attempts. Try again in ${wait} seconds.`);
    k = await cryptoClient.derive({ kind: "pbkdf2", secret: passphrase, salt: unb64(x.salt!), iterations: x.iterations! });
  }
  try { await open(sealed, k); } catch { noteFail(); throw new Error("Wrong password."); } finally { void cryptoClient.drop(k).catch(() => {}); }
}

const FAIL_KEY = "overbill:vault-fail";
const failures = limiter(FAIL_KEY, () => window.localStorage);
const lockWait = (): number => failures.wait();
const noteFail = () => failures.fail();

/**
 * Small side stores (balances, goals, hand-added subscriptions) are sealed with the same key, one entry each, so turning the lock on
 * leaves no readable copy of them either. Each entry has its own fresh IV and its name bound in as authenticated data.
 */
export const SIDE_PREFIX = "overbill:vault-side:";
const sideAad = (name: string) => new TextEncoder().encode(`${FORMAT}|side|${name}|AES-256-GCM`);
export async function sealSide(name: string, json: string): Promise<void> {
  const k = key;
  if (k === null) throw new Error("locked");
  // One write at a time, in the order they were asked for, so an older edit can never land after a newer one.
  const run = sideChain.then(async () => {
    const { iv, data } = await cryptoClient.encrypt(k, json, sideAad(name));
    if (key !== k) throw new Error("locked");
    window.localStorage.setItem(SIDE_PREFIX + name, JSON.stringify({ iv: b64(iv), data: b64(data) }));
  });
  sideChain = run.then(() => {}, () => {});
  return run;
}
let sideChain: Promise<void> = Promise.resolve();
/** null when nothing is stored; throws if the entry is damaged or the lock is on. */
export async function openSide(name: string): Promise<string | null> {
  const k = key, raw = window.localStorage.getItem(SIDE_PREFIX + name);
  if (k === null) throw new Error("locked");
  if (raw === null) return null;
  const x = safeJsonParse(raw) as { iv: string; data: string };
  const plain = await cryptoClient.decrypt(k, unb64(x.iv), unb64(x.data), sideAad(name));
  if (key !== k) throw new Error("locked"); // the lock closed while this was decrypting: never hand plaintext back
  return plain;
}
const sideNames = (): string[] => { try { return Object.keys(window.localStorage).filter((k) => k.startsWith(SIDE_PREFIX)).map((k) => k.slice(SIDE_PREFIX.length)); } catch { return []; } };

export function lockVault() { unlockTurn++; dropKey(); saltB64 = ""; pending = null; if (timer) { clearTimeout(timer); timer = null; } emit(); }
export const announceUnlocked = () => emit();

let pending: string | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;
let writing: Promise<void> = Promise.resolve();

/** Seals and stores a snapshot. Called by the repository on every save; a no-op while locked, so a locked app can never overwrite the data. */
export function sealSoon(json: string) {
  if (key === null) return;
  pending = json;
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => void flushSeal(), 150);
}

export function flushSeal(): Promise<void> {
  if (timer) { clearTimeout(timer); timer = null; }
  const json = pending;
  pending = null;
  if (json === null || key === null) return writing;
  writing = writing.then(async () => { try { await store(await seal(json)); sealFailed = false; reportSave(true); } catch { sealFailed = true; if (key !== null) reportSave(false); /* storage full: the next save tries again */ } });
  return writing;
}

let sealFailed = false;
/** True when the latest attempt to write the sealed copy failed, so locking now would lose what is only in memory. */
export const lastSealFailed = (): boolean => sealFailed;

/** Turns the lock off: the data is written back as it was before, then the sealed copy is removed. Needs the app unlocked. */
export async function disableVault(currentJson: string): Promise<void> {
  if (key === null) throw new Error("Unlock first.");
  await flushSeal();
  try { window.localStorage.setItem(PLAIN_KEY, currentJson); setKnownRaw(currentJson); }
  catch {
    // Too big for localStorage: write it back the way large data is normally kept (IndexedDB) and mark it so.
    try {
      await entitySave(JSON.parse(currentJson));
      window.localStorage.setItem("overbill:big", "1");
    } catch { throw new Error("Your data could not be saved without the lock, so the lock is still on. Download a backup, free up some space and try again."); }
    markLoaded(); // this tab already holds what was just written, so its later saves must not wait for a load
  }
  await sideChain; // writes still in flight must land before the entries are read back
  const converted: [string, string][] = [], written: [string, string | null][] = [];
  try {
    for (const name of sideNames()) { const j = await openSide(name); if (j !== null) converted.push([name, j]); }
    for (const [name, j] of converted) { written.push([name, window.localStorage.getItem(name)]); window.localStorage.setItem(name, j); }
  } catch {
    // Keep the encrypted entries and undo the readable copies: the lock is still on, so nothing may be left readable.
    for (const [name, prev] of written) { try { if (prev === null) window.localStorage.removeItem(name); else window.localStorage.setItem(name, prev); } catch { /* ignore */ } }
    throw new Error("Your data could not be saved without the lock, so the lock is still on. Download a backup, free up some space and try again.");
  }
  for (const [name] of converted) window.localStorage.removeItem(SIDE_PREFIX + name);
  window.localStorage.removeItem(SEALED_KEY);
  markLockOff(true);
  reportSave(true);
  void kvDelete(SEALED_IDB).catch(() => {});
  dropKey(); saltB64 = "";
  emit();
}

const ERASED_KEY = "overbill:erased";
/** Tells other open tabs to let go of what they hold, so none of them writes erased data back (see the store's listener). */
const announceErase = () => { try { window.localStorage.setItem(ERASED_KEY, String(Date.now())); } catch { /* storage blocked: nothing to tell */ } };

/** Erases the locked data (the "forgot my passphrase" path). */
export async function eraseVault(): Promise<boolean> {
  announceErase();
  await kvDelete("backup-file-handle").catch(() => {}); // the automatic backup file must not receive what is left after an erase
  try { window.localStorage.removeItem(SEALED_KEY); window.localStorage.removeItem(PLAIN_KEY); for (const name of sideNames()) window.localStorage.removeItem(SIDE_PREFIX + name); } catch { /* ignore */ }
  const rest = Promise.all([clearSnapshot(), clearBigPlaintext(), mirrorClear(), typeof indexedDB !== "undefined" ? kvDelete(SEALED_IDB).then(() => true, () => false) : true]);
  dropKey(); pending = null; emit();
  return (await rest).every(Boolean);
}

/** Erases only the sealed copy and its side entries. Readable data kept without the lock is left alone. */
export async function eraseSealedOnly(): Promise<boolean> {
  announceErase();
  try { window.localStorage.removeItem(SEALED_KEY); for (const name of sideNames()) window.localStorage.removeItem(SIDE_PREFIX + name); } catch { return false; }
  dropKey(); pending = null; emit();
  return typeof indexedDB === "undefined" || kvDelete(SEALED_IDB).then(() => true, () => false);
}

// With the lock on, two unlocked tabs each hold their own copy. When another tab saves, this one locks, so its older copy can never be sealed over the newer one.
if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
  window.addEventListener("storage", (e) => {
    if (e.key === ERASED_KEY) { if (timer) { clearTimeout(timer); timer = null; } pending = null; dropKey(); emit(); return; }
    if (e.key === SEALED_KEY && e.oldValue !== null && e.newValue !== null && e.oldValue !== e.newValue && key !== null) {
      const lost = pending !== null;
      lockVault();
      if (lost) notify({ message: "Locked: another tab saved newer data, so your last edit in this tab was not kept", tone: "bad" });
    }
  });
}

export const idleMinutes = (): number => { try { const n = Number(window.localStorage.getItem(IDLE_KEY)); return [1, 5, 15, 30].includes(n) ? n : 15; } catch { return 15; } };
export const setIdleMinutes = (n: number) => { try { window.localStorage.setItem(IDLE_KEY, String(n)); emit(); } catch { /* ignore */ } };
const HIDDEN_KEY = "overbill:vault-hidden-secs";
/** How long the tab may be out of sight before the lock closes: at once (0), after a minute or five (the default). */
export const hiddenLockSeconds = (): number => { try { const n = Number(window.localStorage.getItem(HIDDEN_KEY)); return [0, 60, 300].includes(n) && window.localStorage.getItem(HIDDEN_KEY) !== null ? n : 300; } catch { return 300; } };
export const setHiddenLockSeconds = (n: number) => { try { window.localStorage.setItem(HIDDEN_KEY, String(n)); emit(); } catch { /* ignore */ } };


/** Turns the lock on with a hardware-backed passkey (WebAuthn PRF) instead of a passphrase. Needs a click. */
export async function enableVaultWithPasskey(snapshot: Snapshot): Promise<void> {
  const header = await createPasskey();
  const salt = randomBytes(16);
  const secret = await passkeyPrf(header.credentialId, header.prfSalt, header.rpId);
  kdf = KDF_PASSKEY; iters = 0; passkeyHeader = header; saltB64 = b64(salt);
  key = await cryptoClient.derive({ kind: "prf", secret, salt, info: `${FORMAT}|v${VERSION}` });
  const currentJson = snap(snapshot); // read only now: the passkey prompt can stay open for a long time, and another tab may have saved meanwhile
  const sealed = await seal(currentJson);
  if ((await open(sealed, key)) !== currentJson) { dropKey(); throw new Error("The lock could not be verified, so nothing was changed."); }
  await store(sealed);
  markLockOff(false);
  await removePlaintext();
  await dropPlainDrafts();
}

/** Unlocks a passkey vault. Returns the saved data as JSON, or throws a message safe to show. */
/** Face ID, Touch ID or the security key did not confirm: cancelled, timed out, failed to match, or the sheet was taken away by a call or the lock screen. Not a wrong secret, so it never counts as a failed try. */
export class PasskeyNotConfirmed extends Error {
  constructor() { super("Face ID or Touch ID did not confirm. Nothing was unlocked. Tap Unlock to try again; your device passcode works too."); this.name = "PasskeyNotConfirmed"; }
}
export const isPasskeyDeclined = (e: unknown): boolean => !!e && typeof e === "object" && ["NotAllowedError", "AbortError", "TimeoutError", "InvalidStateError"].includes((e as { name?: unknown }).name as string);

export async function unlockVaultWithPasskey(): Promise<string> {
  const turn = ++unlockTurn;
  const raw = window.localStorage.getItem(SEALED_KEY);
  if (!raw) throw new Error("Nothing is locked on this device.");
  let x: { kdf?: string; salt?: string; credentialId?: string; prfSalt?: string; rpId?: string };
  try { x = safeJsonParse(raw) as typeof x; } catch { throw new Error("The locked data on this device is damaged."); }
  if (x.kdf !== KDF_PASSKEY || !x.salt || !x.credentialId || !x.prfSalt) throw new Error("This lock does not use a passkey.");
  const sealed = await readSealed();
  if (!sealed) throw new Error("The locked data on this device is damaged.");
  let secret: Uint8Array;
  try { secret = await passkeyPrf(x.credentialId, x.prfSalt, x.rpId); } catch (e) { if (isPasskeyDeclined(e)) throw new PasskeyNotConfirmed(); throw new Error(e instanceof Error && /PRF/.test(e.message) ? e.message : "The passkey was not confirmed."); }
  const k = await cryptoClient.derive({ kind: "prf", secret, salt: unb64(x.salt), info: `${FORMAT}|v${VERSION}` });
  let json: string;
  try { json = await open(sealed, k); } catch { void cryptoClient.drop(k); throw new Error("That passkey does not open this data."); }
  await clearBigPlaintext();
  if (turn !== unlockTurn) { void cryptoClient.drop(k); throw new UnlockSuperseded(); }
  dropKey();
  key = k; saltB64 = x.salt; iters = 0; kdf = KDF_PASSKEY; passkeyHeader = { credentialId: x.credentialId, prfSalt: x.prfSalt, rpId: x.rpId };
  return json;
}
