"use client";
import { useCallback, useEffect, useRef } from "react";
import { clearDraft, loadDraft, saveDraft } from "./session-draft";

/** Restores once on mount and saves (debounced) as the value changes. Does nothing where sessionStorage is unavailable. */
export function useSessionDraft<T>(scope: string, value: T, valid: (x: unknown) => x is T, restore: (v: T) => void, isEmpty: (d: T) => boolean, delayMs = 400) {
  const restored = useRef(false);
  const restoreRef = useRef(restore);
  useEffect(() => { restoreRef.current = restore; });
  useEffect(() => {
    if (restored.current) return;
    restored.current = true;
    try { const d = loadDraft(window.sessionStorage, scope, valid); if (d !== null) restoreRef.current(d); } catch { /* storage blocked */ }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (!restored.current) return;
    const t = setTimeout(() => { try { saveDraft(window.sessionStorage, scope, value, Date.now(), isEmpty); } catch { /* storage blocked */ } }, delayMs);
    return () => clearTimeout(t);
  }, [scope, value, isEmpty, delayMs]);
  return useCallback(() => { try { clearDraft(window.sessionStorage, scope); } catch { /* storage blocked */ } }, [scope]);
}
