/** Named filter combinations, kept in this browser. Search text is deliberately never saved. */
import { safeJsonParse } from "./safe-json";

export const VIEWS_KEY = "overbill:views";
export const MAX_VIEWS = 12;
export type ViewScope = "invoices" | "disputes";
export interface SavedView { id: string; scope: ViewScope; name: string; filters: Record<string, string> }

const isText = (x: unknown, max: number): x is string => typeof x === "string" && x.length > 0 && x.length <= max;

/** Stored text is untrusted: bad entries are dropped. */
export function parseViews(raw: string | null): SavedView[] {
  if (!raw) return [];
  try {
    const data: unknown = safeJsonParse(raw);
    if (!Array.isArray(data)) return [];
    return data.filter((v): v is SavedView => !!v && typeof v === "object" && isText(v.id, 64) && isText(v.name, 40) && (v.scope === "invoices" || v.scope === "disputes")
      && !!v.filters && typeof v.filters === "object" && !Array.isArray(v.filters) && Object.values(v.filters).every((f) => typeof f === "string" && f.length <= 160)).slice(0, MAX_VIEWS * 2);
  } catch { return []; }
}

/** Saving under an existing name replaces it. Returns an error message instead of exceeding the limit. */
export function addView(all: SavedView[], view: SavedView): SavedView[] | string {
  const name = view.name.trim().slice(0, 40);
  if (!name) return "Give the view a name.";
  const rest = all.filter((v) => !(v.scope === view.scope && v.name.toLowerCase() === name.toLowerCase()));
  if (rest.filter((v) => v.scope === view.scope).length >= MAX_VIEWS) return `You can keep ${MAX_VIEWS} views here. Remove one first.`;
  return [...rest, { ...view, name }];
}

/** True when the screen is showing exactly this view. Empty values count as absent. */
export function sameFilters(a: Record<string, string>, b: Record<string, string>): boolean {
  return [...new Set([...Object.keys(a), ...Object.keys(b)])].every((k) => (a[k] ?? "") === (b[k] ?? ""));
}

let cache: { raw: string | null; views: SavedView[] } = { raw: null, views: [] };
const listeners = new Set<() => void>();
export const NO_VIEWS: SavedView[] = [];
export function readViews(): SavedView[] {
  let raw: string | null = null;
  try { raw = window.localStorage.getItem(VIEWS_KEY); } catch { return NO_VIEWS; }
  if (raw !== cache.raw) cache = { raw, views: parseViews(raw) };
  return cache.views;
}
/** False when the browser refused to store it. */
export function writeViews(views: SavedView[]): boolean {
  try { if (views.length) window.localStorage.setItem(VIEWS_KEY, JSON.stringify(views)); else window.localStorage.removeItem(VIEWS_KEY); }
  catch { return false; }
  listeners.forEach((l) => l());
  return true;
}
export function subscribeViews(l: () => void) {
  listeners.add(l);
  window.addEventListener("storage", l);
  return () => { listeners.delete(l); window.removeEventListener("storage", l); };
}
