import type { AppState } from "./types";

/**
 * Tamper-evident ledger over the stored data. Every invoice, medical record and recovery case is hashed, and the hashes are chained:
 * link_n = SHA-256(link_{n-1} || record id || SHA-256(canonical record)). The chain is saved next to the data on every successful save.
 * On load it is recomputed from the data actually loaded; if it differs, something changed the stored data outside Overbill
 * (a script, an extension, hand-editing in dev tools) and the person is warned. Honest limit: this catches edits that did not also
 * rewrite the chain; someone with full write access to storage can recompute it, which is why the encrypted lock is the real defence.
 * (`tamper-log.ts` is the separate append-only event log.)
 */
export const CHAIN_KEY = "overbill:chain";
// Version 2 puts each record's id into its link, so a record moved to another key (a medical entry under a different invoice) breaks the chain. Version 1 chains are read as "nothing to compare" and rewritten on the next save.
export const CHAIN_VERSION = 2;

const K = new Uint32Array([0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2]);

/** Synchronous SHA-256 (so saving never has to wait). Checked against crypto.subtle in the tests. */
export function sha256Hex(text: string): string {
  const data = new TextEncoder().encode(text);
  const len = data.length, padded = new Uint8Array(((len + 9 + 63) >> 6) << 6);
  padded.set(data); padded[len] = 0x80;
  const dv = new DataView(padded.buffer);
  dv.setUint32(padded.length - 8, Math.floor((len * 8) / 0x100000000)); dv.setUint32(padded.length - 4, (len * 8) >>> 0);
  const h = new Uint32Array([0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19]), w = new Uint32Array(64);
  const rr = (x: number, n: number) => (x >>> n) | (x << (32 - n));
  for (let o = 0; o < padded.length; o += 64) {
    for (let i = 0; i < 16; i++) w[i] = dv.getUint32(o + i * 4);
    for (let i = 16; i < 64; i++) { const a = rr(w[i-15], 7) ^ rr(w[i-15], 18) ^ (w[i-15] >>> 3), b = rr(w[i-2], 17) ^ rr(w[i-2], 19) ^ (w[i-2] >>> 10); w[i] = (w[i-16] + a + w[i-7] + b) | 0; }
    let [a, b, c, d, e, f, g, hh] = h;
    for (let i = 0; i < 64; i++) {
      const t1 = (hh + (rr(e, 6) ^ rr(e, 11) ^ rr(e, 25)) + ((e & f) ^ (~e & g)) + K[i] + w[i]) | 0, t2 = ((rr(a, 2) ^ rr(a, 13) ^ rr(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) | 0;
      hh = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b; b = a; a = (t1 + t2) | 0;
    }
    h[0] += a; h[1] += b; h[2] += c; h[3] += d; h[4] += e; h[5] += f; h[6] += g; h[7] += hh;
  }
  return Array.from(h, (x) => x.toString(16).padStart(8, "0")).join("");
}

/** JSON with sorted keys and undefined dropped, so the same data always gives the same text. */
export function canonical(v: unknown): string {
  if (v === null || typeof v !== "object") return JSON.stringify(v) ?? "null";
  if (Array.isArray(v)) return `[${v.map((x) => canonical(x === undefined ? null : x)).join(",")}]`;
  const o = v as Record<string, unknown>;
  return `{${Object.keys(o).filter((k) => o[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${canonical(o[k])}`).join(",")}}`;
}

type Src = Pick<AppState, "invoices" | "recovery" | "medicalBills">;
export interface Chain { v: number; head: string; ids: string[]; links: string[] }
const digests = new WeakMap<object, string>(); // records are replaced, never edited, so a digest is computed once per object

function records(state: Src): { id: string; data: object }[] {
  const out: { id: string; data: object }[] = [];
  for (const i of state.invoices) out.push({ id: `invoice:${i.id}`, data: i });
  for (const r of state.recovery) out.push({ id: `recovery:${r.id}`, data: r });
  for (const [id, m] of Object.entries(state.medicalBills ?? {})) out.push({ id: `medical:${id}`, data: m as object });
  return out.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

export function buildChain(state: Src): Chain {
  let prev = sha256Hex("overbill-chain-genesis");
  const ids: string[] = [], links: string[] = [];
  for (const r of records(state)) {
    let d = digests.get(r.data);
    if (!d) { d = sha256Hex(canonical(r.data)); digests.set(r.data, d); }
    prev = sha256Hex(`${prev}\n${r.id}\n${d}`);
    ids.push(r.id); links.push(prev.slice(0, 16));
  }
  return { v: CHAIN_VERSION, head: prev, ids, links };
}

export type Verdict = { ok: true } | { ok: false; reason: "changed" | "added" | "removed"; id?: string };

/** Compares the data in hand with the chain saved with it. A missing or older-version chain is not an alarm (nothing to compare). */
export function verifyStateChain(state: Src, stored: Chain | null): Verdict {
  if (!stored || stored.v !== CHAIN_VERSION) return { ok: true };
  const now = buildChain(state);
  if (now.head === stored.head) return { ok: true };
  const n = Math.min(now.links.length, stored.links.length);
  for (let i = 0; i < n; i++) if (now.ids[i] !== stored.ids[i] || now.links[i] !== stored.links[i]) return { ok: false, reason: now.ids[i] === stored.ids[i] ? "changed" : now.ids.length > stored.ids.length ? "added" : "removed", id: now.ids[i] };
  return now.links.length > stored.links.length ? { ok: false, reason: "added", id: now.ids[n] } : { ok: false, reason: "removed", id: stored.ids[n] };
}

export function loadChain(storage: Pick<Storage, "getItem"> = localStorage): Chain | null {
  try { const c = JSON.parse(storage.getItem(CHAIN_KEY) ?? "null") as Chain | null; return c && typeof c.head === "string" && Array.isArray(c.ids) && Array.isArray(c.links) ? c : null; } catch { return null; }
}
export function saveChain(state: Src, storage: Pick<Storage, "setItem"> = localStorage): void {
  try { storage.setItem(CHAIN_KEY, JSON.stringify(buildChain(state))); } catch { /* storage full: the next save tries again */ }
}

/**
 * A save writes the data first and the chain second. If the power goes (or the system kills the page) between the two, the next start sees data
 * that does not match its chain, which looks exactly like tampering. A marker set before the data is written and cleared after the chain tells
 * the two apart: a mismatch with the marker present is an interrupted save, not an attack.
 */
export const PENDING_KEY = "overbill:chain-pending";
type Kv = Pick<Storage, "getItem" | "setItem" | "removeItem">;
export function markChainPending(storage: Kv = localStorage): void { try { storage.setItem(PENDING_KEY, String(Date.now())); } catch { /* storage full: the save will fail too */ } }
export function clearChainPending(storage: Kv = localStorage): void { try { storage.removeItem(PENDING_KEY); } catch { /* nothing to clear */ } }
/** True once if the last save never finished. The marker is removed so it only excuses one mismatch. */
export function takeChainPending(storage: Kv = localStorage): boolean {
  try { const v = storage.getItem(PENDING_KEY); if (v === null) return false; storage.removeItem(PENDING_KEY); return true; } catch { return false; }
}
