"use client";
import { parseISO } from "../audit/normalize";
import { useSyncExternalStore } from "react";
import { sideStore } from "@/lib/data/side-store";
import { EMPTY_STORE, RAILS, type Mark, type ManualSub, type SubStore, type Cadence, type Rail } from "./engine";

/** Subscription tracking the person sets up (hand-added ones, keep / cancel marks). Kept apart from the bill data, in this browser only. */
const KEY = "overbill:subs:v1";
const CADENCES: Cadence[] = ["weekly", "monthly", "quarterly", "yearly"];
const MARKS: Mark[] = ["keep", "cancel", "cancelled"];
const ISO = /^\d{4}-\d{2}-\d{2}$/;
const listeners = new Set<() => void>();
let cache: SubStore = EMPTY_STORE;
let loaded = false;

function clean(raw: unknown): SubStore {
  const o = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const manual: ManualSub[] = [];
  for (const m of Array.isArray(o.manual) ? o.manual.slice(0, 200) : []) {
    const x = m as Partial<ManualSub>;
    if (typeof x?.id === "string" && typeof x.name === "string" && x.name.trim() && typeof x.amount === "number" && x.amount > 0 && x.amount < 1e7 && typeof x.currency === "string" && /^[A-Za-z]{3}$/.test(x.currency.trim())
      && CADENCES.includes(x.cadence as Cadence) && typeof x.nextDate === "string" && ISO.test(x.nextDate) && parseISO(x.nextDate) !== null)
      manual.push({ id: x.id.slice(0, 40), name: x.name.slice(0, 80), amount: x.amount, currency: x.currency.trim().toUpperCase(), cadence: x.cadence as Cadence, nextDate: x.nextDate,
        ...(typeof x.trialEnds === "string" && ISO.test(x.trialEnds) && parseISO(x.trialEnds) !== null ? { trialEnds: x.trialEnds } : {}), ...(RAILS.includes(x.rail as Rail) ? { rail: x.rail as Rail } : {}), ...(typeof x.noticeDays === "number" && x.noticeDays >= 0 && x.noticeDays <= 365 ? { noticeDays: Math.round(x.noticeDays) } : {}), ...(typeof x.note === "string" ? { note: x.note.slice(0, 200) } : {}), ...(typeof x.cancelUrl === "string" && /^https:\/\//.test(x.cancelUrl) ? { cancelUrl: x.cancelUrl.slice(0, 300) } : {}) });
  }
  const marks: Record<string, Mark> = {};
  if (o.marks && typeof o.marks === "object") for (const [k, v] of Object.entries(o.marks as Record<string, unknown>).slice(0, 500)) if (MARKS.includes(v as Mark)) marks[k.slice(0, 120)] = v as Mark;
  const since: Record<string, string> = {};
  if (o.since && typeof o.since === "object") for (const [k, v] of Object.entries(o.since as Record<string, unknown>).slice(0, 500)) if (typeof v === "string" && ISO.test(v) && parseISO(v) !== null && marks[k] === "cancelled") since[k.slice(0, 120)] = v;
  const notice: Record<string, number> = {};
  if (o.notice && typeof o.notice === "object") for (const [k, v] of Object.entries(o.notice as Record<string, unknown>).slice(0, 500)) if (typeof v === "number" && v >= 0 && v <= 365) notice[k.slice(0, 120)] = Math.round(v);
  const usage: NonNullable<SubStore["usage"]> = {};
  if (o.usage && typeof o.usage === "object") for (const [k, v] of Object.entries(o.usage as Record<string, unknown>).slice(0, 500)) if (v === "daily" || v === "weekly" || v === "monthly" || v === "unused") usage[k.slice(0, 120)] = v;
  return { manual, marks, since, notice, usage };
}

const parse = (json: string | null): SubStore => { try { return clean(JSON.parse(json ?? "null")); } catch { return EMPTY_STORE; } };
const side = sideStore(KEY, (json) => { cache = parse(json); loaded = true; listeners.forEach((l) => l()); });
function load(): SubStore {
  if (!loaded && typeof localStorage !== "undefined") { loaded = true; cache = parse(side.read()); }
  return cache;
}
function save(next: SubStore) {
  cache = next;
  try { side.write(JSON.stringify(next)); } finally { listeners.forEach((l) => l()); } // a refused write raises the save-status banner; the change still shows until reload
}
const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };

export const useSubStore = () => useSyncExternalStore(subscribe, load, () => EMPTY_STORE);
export const subActions = {
  /** Forget every hand-added plan and mark in this browser. */
  reset: () => save(EMPTY_STORE),
  /** Replace the list with one from a workspace file; anything invalid is dropped. */
  replace: (raw: unknown) => save(clean(raw)),
  read: () => load(),
  add: (m: Omit<ManualSub, "id">) => save(clean({ ...load(), manual: [...load().manual, { ...m, id: crypto.randomUUID() }] })),
  remove: (id: string) => save({ ...load(), manual: load().manual.filter((m) => m.id !== id) }),
  mark: (key: string, mark: Mark | null) => {
    const cur = load();
    const { [key]: _o, ...rest } = cur.marks; void _o;
    const { [key]: _s, ...since } = cur.since; void _s;
    const day = new Date(); const iso = `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, "0")}-${String(day.getDate()).padStart(2, "0")}`;
    save({ ...cur, marks: mark ? { ...rest, [key]: mark } : rest, since: mark === "cancelled" ? { ...since, [key]: iso } : since });
  },
  setUsage: (key: string, usage: "daily" | "weekly" | "monthly" | "unused" | null) => { const cur = load(); const { [key]: _u, ...rest } = cur.usage ?? {}; void _u; save({ ...cur, usage: usage ? { ...rest, [key]: usage } : rest }); },
  setNotice: (key: string, days: number) => { const cur = load(); save({ ...cur, notice: { ...cur.notice, [key]: Math.max(0, Math.min(365, Math.round(days))) } }); },
};
