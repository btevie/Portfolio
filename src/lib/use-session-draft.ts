"use client";
import { useCallback, useEffect, useRef } from "react";
import { DRAFT_KEEP_MS, DRAFT_MAX_AGE_MS, DRAFT_PREFIX, clearAllDrafts, clearDraft, loadDraft, saveDraft } from "./session-draft";
import { vaultEnabled } from "./data/vault-session";
import { onHide } from "./app-lifecycle";

/** Durable (localStorage) while the lock is off, so a draft outlives the app being closed in the background; session-only with the lock on. */
const store = (): { s: Storage; maxAge: number } => (vaultEnabled() ? { s: window.sessionStorage, maxAge: DRAFT_MAX_AGE_MS } : { s: window.localStorage, maxAge: DRAFT_KEEP_MS });

/** Restores once on mount and saves (debounced) as the value changes. Also saves at once when the app is put away. Does nothing where storage is unavailable. */
export function useSessionDraft<T>(scope: string, value: T, valid: (x: unknown) => x is T, restore: (v: T) => void, isEmpty: (d: T) => boolean, delayMs = 400) {
  const restored = useRef(false);
  const restoreRef = useRef(restore);
  const latest = useRef({ value, isEmpty });
  useEffect(() => { restoreRef.current = restore; latest.current = { value, isEmpty }; });
  useEffect(() => {
    if (restored.current) return;
    restored.current = true;
    try {
      if (vaultEnabled()) { // a plain copy left from before the lock was turned on must not stay readable
        const keys: string[] = [];
        for (let i = 0; i < window.localStorage.length; i++) { const k = window.localStorage.key(i); if (k?.startsWith(DRAFT_PREFIX)) keys.push(k); }
        if (keys.length) clearAllDrafts(window.localStorage);
      }
      const { s, maxAge } = store();
      const d = loadDraft(s, scope, valid, Date.now(), maxAge);
      if (d !== null) restoreRef.current(d);
    } catch { /* storage blocked */ }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (!restored.current) return;
    const t = setTimeout(() => { try { saveDraft(store().s, scope, value, Date.now(), isEmpty); } catch { /* storage blocked */ } }, delayMs);
    return () => clearTimeout(t);
  }, [scope, value, isEmpty, delayMs]);
  // The debounce can still be waiting when the phone locks or the app is switched away: write what is there now.
  useEffect(() => onHide(() => { if (!restored.current) return; try { saveDraft(store().s, scope, latest.current.value, Date.now(), latest.current.isEmpty); } catch { /* storage blocked */ } }), [scope]);
  return useCallback(() => { try { clearDraft(window.sessionStorage, scope); clearDraft(window.localStorage, scope); } catch { /* storage blocked */ } }, [scope]);
}
