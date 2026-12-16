import { useSyncExternalStore } from "react";

/** Set when the visitor opened the sample set from the landing page, so the landing page can offer "Clear sample data". A fresh browser also starts on sample data, so the data alone cannot tell. Holds no record data. */
const KEY = "overbill:demo-launched";
const EVENT = "overbill:demo-flag";

function read(): boolean { try { return window.localStorage.getItem(KEY) === "1"; } catch { return false; } }
export function setDemoLaunched(on: boolean) {
  try { if (on) window.localStorage.setItem(KEY, "1"); else window.localStorage.removeItem(KEY); } catch { /* storage blocked: the offer just does not show */ }
  window.dispatchEvent(new Event(EVENT));
}
export function useDemoLaunched(): boolean {
  return useSyncExternalStore(
    (cb) => { window.addEventListener(EVENT, cb); window.addEventListener("storage", cb); return () => { window.removeEventListener(EVENT, cb); window.removeEventListener("storage", cb); }; },
    read,
    () => false,
  );
}
