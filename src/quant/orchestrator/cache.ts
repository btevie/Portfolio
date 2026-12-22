"use client";
import { isUnlocked, openSide, sealSide, SIDE_PREFIX, subscribeLock, vaultEnabled } from "@/lib/data/vault-session";
import type { QuantAuditResult } from "./types";

/**
 * Finished audits, keyed by (input SHA-256, engine version). A result names vendors and bill lines, so it follows the lock:
 * sealed with the vault key when the lock is on, nothing read or written while locked.
 */
export const CACHE_KEY = "overbill:quant-cache";
export const CACHE_MAX = 24;
const MAX_CHARS = 400_000;

type Entry = [key: string, result: QuantAuditResult];
const memory = new Map<string, QuantAuditResult>();
const locked = () => vaultEnabled() && !isUnlocked();
let loaded: Promise<void> | null = null;
let turn = 0;

export const cacheKey = (hash: string, version: string) => `${hash}:${version}`;

export function forgetQuantMemory() { turn++; memory.clear(); loaded = null; }
if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
  subscribeLock(forgetQuantMemory);
  window.addEventListener("storage", (e) => { if (e.key === null || e.key === CACHE_KEY || e.key === SIDE_PREFIX + CACHE_KEY) forgetQuantMemory(); });
}

async function read(): Promise<string | null> {
  try {
    if (typeof window === "undefined") return null;
    if (!vaultEnabled()) return window.localStorage.getItem(CACHE_KEY);
    window.localStorage.removeItem(CACHE_KEY); // a readable copy from before the lock was turned on: it can be rebuilt
    return isUnlocked() ? await openSide(CACHE_KEY) : null;
  } catch { return null; }
}

function load(version: string): Promise<void> {
  return (loaded ??= (async () => {
    const at = turn, json = await read();
    if (at !== turn || !json) return;
    try {
      // Results from another engine version are dropped here and leave storage with the next write.
      for (const [k, r] of JSON.parse(json) as Entry[]) if (r?.engineVersion === version && k === cacheKey(r.inputHash, version) && Array.isArray(r.items) && !memory.has(k)) memory.set(k, r);
    } catch { /* damaged cache: rebuilt as bills are opened */ }
  })());
}

export async function cached(hash: string, version: string): Promise<QuantAuditResult | null> {
  if (locked()) return null;
  await load(version);
  const k = cacheKey(hash, version), hit = memory.get(k);
  if (!hit) return null;
  memory.delete(k); memory.set(k, hit); // most recently used last
  return hit;
}

export async function keep(result: QuantAuditResult): Promise<void> {
  if (result.items.some((i) => i.status === "error")) return; // a fault may be passing: run it again next time
  const at = turn;
  await load(result.engineVersion);
  if (at !== turn || locked()) return; // locked or erased while waiting: the result is not held on to
  const k = cacheKey(result.inputHash, result.engineVersion);
  memory.delete(k); memory.set(k, result);
  while (memory.size > CACHE_MAX) memory.delete(memory.keys().next().value as string);
  const entries = [...memory];
  let json = JSON.stringify(entries);
  while (json.length > MAX_CHARS && entries.length > 1) { entries.shift(); json = JSON.stringify(entries); }
  if (json.length > MAX_CHARS || typeof window === "undefined") return;
  try {
    if (!vaultEnabled()) window.localStorage.setItem(CACHE_KEY, json);
    else if (isUnlocked()) await sealSide(CACHE_KEY, json);
  } catch { /* no room: the copy in memory still serves this visit */ }
}
