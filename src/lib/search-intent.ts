"use client";
import { useSyncExternalStore } from "react";

/**
 * Search text (vendor names, invoice numbers) is kept in memory, never in the address bar: URLs end up in browser history,
 * synced tabs, screenshots and shoulder-surfing. One value per list; it is gone when the page is reloaded or closed.
 */
type Scope = "invoices" | "vendors";
const values: Record<Scope, string> = { invoices: "", vendors: "" };
const listeners = new Set<() => void>();

export const getSearch = (scope: Scope) => values[scope];
export function setSearch(scope: Scope, q: string) {
  const next = q.slice(0, 200);
  if (values[scope] === next) return;
  values[scope] = next;
  listeners.forEach((l) => l());
}
export const useSearch = (scope: Scope): string => useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, () => values[scope], () => "");
