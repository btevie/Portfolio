"use client";
import { useMemo } from "react";
import { isValidDecimal } from "./audit/money";
import { parseISO } from "./audit/normalize";
import type { ShieldSettings } from "./cash-shield";
import { emptyHygiene, parseHygiene, type HygieneLog } from "./hygiene";
import { pref } from "./prefs";
import type { Currency } from "./types";

const shield = pref("overbill:cash-buffer");
const hygiene = pref("overbill:hygiene");

const all = (raw: string): Record<string, Partial<ShieldSettings>> => { try { const p: unknown = JSON.parse(raw || "{}"); return p && typeof p === "object" ? (p as Record<string, Partial<ShieldSettings>>) : {}; } catch { return {}; } };
export function parseShield(raw: string, currency: Currency): ShieldSettings | null {
  const s = all(raw)[currency];
  if (!s || typeof s.balance !== "string" || typeof s.buffer !== "string" || !isValidDecimal(s.balance) || !isValidDecimal(s.buffer) || typeof s.asOf !== "string" || parseISO(s.asOf) === null) return null;
  return { balance: s.balance, buffer: s.buffer, asOf: s.asOf, clearingDays: [0, 1, 2, 3].includes(s.clearingDays!) ? s.clearingDays! : 1, horizonDays: [14, 30, 60].includes(s.horizonDays!) ? s.horizonDays! : 30, pending: Array.isArray(s.pending) ? s.pending.filter((x) => typeof x === "string") : [], ...(s.paidAt && typeof s.paidAt === "object" ? { paidAt: Object.fromEntries(Object.entries(s.paidAt).filter(([, v]) => typeof v === "string" && isValidDecimal(v))) } : {}), ...(s.due && typeof s.due === "object" ? { due: Object.fromEntries(Object.entries(s.due).filter(([, v]) => typeof v === "string" && isValidDecimal(v))) } : {}) };
}
export const useShieldRaw = () => shield.use();
export const setShield = (currency: Currency, s: ShieldSettings) => shield.set(JSON.stringify({ ...all(shield.get()), [currency]: s }));

export function useHygiene(): HygieneLog { const raw = hygiene.use(); return useMemo(() => parseHygiene(raw), [raw]); }
export const updateHygiene = (fn: (l: HygieneLog) => HygieneLog) => hygiene.set(JSON.stringify(fn(parseHygiene(hygiene.get()))));
export const forgetGuardPrefs = () => { shield.set(""); hygiene.set(""); };
export { emptyHygiene };
