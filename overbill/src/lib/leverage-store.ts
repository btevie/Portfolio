"use client";
import { useMemo } from "react";
import { BUILTIN_CARDS, parseCards, type RateCard } from "@/lib/audit/rateCards";
import { recordMilestone, type Milestone, type TimelineEntry } from "@/lib/audit/evidenceTimeline";
import { parseLog } from "@/lib/tamper-log";
import { leverageStore, rateCardStore, timelineStore } from "@/lib/prefs";

/** Settings for the VAT auditor and the seat hunter. Beside the data in this browser, never sent anywhere. */
export interface LeveragePrefs { buyerCountry?: string; buyerVatId?: string; supplierCountry: Record<string, string>; activeSeats: Record<string, number>; rateOverrides: Record<string, string[]> }
const EMPTY: LeveragePrefs = { supplierCountry: {}, activeSeats: {}, rateOverrides: {} };

export function parseLeverage(raw: string): LeveragePrefs {
  try {
    const x = JSON.parse(raw) as Record<string, unknown>;
    const cc = (v: unknown) => (typeof v === "string" && /^[A-Za-z]{2}$/.test(v) ? v.toUpperCase() : undefined);
    const sc: Record<string, string> = {}, seats: Record<string, number> = {};
    for (const [k, v] of Object.entries((x.supplierCountry ?? {}) as Record<string, unknown>).slice(0, 1000)) { const c = cc(v); if (c) sc[k] = c; }
    for (const [k, v] of Object.entries((x.activeSeats ?? {}) as Record<string, unknown>).slice(0, 1000)) if (Number.isInteger(v) && (v as number) >= 0 && (v as number) <= 100000) seats[k] = v as number;
    const ro: Record<string, string[]> = {};
    for (const [k, v] of Object.entries((x.rateOverrides ?? {}) as Record<string, unknown>).slice(0, 60)) { const c = cc(k); if (c && Array.isArray(v)) { const r = v.filter((n): n is string => typeof n === "string" && /^\d{1,2}(\.\d{1,2})?$/.test(n)).slice(0, 8); if (r.length) ro[c] = r; } }
    return { rateOverrides: ro, buyerCountry: cc(x.buyerCountry), buyerVatId: typeof x.buyerVatId === "string" && x.buyerVatId.length <= 20 ? x.buyerVatId : undefined, supplierCountry: sc, activeSeats: seats };
  } catch { return EMPTY; }
}
export function useLeverage(): [LeveragePrefs, (p: LeveragePrefs) => void] {
  const raw = leverageStore.use();
  const p = useMemo(() => (raw ? parseLeverage(raw) : EMPTY), [raw]);
  return [p, (n) => leverageStore.set(JSON.stringify(n))];
}

export function useRateCards(): { user: RateCard[]; all: RateCard[]; save: (cards: RateCard[]) => void } {
  const raw = rateCardStore.use();
  const user = useMemo(() => (raw ? parseCards(raw).cards : []), [raw]);
  return { user, all: [...user, ...BUILTIN_CARDS], save: (cards) => rateCardStore.set(JSON.stringify(cards)) };
}

const read = (raw: string): TimelineEntry[] => { try { return raw ? parseLog(raw) : []; } catch { return []; } };
export function useTimeline(): TimelineEntry[] {
  const raw = timelineStore.use();
  return useMemo(() => read(raw), [raw]);
}
/** Appends one milestone to the chain on this device. Reads the latest chain first, so two quick records never fork it. */
export async function logMilestone(m: Milestone): Promise<void> {
  const next = await recordMilestone(read(timelineStore.get()), m, new Date().toISOString());
  timelineStore.set(JSON.stringify(next));
}
export const rawTimeline = (): TimelineEntry[] => read(timelineStore.get());

/* ---- The device key and seals --------------------------------------------------------------------------------------- */
import { checkSeal, newSealKey, sealChain, type Seal, type SealResult } from "@/lib/audit/evidenceSeal";
import { sealStore } from "@/lib/prefs";

const DB = "overbill-seal", STORE = "key";
function idb<T>(run: (s: IDBObjectStore) => IDBRequest<T>, mode: IDBTransactionMode): Promise<T> {
  return new Promise((ok, no) => {
    const open = indexedDB.open(DB, 1);
    open.onupgradeneeded = () => open.result.createObjectStore(STORE);
    open.onerror = () => no(open.error);
    open.onsuccess = () => { const r = run(open.result.transaction(STORE, mode).objectStore(STORE)); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); };
  });
}
/** One key per browser profile, kept as a non-extractable CryptoKey in IndexedDB. Clearing site data removes it, and old seals then cannot be re-made (they still verify with the public key they carry). */
async function deviceKey(): Promise<CryptoKeyPair> {
  const have = await idb<CryptoKeyPair | undefined>((s) => s.get("device"), "readonly");
  if (have) return have;
  const k = await newSealKey();
  await idb((s) => s.put(k, "device"), "readwrite");
  return k;
}
export const readSeals = (raw: string): Seal[] => { try { const v = JSON.parse(raw); return Array.isArray(v) ? v.filter((s) => s && typeof s.head === "string" && typeof s.signature === "string" && Number.isInteger(s.length)).slice(-50) : []; } catch { return []; } };
export function useSeals(): Seal[] { const raw = sealStore.use(); return useMemo(() => readSeals(raw), [raw]); }
export async function sealTimeline(): Promise<Seal> {
  const seal = await sealChain(rawTimeline(), await deviceKey(), new Date().toISOString());
  sealStore.set(JSON.stringify([...readSeals(sealStore.get()), seal]));
  return seal;
}
export { checkSeal };
export type { Seal, SealResult };

/* ---- Backups ---------------------------------------------------------------------------------------------------------- */
/** Everything this file keeps beside the main data, so an encrypted backup carries it. */
export const leverageSnapshot = () => ({ timeline: rawTimeline(), rateCards: rateCardStore.get(), settings: leverageStore.get(), seals: readSeals(sealStore.get()) });

/** Erase everything: empties the side stores this file keeps, so a reload finds nothing. */
let eraseGen = 0; // bumped by every erase, so a restore that was already running cannot write its data back afterwards
export function clearLeverage(): void {
  eraseGen++;
  timelineStore.set("[]"); rateCardStore.set("[]"); sealStore.set("[]"); leverageStore.set(JSON.stringify(parseLeverage("")));
}

/** Restores only what checks out: a timeline must verify end to end, cards pass the card check, settings are re-parsed. */
export async function restoreLeverage(v: unknown): Promise<{ timeline: number; cards: number; skipped: string[] }> {
  const out = { timeline: 0, cards: 0, skipped: [] as string[] }, gen = eraseGen;
  const x = (v ?? {}) as Record<string, unknown>;
  if (Array.isArray(x.timeline) && !x.timeline.length) timelineStore.set("[]"); // the backup had none, so none stays
  else if (Array.isArray(x.timeline)) {
    const { verifyEntries } = await import("@/lib/tamper-log");
    const verified = (await verifyEntries(x.timeline)) === -1;
    if (gen !== eraseGen) { out.skipped.push("everything (the data was erased while this was restoring)"); return out; }
    if (verified) { timelineStore.set(JSON.stringify(x.timeline)); out.timeline = x.timeline.length; } else out.skipped.push("evidence timeline (its hashes did not verify)");
  }
  if (typeof x.rateCards === "string" && x.rateCards) { const c = parseCards(x.rateCards); rateCardStore.set(JSON.stringify(c.cards)); out.cards = c.cards.length; }
  if (typeof x.settings === "string" && x.settings) leverageStore.set(JSON.stringify(parseLeverage(x.settings)));
  if (Array.isArray(x.seals)) sealStore.set(JSON.stringify(readSeals(JSON.stringify(x.seals))));
  return out;
}
