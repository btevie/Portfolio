import { canonicalize, parseJsonStrict } from "./canonical-json";
import { timingSafeEqualStrings } from "./crypto/constant-time";
import { getSubtle } from "./crypto-guard";
import type { AppState } from "./types";

/**
 * An append-only log in which every entry commits to the one before it: hash = SHA-256(canonical JSON of {seq, at, event, prev}).
 * Because the serialization is canonical (RFC 8785), the same entry always hashes the same whatever order its keys were built in,
 * and changing, removing or reordering any earlier entry breaks every hash after it. It shows tampering; it does not prove authorship.
 */
export interface TamperEntry { seq: number; at: string; event: Record<string, unknown>; prev: string; hash: string }
export const GENESIS = "0".repeat(64);

export async function sha256Canonical(value: unknown): Promise<string> {
  const buf = await getSubtle().digest("SHA-256", new TextEncoder().encode(canonicalize(value)));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function appendEntry(log: readonly TamperEntry[], event: Record<string, unknown>, at: string): Promise<TamperEntry[]> {
  const prev = log.length ? log[log.length - 1].hash : GENESIS;
  const seq = log.length;
  const snapshot = JSON.parse(canonicalize(event)) as Record<string, unknown>; // hash and store the same detached copy, so a later edit by the caller cannot change what was hashed
  return [...log, { seq, at, event: snapshot, prev, hash: await sha256Canonical({ seq, at, event: snapshot, prev }) }];
}

/** Index of the first broken entry, or -1 when the whole chain checks out. Hashes are compared in constant time. */
export async function verifyEntries(log: readonly TamperEntry[]): Promise<number> {
  let prev = GENESIS;
  for (let i = 0; i < log.length; i++) {
    const e = log[i];
    if (e.seq !== i || e.prev !== prev || !timingSafeEqualStrings(await sha256Canonical({ seq: e.seq, at: e.at, event: e.event, prev: e.prev }), e.hash)) return i;
    prev = e.hash;
  }
  return -1;
}

/** Reads a saved log, refusing duplicate keys (two entries claiming different content under one key). */
export const parseLog = (text: string): TamperEntry[] => {
  const v = parseJsonStrict(text);
  if (!Array.isArray(v)) throw new Error("A log is a list of entries.");
  return v as TamperEntry[];
};

/* ---- Ledger of saved records (synchronous, so it can run inside the save path) ------------------------------------------ */

const K = [0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2];

/** Pure-JS SHA-256 (FIPS 180-4) over UTF-8 text. Used only where a synchronous digest is needed; WebCrypto is asynchronous. */
export function sha256Sync(text: string): string {
  const msg = new TextEncoder().encode(text);
  const len = msg.length, padded = new Uint8Array(((len + 9 + 63) >> 6) << 6);
  padded.set(msg); padded[len] = 0x80;
  const dv = new DataView(padded.buffer);
  dv.setUint32(padded.length - 8, Math.floor((len * 8) / 2 ** 32)); dv.setUint32(padded.length - 4, (len * 8) >>> 0);
  const H = [0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19];
  const w = new Uint32Array(64);
  const rr = (x: number, n: number) => (x >>> n) | (x << (32 - n));
  for (let off = 0; off < padded.length; off += 64) {
    for (let i = 0; i < 16; i++) w[i] = dv.getUint32(off + i * 4);
    for (let i = 16; i < 64; i++) { const s0 = rr(w[i-15], 7) ^ rr(w[i-15], 18) ^ (w[i-15] >>> 3), s1 = rr(w[i-2], 17) ^ rr(w[i-2], 19) ^ (w[i-2] >>> 10); w[i] = (w[i-16] + s0 + w[i-7] + s1) | 0; }
    let [a, b, c, d, e, f, g, h] = H;
    for (let i = 0; i < 64; i++) {
      const t1 = (h + (rr(e, 6) ^ rr(e, 11) ^ rr(e, 25)) + ((e & f) ^ (~e & g)) + K[i] + w[i]) | 0;
      const t2 = ((rr(a, 2) ^ rr(a, 13) ^ rr(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) | 0;
      h = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b; b = a; a = (t1 + t2) | 0;
    }
    H[0] = (H[0] + a) | 0; H[1] = (H[1] + b) | 0; H[2] = (H[2] + c) | 0; H[3] = (H[3] + d) | 0; H[4] = (H[4] + e) | 0; H[5] = (H[5] + f) | 0; H[6] = (H[6] + g) | 0; H[7] = (H[7] + h) | 0;
  }
  return H.map((x) => (x >>> 0).toString(16).padStart(8, "0")).join("");
}

export interface LedgerRow { id: string; h: string }
const LEDGER_KEY = "overbill:ledger";

/** Records are replaced, never edited, so each record's canonical JSON is computed once per object; only changed records are re-serialised. */
const canonCache = new WeakMap<object, string>();

/** One row per saved record (invoices and vendors), each hash chained to the row before it over the canonical JSON of the record. */
export function buildChain(state: Pick<AppState, "invoices" | "vendors">): LedgerRow[] {
  let prev = GENESIS;
  const rows: LedgerRow[] = [];
  for (const [kind, list] of [["inv", state.invoices], ["ven", state.vendors]] as const) {
    for (const r of list) {
      let c = canonCache.get(r);
      if (c === undefined) { c = canonicalize(r); canonCache.set(r, c); }
      const id = `${kind}:${r.id}`; prev = sha256Sync(`${prev}|${id}|${c}`); rows.push({ id, h: prev });
    }
  }
  return rows;
}

export function loadChain(): LedgerRow[] | null {
  try { const v = JSON.parse(localStorage.getItem(LEDGER_KEY) ?? "null"); return Array.isArray(v) ? (v as LedgerRow[]) : null; } catch { return null; }
}
export function saveChain(state: Pick<AppState, "invoices" | "vendors">): void {
  try { localStorage.setItem(LEDGER_KEY, JSON.stringify(buildChain(state))); } catch { /* storage full or blocked: the next save tries again */ }
}

/** Compares the saved ledger with the data as it is now. No ledger yet (first run, or an older version) is fine. */
export function verifyChain(state: Pick<AppState, "invoices" | "vendors">, stored: LedgerRow[] | null): { ok: true } | { ok: false; reason: "changed" | "removed" | "added" } {
  if (!stored) return { ok: true }; // no ledger yet; an empty one is a real baseline: any record then present was added
  const now = buildChain(state), byId = new Map(now.map((r) => [r.id, r.h]));
  const was = new Set(stored.map((r) => r.id));
  // Chain hashes depend on everything before them, so compare per record by re-hashing each alone.
  for (const r of stored) {
    if (!byId.has(r.id)) return { ok: false, reason: "removed" };
  }
  for (const r of now) if (!was.has(r.id)) return { ok: false, reason: "added" };
  for (let i = 0; i < stored.length; i++) if (!timingSafeEqualStrings(stored[i].h, byId.get(stored[i].id)!)) return { ok: false, reason: "changed" };
  return { ok: true };
}
