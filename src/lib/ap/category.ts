import type { AppState, CodingEntry, Invoice } from "../types";

/** Filter value for "bills with no category yet". Cannot clash with a real category: those are trimmed free text. */
export const UNCODED = "\u0000none";

/** The category/GL bucket the person (or vendor history) put on a bill, or null. */
export const codingOf = (s: Pick<AppState, "ap">, i: Pick<Invoice, "id">): CodingEntry | null => s.ap?.coding?.[i.id] ?? null;

/** Every bucket in use, then the vendor categories, without repeats, for a pick-list. Case-insensitive de-duplication keeps the first spelling. */
export function categoryOptions(s: Pick<AppState, "ap" | "vendors" | "invoices">): string[] {
  const used = new Set(s.invoices.map((i) => i.id));
  const seen = new Map<string, string>();
  const add = (b: string) => { const k = b.toLocaleLowerCase(); if (b && !seen.has(k)) seen.set(k, b); };
  for (const [id, c] of Object.entries(s.ap?.coding ?? {})) if (used.has(id)) add(c.bucket);
  for (const v of s.vendors) add(v.category);
  return [...seen.values()].sort((a, b) => a.localeCompare(b));
}

/** True when `i` matches the category filter: "" = no filter, UNCODED = no bucket, otherwise the bucket name (case-insensitive). */
export function inCategory(s: Pick<AppState, "ap">, i: Invoice, cat: string): boolean {
  if (!cat) return true;
  const c = codingOf(s, i);
  return cat === UNCODED ? c === null : c !== null && c.bucket.toLocaleLowerCase() === cat.toLocaleLowerCase();
}

/** A tag as stored: one line, no control characters, at most 30 characters. */
export const cleanTag = (t: string): string => t.normalize("NFKC").replace(/[\u0000-\u001F\u007F]/g, " ").replace(/\s+/g, " ").trim().slice(0, 30);
export const MAX_TAGS = 8;

export const tagsOf = (s: Pick<AppState, "ap">, i: Pick<Invoice, "id">): string[] => s.ap?.tags?.[i.id] ?? [];

/** Adds and removes tags on one list, ignoring case and blanks, keeping the first spelling, never beyond MAX_TAGS. */
export function withTags(current: string[], add: string[], remove: string[] = []): string[] {
  const drop = new Set(remove.map((t) => cleanTag(t).toLowerCase()));
  const out: string[] = [];
  for (const t of [...current, ...add].map(cleanTag)) if (t && !drop.has(t.toLowerCase()) && !out.some((o) => o.toLowerCase() === t.toLowerCase())) out.push(t);
  return out.slice(0, MAX_TAGS);
}

export function tagOptions(s: Pick<AppState, "ap" | "invoices">): string[] {
  const live = new Set(s.invoices.map((i) => i.id)), seen = new Map<string, string>();
  for (const [id, ts] of Object.entries(s.ap?.tags ?? {})) if (live.has(id)) for (const t of ts) if (!seen.has(t.toLowerCase())) seen.set(t.toLowerCase(), t);
  return [...seen.values()].sort((a, b) => a.localeCompare(b));
}

export const hasTag = (s: Pick<AppState, "ap">, i: Pick<Invoice, "id">, tag: string): boolean => !tag || tagsOf(s, i).some((t) => t.toLowerCase() === tag.toLowerCase());
