"use client";
import { usePathname, useSearchParams } from "next/navigation";

/**
 * One piece of UI state kept in the address bar (?tab=privacy), so a refresh keeps it, a link can share it, and Back leaves the
 * page instead of undoing a tab click. Values outside `allowed` fall back to `def`, and the default is never written (no `?tab=account` clutter).
 * `replaceState` is used on purpose: switching tabs is not a navigation, so it must not add history entries.
 */
export function useUrlParam<T extends string>(key: string, allowed: readonly T[], def: T): [T, (v: T) => void] {
  const sp = useSearchParams();
  const pathname = usePathname();
  const raw = sp.get(key);
  const value = (allowed as readonly string[]).includes(raw ?? "") ? (raw as T) : def;
  const set = (v: T) => {
    const next = new URLSearchParams(window.location.search);
    if (v === def) next.delete(key); else next.set(key, v);
    const qs = next.toString();
    window.history.replaceState(window.history.state, "", `${pathname}${qs ? `?${qs}` : ""}${window.location.hash}`);
  };
  return [value, set];
}
