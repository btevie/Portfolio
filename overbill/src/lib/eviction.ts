/**
 * An iPhone's Safari clears the storage of a site that has not been opened for a week, unless it was added to the Home Screen. The page is
 * not told. The server-set flag from /api/seen outlives that, so "flag still here, saved data gone" means the browser cleared it.
 */
export const SEEN_COOKIE = "ob_seen";
const DATA_KEYS = ["overbill:v1", "overbill:big", "overbill:vault"];

/** Pure: the flag is there, there is no saved data, and the app was never reset on purpose (a reset leaves its last-seen stamp behind; a clear takes it too). */
export const looksCleared = (flag: boolean, hasData: boolean, hasStamp: boolean): boolean => flag && !hasData && !hasStamp;

export const hasSeenFlag = (): boolean => typeof document !== "undefined" && document.cookie.split("; ").some((c) => c === `${SEEN_COOKIE}=1`);
export function storageLooksCleared(): boolean {
  try {
    const hasData = DATA_KEYS.some((k) => window.localStorage.getItem(k) !== null);
    return looksCleared(hasSeenFlag(), hasData, window.localStorage.getItem("overbill:last-active") !== null);
  } catch { return false; }
}
export function clearSeenFlag(): void { try { document.cookie = `${SEEN_COOKIE}=; Max-Age=0; Path=/`; } catch { /* nothing to clear */ } }
let sent = false;
export function markSeen(): void {
  if (sent || hasSeenFlag()) return;
  sent = true;
  void fetch("/api/seen", { method: "POST", credentials: "same-origin", headers: { "x-overbill-csrf": "1" } }).catch(() => { sent = false; });
}

/** iPhone or iPad, in Safari itself rather than opened from the Home Screen. */
export function isIosBrowserTab(): boolean {
  if (typeof navigator === "undefined") return false;
  const ios = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const standalone = (navigator as unknown as { standalone?: boolean }).standalone === true || (typeof matchMedia === "function" && matchMedia("(display-mode: standalone)").matches);
  return ios && !standalone;
}
