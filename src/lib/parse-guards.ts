/** Guards for what people type or paste. Pure; anything unclear returns null so the form can ask again. */
import { isCurrency } from "./currencies";
import { parseLocaleAmount } from "./extraction/locale";
import { parseISO } from "./audit/normalize";
import type { ISODate } from "./types";

const INVISIBLE = /[​-‏‪-‮⁠⁦-⁩﻿]/g;
const clean = (raw: string) => raw.normalize("NFKC").replace(INVISIBLE, "").replace(/\s+/g, " ").trim();

/**
 * "€ 1.234,50", "1,234.50 EUR", " 12,5 " -> "1234.50" / "12.5". A plain dot decimal is returned unchanged.
 * Null for negatives, words, and "1,250" (which could be 1250 or 1.25).
 */
export function normalizeAmountInput(raw: string): string | null {
  let s = clean(raw);
  const code = /^([A-Za-z]{3}) ?(?=\d)|(?<=\d) ?([A-Za-z]{3})$/.exec(s);
  if (code) {
    if (!isCurrency((code[1] ?? code[2]).toUpperCase())) return null;
    s = s.replace(code[0], "");
  }
  s = s.replace(/^[€$£¥] ?|(?<=\d) ?[€$£¥]$/, "").trim();
  if (s.includes(" ") && !/^\d{1,3}( \d{3})+([.,]\d+)?$/.test(s)) return null; // "12 50" is not 1250
  s = s.replace(/ /g, "");
  const out = /^\d+(\.\d+)?$/.test(s) ? s : /^[1-9]\d{0,2},\d{3}$/.test(s) ? null : parseLocaleAmount(s, "eu");
  return out !== null && /^\d{1,12}(\.\d{1,6})?$/.test(out) ? out : null;
}

/** The normalised amount, or the trimmed original so the existing validator rejects it with its own message. */
export const amountOrRaw = (raw: string): string => normalizeAmountInput(raw) ?? raw.trim();

/** A real calendar date between 1900 and 2200. A timestamp keeps its written day: no timezone shift. */
export function normalizeDateInput(raw: string): ISODate | null {
  const m = /^(\d{4}-\d{2}-\d{2})(?:[T ]\d{2}:\d{2}.*)?$/.exec(clean(raw));
  if (!m || parseISO(m[1]) === null) return null;
  const year = Number(m[1].slice(0, 4));
  return year >= 1900 && year <= 2200 ? m[1] : null;
}

/** Today on the person's own calendar. `toISOString()` gives the UTC day, which is yesterday or tomorrow near midnight. */
export function localISODate(now: Date = new Date()): ISODate {
  const d = Number.isNaN(now.getTime()) ? new Date() : now;
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** A number a chart can draw. */
export const finite = (n: unknown, fallback = 0): number => (typeof n === "number" && Number.isFinite(n) ? n : fallback);
