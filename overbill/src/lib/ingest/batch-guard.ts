/**
 * Heavy-batch safety: memory and storage pressure during a big multi-file run, and releasing large buffers as soon as they are parsed.
 * Everything runs in this browser. The decisions (`assessMemory`, `judge`, `planChunks`) are pure so every threshold is unit-tested without a
 * browser; the guard only ever waits or stops cleanly, it never throws, and a file that is not opened is always reported, never dropped.
 */
import { assess, refreshStorageHealth, type StorageHealth } from "../data/storage-health";

export type MemoryLevel = "ok" | "tight" | "critical" | "unknown";
export interface MemoryReading { used?: number | null; limit?: number | null; /** Device RAM in GB, as the browser reports it (coarse). */ deviceGB?: number | null }
export interface MemoryHealth { level: MemoryLevel; used: number | null; limit: number | null; pct: number | null }

export const MEM_TIGHT_PCT = 75, MEM_CRITICAL_PCT = 90;
/** Parsing a file holds roughly this many times its size at once (bytes, decoded text, parsed rows). */
export const WORKING_FACTOR = 3;
/** Without a heap reading, a low-memory device (GB, as reported) is never given more than this many bytes of work at once. */
const LOW_DEVICE_GB = 2, LOW_DEVICE_BUDGET = 40 * 1024 * 1024;

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : null);

export function assessMemory(r: MemoryReading, incomingBytes = 0): MemoryHealth {
  const used = num(r.used), limit = num(r.limit) && (r.limit as number) > 0 ? (r.limit as number) : null;
  if (used === null || limit === null) {
    const gb = num(r.deviceGB), tinyDevice = gb !== null && gb > 0 && gb <= LOW_DEVICE_GB;
    return { level: tinyDevice && incomingBytes * WORKING_FACTOR > LOW_DEVICE_BUDGET ? "tight" : "unknown", used, limit, pct: null };
  }
  const pct = Math.round((used / limit) * 1000) / 10, after = used + Math.max(0, incomingBytes) * WORKING_FACTOR;
  const level: MemoryLevel = pct >= MEM_CRITICAL_PCT || after >= limit ? "critical" : pct >= MEM_TIGHT_PCT || after >= (limit * MEM_TIGHT_PCT) / 100 ? "tight" : "ok";
  return { level, used, limit, pct };
}

/** Reads what the browser will say about memory (Chromium's non-standard `performance.memory`, and `navigator.deviceMemory`). Nothing leaves the device. */
export function readMemory(perf: unknown = typeof performance === "undefined" ? undefined : performance, nav: unknown = typeof navigator === "undefined" ? undefined : navigator): MemoryReading {
  const mem = (perf as { memory?: { usedJSHeapSize?: number; jsHeapSizeLimit?: number } } | undefined)?.memory;
  return { used: mem?.usedJSHeapSize ?? null, limit: mem?.jsHeapSizeLimit ?? null, deviceGB: (nav as { deviceMemory?: number } | undefined)?.deviceMemory ?? null };
}

/**
 * Drops a large buffer as soon as it has been parsed. `ArrayBuffer.prototype.transfer` detaches the bytes at once instead of waiting for
 * garbage collection; where it is missing the reference is simply let go. Returns the bytes released. Safe on an already-detached buffer.
 */
export function releaseBuffer(b: ArrayBufferLike | ArrayBufferView | null | undefined): number {
  if (!b) return 0;
  const buf = (ArrayBuffer.isView(b) ? b.buffer : b) as ArrayBufferLike & { transfer?: (n?: number) => ArrayBuffer; detached?: boolean; resizable?: boolean };
  const n = buf.byteLength;
  if (!n || buf.detached) return 0;
  try { if (typeof buf.transfer === "function" && !(typeof SharedArrayBuffer !== "undefined" && buf instanceof SharedArrayBuffer)) { buf.transfer(0); return n; } } catch { /* cannot detach: the caller's reference going away is enough */ }
  return 0;
}

/** Named buffers held during a run. `release` and `releaseAll` free them straight away; `peak` shows the most that was ever held at once. */
export class BufferHold {
  private held = new Map<string, ArrayBufferLike | ArrayBufferView>();
  private size = 0;
  peak = 0;
  get bytes() { return this.size; }
  get count() { return this.held.size; }
  hold(key: string, b: ArrayBufferLike | ArrayBufferView): void { this.release(key); this.held.set(key, b); this.size += b.byteLength; this.peak = Math.max(this.peak, this.size); }
  release(key: string): number {
    const b = this.held.get(key);
    if (!b) return 0;
    this.held.delete(key); this.size -= b.byteLength;
    return releaseBuffer(b);
  }
  releaseAll(): number { let n = 0; for (const k of [...this.held.keys()]) n += this.release(k); return n; }
}

/** Splits a list of sizes into runs, each within a byte budget and a file count. Order is kept; a single oversize file is a run of its own. Returns indexes. */
export function planChunks(sizes: number[], maxBytes: number, maxCount = 25): number[][] {
  const out: number[][] = []; let cur: number[] = [], bytes = 0;
  sizes.forEach((s, i) => {
    const sz = Math.max(0, s);
    if (cur.length && (bytes + sz > maxBytes || cur.length >= Math.max(1, maxCount))) { out.push(cur); cur = []; bytes = 0; }
    cur.push(i); bytes += sz;
  });
  if (cur.length) out.push(cur);
  return out;
}

export type Verdict = { action: "go"; note?: string } | { action: "wait"; reason: "memory" | "storage"; message: string } | { action: "stop"; reason: "memory" | "storage"; message: string };

/** One decision from one memory reading and one storage reading. `waited` is how many times this file has already been given time to clear. */
export function judge(mem: MemoryHealth, storage: StorageHealth, waited: number, maxWaits: number): Verdict {
  // A full store means the results of this run could not be saved: stop before reading more, so nothing already read is lost.
  if (storage.level === "critical") return { action: "stop", reason: "storage", message: storage.writeRefused ? "Browser storage is full, so the rest was not opened. Export a copy and archive old bills, then add the remaining files." : `Browser storage is ${storage.pct}% full, so the rest was not opened. Export a copy and archive old bills, then add the remaining files.` };
  if (mem.level === "critical") return waited < maxWaits ? { action: "wait", reason: "memory", message: "This device is short of memory. Pausing to let it free up." } : { action: "stop", reason: "memory", message: "This device ran short of memory, so the rest was not opened. Add the remaining files in a smaller batch." };
  if (mem.level === "tight" && waited < 1) return { action: "wait", reason: "memory", message: "Memory is getting tight. Pausing briefly." };
  return storage.level === "tight" ? { action: "go", note: storage.message } : { action: "go" };
}

export interface GuardDeps { memory?: () => MemoryReading; storage?: () => Promise<StorageHealth>; sleep?: (ms: number) => Promise<void>; maxWaits?: number; waitMs?: number; onPause?: (message: string) => void }
export type GuardResult = { ok: true; note?: string; waits: number } | { ok: false; reason: "memory" | "storage"; message: string; waits: number };
export type BatchGuard = (nextBytes: number) => Promise<GuardResult>;

/** Builds the check a run calls before each file. It waits (with growing pauses) while memory clears and stops cleanly if it does not. It never throws. */
export function createBatchGuard(d: GuardDeps = {}): BatchGuard {
  const memory = d.memory ?? (() => readMemory()), storage = d.storage ?? (() => refreshStorageHealth());
  const sleep = d.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms))), maxWaits = d.maxWaits ?? 3, waitMs = d.waitMs ?? 250;
  return async (next) => {
    let waited = 0;
    for (;;) {
      let st: StorageHealth;
      try { st = await storage(); } catch { st = assess({}); } // no storage reading is never a reason to stop
      let mem: MemoryHealth;
      try { mem = assessMemory(memory(), next); } catch { mem = { level: "unknown", used: null, limit: null, pct: null }; }
      const v = judge(mem, st, waited, maxWaits);
      if (v.action === "go") return { ok: true, waits: waited, ...(v.note ? { note: v.note } : {}) };
      if (v.action === "stop") return { ok: false, reason: v.reason, message: v.message, waits: waited };
      d.onPause?.(v.message);
      await sleep(waitMs * 2 ** waited);
      waited++;
    }
  };
}
