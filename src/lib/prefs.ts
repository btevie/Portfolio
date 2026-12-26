"use client";
import { useMemo, useSyncExternalStore } from "react";

/** Small display preferences. They live beside the data, not in it: no schema change, and they are never part of a backup. */
export function pref(key: string, apply?: (v: string) => void) {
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
  const set = (v: string) => { fallback = v; try { if (v) window.localStorage.setItem(key, v); else window.localStorage.removeItem(key); } catch { /* kept in memory */ } emit();
    if (["overbill:evidence-timeline", "overbill:rate-cards", "overbill:leverage", "overbill:evidence-seals"].includes(key)) {
      void Promise.all([import("./file-backup"), import("./data/store")]).then(([backup, store]) => backup.writeBackupFile(JSON.stringify(store.getSnapshotState()))).catch(() => { /* file backups are optional */ });
    }
  };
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

const calm = pref("overbill:calm", (v) => { if (v === "1") document.documentElement.dataset.calm = "1"; else delete document.documentElement.dataset.calm; });
export const setCalm = (on: boolean) => calm.set(on ? "1" : "");
export const useCalm = () => calm.use() === "1";

/** Accounting and analysis tools, hidden from menus and bill pages until switched on. Their addresses still work. */
const business = pref("overbill:business-tools");
export const setBusinessTools = (on: boolean) => business.set(on ? "1" : "");
export const useBusinessTools = () => business.use() === "1";

/** Forensic analysis on each bill. Until someone touches the switch it follows Business tools. */
const forensic = pref("overbill:forensic");
export const setForensic = (on: boolean) => forensic.set(on ? "1" : "0");
export function useForensic(): boolean {
  const own = forensic.use(), tools = useBusinessTools();
  return own ? own === "1" : tools;
}

const equiv = pref("overbill:equivalents");
export const setEquivalents = (on: boolean) => equiv.set(on ? "1" : "");
export const useEquivalents = () => equiv.use() === "1";

const snooze = pref("overbill:snooze");
export function parseSnoozed(raw: string): Record<string, string> {
  try { const p: unknown = JSON.parse(raw || "{}"); return p && typeof p === "object" ? (p as Record<string, string>) : {}; } catch { return {}; }
}
export function useSnoozed() { const raw = snooze.use(); return useMemo(() => parseSnoozed(raw), [raw]); }

/** Pay runs cleared with "Mark all paid" (only clean bills are in that list). Counted once per day. */
const runs = pref("overbill:clean-runs");
export const parseRuns = (raw: string): string[] => raw.split(",").filter(Boolean);
export const addCleanRun = (day: string) => { const list = parseRuns(runs.get()); if (!list.includes(day)) runs.set([...list, day].slice(-100).join(",")); };
export const useCleanRuns = () => parseRuns(runs.use()).length;
export const forgetEngagement = () => { snooze.set(""); runs.set(""); };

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
/** Saves a new order for the pins shown; pins not in `order` keep their place after them. */
export function reorderPins(order: Ref[]) {
  const p = parsePins(pins.get());
  pins.set(JSON.stringify({ ...p, pinned: [...order, ...p.pinned.filter((x) => !order.some((o) => same(o, x)))].slice(0, 20) }));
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

const statistics = pref("overbill:statistics");
export const setStatistics = (on: boolean) => statistics.set(on ? "1" : "");
export const useStatistics = () => statistics.use() === "1";

const domainForensics = pref("overbill:domain-forensics");
export const setDomainForensics = (json: string) => domainForensics.set(json);
export const useDomainForensicsRaw = () => domainForensics.use();

const timeline = pref("overbill:evidence-timeline");
export const timelineStore = { get: timeline.get, set: timeline.set, use: timeline.use };
const rateCards = pref("overbill:rate-cards");
export const rateCardStore = { get: rateCards.get, set: rateCards.set, use: rateCards.use };
const leverage = pref("overbill:leverage");
export const leverageStore = { get: leverage.get, set: leverage.set, use: leverage.use };

const seals = pref("overbill:evidence-seals");
export const sealStore = { get: seals.get, set: seals.set, use: seals.use };
