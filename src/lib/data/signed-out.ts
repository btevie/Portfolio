/**
 * "Log out" for the browser-only app: a flag that keeps the app pages behind the log-in screen until the person signs in again.
 * It is a gate on the screen, not encryption (the lock does that). Server accounts end their session on the server instead.
 */
const KEY = "overbill:signed-out";
const EVENT = "overbill:signed-out-change";
// Kept in memory too, so a browser that refuses the write still closes the app in this tab.
let unsaved = false;
export const isSignedOut = (): boolean => { if (unsaved) return true; try { return localStorage.getItem(KEY) === "1"; } catch { return false; } };
export function setSignedOut(out: boolean): void {
  try { if (out) localStorage.setItem(KEY, "1"); else localStorage.removeItem(KEY); unsaved = false; } catch { unsaved = out; }
  window.dispatchEvent(new Event(EVENT));
}
/** Also fires for changes made in another tab, so logging out in one logs out all. */
export function subscribeSignedOut(cb: () => void): () => void {
  window.addEventListener(EVENT, cb);
  window.addEventListener("storage", cb);
  return () => { window.removeEventListener(EVENT, cb); window.removeEventListener("storage", cb); };
}
