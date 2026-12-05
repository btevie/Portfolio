"use client";
import { useMemo, useSyncExternalStore } from "react";

/** Small display preferences. They live beside the data, not in it: no schema change, and they are never part of a backup. */
function pref(key: string, apply?: (v: string) => void) {
  const listeners = new Set<() => void>();
  let fallback = ""; // used when storage is blocked
  const get = () => { try { return window.localStorage.getItem(key) ?? fallback; } catch { return fallback; } };
  const emit = () => { apply?.(get()); listeners.forEach((l) => l()); };
  const subscribe = (cb: () => void) => {
    listeners.add(cb);
    const other = (e: StorageEvent) => { if (e.key === key) emit(); };
    window.addEventListener("storage", other);
    return () => { listeners.delete(cb); window.removeEventListener("storage", other); };
  };
  const set = (v: string) => { fallback = v; try { if (v) window.localStorage.setItem(key, v); else window.localStorage.removeItem(key); } catch { /* kept in memory */ } emit(); };
  const use = () => useSyncExternalStore(subscribe, get, () => "");
  return { get, set, use };
}

export const DENSITIES = ["compact", "comfortable", "spacious"] as const;
export type Density = (typeof DENSITIES)[number];
const asDensity = (v: string): Density => ((DENSITIES as readonly string[]).includes(v) ? (v as Density) : "comfortable");
const density = pref("overbill:density", (v) => { document.documentElement.dataset.density = asDensity(v); });
export const setDensity = (d: Density) => density.set(d);
export const useDensity = () => asDensity(density.use());

const redact = pref("overbill:redact", (v) => { if (v === "1") document.documentElement.dataset.redact = "1"; else delete document.documentElement.dataset.redact; });
export const setRedact = (on: boolean) => redact.set(on ? "1" : "");
export const useRedact = () => redact.use() === "1";

export interface Ref { type: "vendor" | "invoice"; id: string }
export interface Pins { pinned: Ref[]; recent: Ref[] }
const pins = pref("overbill:pins");
const isRef = (x: unknown): x is Ref => !!x && typeof (x as Ref).id === "string" && ((x as Ref).type === "vendor" || (x as Ref).type === "invoice");
export function parsePins(raw: string): Pins {
  try { const p = JSON.parse(raw) as Partial<Pins>; return { pinned: (p.pinned ?? []).filter(isRef).slice(0, 20), recent: (p.recent ?? []).filter(isRef).slice(0, 8) }; }
  catch { return { pinned: [], recent: [] }; }
}
const same = (a: Ref, b: Ref) => a.type === b.type && a.id === b.id;
export function togglePin(ref: Ref) {
  const p = parsePins(pins.get());
  const has = p.pinned.some((x) => same(x, ref));
  pins.set(JSON.stringify({ ...p, pinned: has ? p.pinned.filter((x) => !same(x, ref)) : [ref, ...p.pinned].slice(0, 20) }));
}
export function addRecent(ref: Ref) {
  const p = parsePins(pins.get());
  if (p.recent[0] && same(p.recent[0], ref)) return;
  pins.set(JSON.stringify({ ...p, recent: [ref, ...p.recent.filter((x) => !same(x, ref))].slice(0, 8) }));
}
export const forgetPins = () => pins.set("");
export function usePins(): Pins { const raw = pins.use(); return useMemo(() => parsePins(raw), [raw]); }
/** Pinned first, then recently opened, without repeats. Records that no longer exist are skipped. */
export function quickRefs(p: Pins, exists: (r: Ref) => boolean, max = 3): (Ref & { pinned: boolean })[] {
  const out: (Ref & { pinned: boolean })[] = [];
  for (const [list, pinned] of [[p.pinned, true], [p.recent, false]] as const)
    for (const r of list) if (out.length < max && exists(r) && !out.some((x) => same(x, r))) out.push({ ...r, pinned });
  return out;
}
