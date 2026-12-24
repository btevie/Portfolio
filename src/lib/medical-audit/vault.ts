import { randomBytes } from "../crypto-guard";
import { cryptoClient } from "../crypto/client";
import { parseJsonStrict } from "../canonical-json";
import { decryptBackup, encryptBackup, isEncryptedBackup } from "../crypto-backup";
import { passphraseProblem } from "../vault";
import type { RecordStore, StoredRecord } from "./store";
import type { Estimate } from "./estimate";
import type { Eob, PhiProfile, ProviderBill } from "./types";

/**
 * The medical workspace's own sealed store. Every bill, line item and attached file is encrypted with AES-256-GCM before it
 * is written; the key comes from a passphrase through PBKDF2-SHA-256 (random 16-byte salt) and lives only inside the crypto worker.
 * Each record's id and kind are bound into the ciphertext, so a record cannot be swapped for another or edited. Locking drops the
 * key, so nothing already sealed can be opened without the passphrase. JavaScript cannot overwrite a string in memory: "wipe" means
 * every reference this module holds is released, and the page must drop its own copies when it hears `onLock`.
 */
const FORMAT = "overbill-medical-vault";
const VERSION = 1;
export const MEDICAL_ITERATIONS = 600_000;
const MIN_ITERATIONS = 100_000;
export const DEFAULT_IDLE_MS = 2 * 60_000;

export interface WorkspaceBill {
  id: string; title: string; provider: string; createdAt: string;
  bill: ProviderBill; eob?: Eob; /** A Good Faith Estimate or vendor quote to hold the final charges against. */ estimate?: Estimate; phi: PhiProfile; blobIds: string[];
}
export class TamperError extends Error { constructor() { super("This record failed its integrity check and was not opened."); this.name = "TamperError"; } }

const b64 = (b: Uint8Array) => { let s = ""; for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192)); return btoa(s); };
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const aad = (iterations: number, kind: string, id: string) => new TextEncoder().encode(`${FORMAT}|v${VERSION}|PBKDF2-SHA256|AES-256-GCM|${iterations}|${kind}|${id}`);
const CHECK = "overbill-medical-vault-ok";

const MAX_ITERATIONS = 5_000_000;
/** "meta" holds the encryption header: no bill or file may use that name. */
const RESERVED = "meta";
const checkId = (id: string) => { if (id === RESERVED || typeof id !== "string" || !id) throw new Error("That record name is reserved."); };

export type VaultState = "none" | "locked" | "unlocked";

export class MedicalVault {
  private handle: number | null = null;
  private iterations = MEDICAL_ITERATIONS;
  /** Bumped on every lock: a read or write that was in flight when the lock happened is discarded. */
  private epoch = 0;
  private lockers = new Set<() => void>();
  private watchers = new Set<() => void>();
  private idle: ReturnType<typeof setTimeout> | null = null;
  private detach: (() => void) | null = null;

  constructor(private store: RecordStore, private opts: { iterations?: number; idleMs?: number } = {}) {}

  get unlocked() { return this.handle !== null; }
  async state(): Promise<VaultState> { return this.handle !== null ? "unlocked" : (await this.store.get("meta")) ? "locked" : "none"; }
  /** Called after every lock, change of state or timer reset. */
  subscribe(f: () => void) { this.watchers.add(f); return () => void this.watchers.delete(f); }
  /** Called once each time the vault locks, so the page can drop its decrypted copies. */
  onLock(f: () => void) { this.lockers.add(f); return () => void this.lockers.delete(f); }
  private emit() { this.watchers.forEach((f) => f()); }

  async create(passphrase: string): Promise<void> {
    const weak = passphraseProblem(passphrase);
    if (weak) throw new Error(weak);
    const iterations = Math.max(MIN_ITERATIONS, this.opts.iterations ?? MEDICAL_ITERATIONS);
    if (!Number.isInteger(iterations) || iterations > MAX_ITERATIONS) throw new Error("That key-stretching count is outside the supported range.");
    // One creation at a time across tabs, where the browser offers locks: two tabs must not each write a header for a different key.
    const locks = typeof navigator !== "undefined" ? (navigator as Navigator & { locks?: { request: <T>(name: string, cb: () => Promise<T>) => Promise<T> } }).locks : undefined;
    const run = () => this.createLocked(passphrase, iterations);
    return locks ? locks.request("overbill-medical-vault-create", run) : run();
  }

  private async createLocked(passphrase: string, iterations: number): Promise<void> {
    if (await this.store.get("meta")) throw new Error("A medical vault already exists here.");
    const epoch = this.epoch, salt = randomBytes(16);
    const h = await cryptoClient.derive({ kind: "pbkdf2", secret: passphrase, salt, iterations });
    let kept = false;
    try {
      const { iv, data } = await cryptoClient.encrypt(h, CHECK, aad(iterations, "meta", "meta"));
      if (epoch !== this.epoch) throw new Error("The medical vault was locked before it finished opening.");
      await this.store.put({ id: "meta", kind: "meta", v: VERSION, iterations, salt: b64(salt), iv: b64(iv), data: b64(data) });
      if (epoch !== this.epoch) throw new Error("The medical vault was locked before it finished opening.");
      this.open(h, iterations);
      kept = true;
    } finally { if (!kept) await cryptoClient.drop(h).catch(() => {}); } // a failed creation must not leave a key in memory
  }

  async unlock(passphrase: string): Promise<void> {
    const meta = await this.store.get("meta");
    if (!meta?.salt || !meta.iterations) throw new Error("There is no medical vault to unlock.");
    // A huge or tiny count in a doctored header is never honoured.
    if (!Number.isInteger(meta.iterations) || meta.iterations < MIN_ITERATIONS || meta.iterations > MAX_ITERATIONS) throw new Error("Wrong passphrase, or the vault has been changed.");
    const epoch = this.epoch;
    const h = await cryptoClient.derive({ kind: "pbkdf2", secret: passphrase, salt: unb64(meta.salt), iterations: meta.iterations });
    try {
      if ((await cryptoClient.decrypt(h, unb64(meta.iv), unb64(meta.data), aad(meta.iterations, "meta", "meta"))) !== CHECK) throw new Error("bad");
    } catch { await cryptoClient.drop(h).catch(() => {}); throw new Error("Wrong passphrase, or the vault has been changed."); }
    if (epoch !== this.epoch) { await cryptoClient.drop(h).catch(() => {}); throw new Error("The medical vault was locked before it finished opening."); } // locked while unlocking: stay locked
    this.open(h, meta.iterations);
  }

  private open(h: number, iterations: number) {
    this.lock(false);
    this.handle = h; this.iterations = iterations;
    this.touch();
    this.emit();
  }

  /** Drops the key and tells the page to forget what it decrypted. Safe to call when already locked. */
  lock(notify = true) {
    const h = this.handle;
    this.handle = null; this.epoch++;
    if (this.idle) { clearTimeout(this.idle); this.idle = null; }
    if (h !== null) { void cryptoClient.drop(h).catch(() => {}); if (notify) { this.lockers.forEach((f) => f()); this.emit(); } }
  }

  /** Restarts the idle timer. Call on any user activity. */
  touch() {
    if (this.handle === null) return;
    if (this.idle) clearTimeout(this.idle);
    this.idle = setTimeout(() => this.lock(), this.opts.idleMs ?? DEFAULT_IDLE_MS);
  }

  /** Browser wiring: lock on idle (via `touch`), when the tab is hidden, and when the page is closed or put in the back/forward cache. */
  attachAutoLock(win: Pick<Window, "addEventListener" | "removeEventListener"> = window, doc: Pick<Document, "addEventListener" | "removeEventListener" | "hidden"> = document, grace: () => number = () => 0): () => void {
    this.detach?.();
    let wait: ReturnType<typeof setTimeout> | null = null;
    const act = () => this.touch(), gone = () => this.lock();
    const hide = () => {
      if (wait) { clearTimeout(wait); wait = null; }
      if (!doc.hidden) return;
      const ms = grace();
      if (ms > 0) wait = setTimeout(() => this.lock(), ms); else this.lock();
    };
    const events = ["pointerdown", "keydown", "touchstart", "scroll"] as const;
    events.forEach((e) => win.addEventListener(e, act, { passive: true } as AddEventListenerOptions));
    doc.addEventListener("visibilitychange", hide);
    win.addEventListener("pagehide", gone);
    win.addEventListener("beforeunload", gone);
    const off = () => { if (wait) clearTimeout(wait); events.forEach((e) => win.removeEventListener(e, act)); doc.removeEventListener("visibilitychange", hide); win.removeEventListener("pagehide", gone); win.removeEventListener("beforeunload", gone); this.detach = null; };
    this.detach = off;
    return off;
  }

  private async seal(kind: "bill" | "blob", id: string, plaintext: string): Promise<StoredRecord> {
    const h = this.handle, epoch = this.epoch;
    if (h === null) throw new Error("The medical vault is locked.");
    const { iv, data } = await cryptoClient.encrypt(h, plaintext, aad(this.iterations, kind, id));
    if (epoch !== this.epoch) throw new Error("The medical vault is locked."); // locked while encrypting: nothing is written
    return { id, kind, v: VERSION, iv: b64(iv), data: b64(data) };
  }

  private async unseal(r: StoredRecord): Promise<string> {
    const h = this.handle, epoch = this.epoch;
    if (h === null) throw new Error("The medical vault is locked.");
    let text: string;
    try { text = await cryptoClient.decrypt(h, unb64(r.iv), unb64(r.data), aad(this.iterations, r.kind, r.id)); } catch { throw new TamperError(); }
    if (epoch !== this.epoch) throw new Error("The medical vault is locked.");
    return text;
  }

  /** Seals and writes one record. A name already used by the other kind of record is refused; a lock during sealing, or just before the write, discards it. */
  private async write(kind: "bill" | "blob", id: string, plaintext: string): Promise<void> {
    checkId(id);
    const epoch = this.epoch, existing = await this.store.get(id);
    if (existing && existing.kind !== kind) throw new Error("That record name is already used by something else.");
    const r = await this.seal(kind, id, plaintext);
    if (epoch !== this.epoch) throw new Error("The medical vault is locked.");
    await this.store.put(r);
  }
  async putBill(b: WorkspaceBill): Promise<void> { this.touch(); await this.write("bill", b.id, JSON.stringify(b)); }
  async getBill(id: string): Promise<WorkspaceBill | undefined> { this.touch(); if (id === RESERVED) return undefined; const r = await this.store.get(id); return r?.kind === "bill" ? (parseJsonStrict(await this.unseal(r)) as WorkspaceBill) : undefined; }
  async listBills(): Promise<WorkspaceBill[]> {
    this.touch();
    const out: WorkspaceBill[] = [];
    for (const r of await this.store.all()) if (r.kind === "bill") out.push(parseJsonStrict(await this.unseal(r)) as WorkspaceBill);
    return out.sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
  }
  async deleteBill(id: string): Promise<void> {
    this.touch();
    checkId(id);
    const b = await this.getBill(id);
    for (const blob of b?.blobIds ?? []) await this.store.delete(blob);
    await this.store.delete(id);
  }

  async putBlob(id: string, bytes: Uint8Array, mime: string): Promise<void> { this.touch(); await this.write("blob", id, JSON.stringify({ mime, b64: b64(bytes) })); }
  async getBlob(id: string): Promise<{ mime: string; bytes: Uint8Array } | undefined> {
    this.touch();
    const r = await this.store.get(id);
    if (r?.kind !== "blob") return undefined;
    const x = parseJsonStrict(await this.unseal(r)) as { mime: string; b64: string };
    return { mime: x.mime, bytes: unb64(x.b64) };
  }

  /** Deletes everything, sealed data and header. There is no recovery. */
  async erase(): Promise<void> { this.lock(); await this.store.clear(); this.emit(); }

  // ───────── Encrypted-only backups ─────────

  /** The only way data leaves the vault as a file: sealed with its own passphrase (at least 12 characters). There is no plaintext export. */
  async exportBackup(backupPassphrase: string): Promise<string> {
    if (this.handle === null) throw new Error("The medical vault is locked.");
    const bills = await this.listBills(), blobs: Record<string, { mime: string; b64: string }> = {};
    for (const b of bills) for (const id of b.blobIds) { const x = await this.getBlob(id); if (x) blobs[id] = { mime: x.mime, b64: b64(x.bytes) }; }
    return encryptBackup(JSON.stringify({ format: "overbill-medical-workspace", version: 1, bills, blobs }), backupPassphrase);
  }

  /** Restores a backup made by `exportBackup`. A file that is not an encrypted backup is refused before anything is read. */
  async importBackup(file: string, backupPassphrase: string): Promise<number> {
    if (this.handle === null) throw new Error("The medical vault is locked.");
    if (!isEncryptedBackup(file)) throw new Error("Only encrypted medical backups can be imported. Plain files are refused.");
    const text = await decryptBackup(file, backupPassphrase);
    if (text === null) throw new Error("Wrong passphrase, or the file has been changed.");
    const x = parseJsonStrict(text) as { format?: string; bills?: WorkspaceBill[]; blobs?: Record<string, { mime: string; b64: string }> };
    if (x.format !== "overbill-medical-workspace" || !Array.isArray(x.bills)) throw new Error("This is not a medical workspace backup.");
    for (const [id, bl] of Object.entries(x.blobs ?? {})) await this.putBlob(id, unb64(bl.b64), bl.mime);
    for (const b of x.bills) await this.putBill(b);
    return x.bills.length;
  }
}
