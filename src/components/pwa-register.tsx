"use client";
import { useEffect } from "react";

/** Registers the offline service worker in production builds only. In development it is removed, because it would serve stale pages. */
export function PwaRegister() {
  useEffect(() => {
    if (!("serviceWorker" in navigator)) return;
    if (process.env.NODE_ENV !== "production") {
      // A worker left over from an earlier production run would keep serving old app files here, so remove it and its caches once.
      void (async () => {
        const regs = await navigator.serviceWorker.getRegistrations();
        const keys = typeof caches === "undefined" ? [] : (await caches.keys()).filter((k) => k.startsWith("overbill-"));
        await Promise.all([...regs.map((r) => r.unregister()), ...keys.map((k) => caches.delete(k))]);
        if (regs.length && !sessionStorage.getItem("overbill:sw-cleared")) { sessionStorage.setItem("overbill:sw-cleared", "1"); location.reload(); }
      })();
      return;
    }
    navigator.serviceWorker.register("/sw.js").catch(() => { /* offline support is optional */ });
  }, []);
  return null;
}
