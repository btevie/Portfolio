/**
 * One place that knows when the app was put away and brought back. A phone call, the lock screen, another app, the app switcher and
 * the system killing the page all look the same from here: the page goes hidden, and later comes back or starts cold.
 * Everything that must survive that (saving, long reads, the camera, the clock) hangs off these two events instead of its own listeners.
 */
export type AwayKind = "blip" | "short" | "long" | "stale";
/** A banner or a call that never hid the page (under 5 s), a quick app switch, hours away, days away. */
export const BLIP_MS = 5_000, SHORT_MS = 10 * 60_000, STALE_MS = 24 * 3_600_000;
export const classifyAway = (ms: number): AwayKind => (ms < BLIP_MS ? "blip" : ms < SHORT_MS ? "short" : ms < STALE_MS ? "long" : "stale");

const ACTIVE_KEY = "overbill:last-active";
type Resume = (awayMs: number, cold: boolean) => void;
const hideListeners = new Set<() => void>(), resumeListeners = new Set<Resume>();
let hiddenAt = 0, installed = false;

/** Stored as plain milliseconds. It only tells how long the app was away, so a cold start can be told from a quick return. */
export const stampActive = (now = Date.now()) => { try { window.localStorage.setItem(ACTIVE_KEY, String(now)); } catch { /* storage blocked */ } };
/** How long ago the app was last seen alive, or null the first time. */
export function awaySinceLastActive(now = Date.now()): number | null {
  try { const n = Number(window.localStorage.getItem(ACTIVE_KEY)); return Number.isFinite(n) && n > 0 && n <= now + 60_000 ? Math.max(0, now - n) : null; } catch { return null; }
}

function hide() {
  if (hiddenAt) return;
  hiddenAt = Date.now();
  stampActive(hiddenAt);
  hideListeners.forEach((l) => { try { l(); } catch { /* one listener never stops the others */ } });
}
function show() {
  if (!hiddenAt) return; // already handled by the other event (pageshow and visibilitychange both fire)
  const away = Date.now() - hiddenAt;
  hiddenAt = 0;
  stampActive();
  resumeListeners.forEach((l) => { try { l(away, false); } catch { /* ignore */ } });
}

function install() {
  if (installed || typeof window === "undefined") return;
  installed = true;
  document.addEventListener("visibilitychange", () => (document.visibilityState === "hidden" ? hide() : show()));
  window.addEventListener("pagehide", hide);
  window.addEventListener("pageshow", show);
  window.addEventListener("freeze", hide); // where supported, a frozen page is a hidden page
  window.addEventListener("resume", show);
  // The page is alive and visible: keep the stamp fresh so a crash or a kill is measured from the last moment it was used.
  setInterval(() => { if (!hiddenAt && document.visibilityState === "visible") stampActive(); }, 30_000);
}

export function onHide(cb: () => void): () => void { install(); hideListeners.add(cb); return () => { hideListeners.delete(cb); }; }
/** `cold` is true when the page was started fresh after being away (killed by the system, or closed), false for a normal return. */
export function onResume(cb: Resume): () => void { install(); resumeListeners.add(cb); return () => { resumeListeners.delete(cb); }; }

/** Called once on start. Reports how long the app had been away, so the same recovery runs for a kill as for a return. */
export function coldStart(): number | null {
  install();
  const away = awaySinceLastActive();
  stampActive();
  if (away !== null && away >= BLIP_MS) resumeListeners.forEach((l) => { try { l(away, true); } catch { /* ignore */ } });
  return away;
}

/** Work that must not be cut off by a reload: a file being read, a save in flight. */
let busy = 0;
export function trackWork(): () => void { busy++; let done = false; return () => { if (!done) { done = true; busy = Math.max(0, busy - 1); } }; }
export const workInFlight = () => busy;

/** True when the calendar day differs between two moments, in the person's own time zone. */
export const dayChanged = (from: number, to: number): boolean => { const a = new Date(from), b = new Date(to); return a.getFullYear() !== b.getFullYear() || a.getMonth() !== b.getMonth() || a.getDate() !== b.getDate(); };
