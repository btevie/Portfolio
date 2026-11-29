/**
 * Honeytoken canary. A decoy "admin session token" sits in localStorage under a tempting name. Overbill itself never reads it, so
 * anything that does (a malicious script or extension sweeping storage for secrets) trips the alarm: the vault is locked at once and
 * a security event is raised. `localStorage` is replaced by a proxy that watches reads of that one key, including `getItem`,
 * property access and `Object.entries`. Only READS in this tab count: a `storage` event reports a write (including another tab's re-seed),
 * so listening to it would make open tabs set each other off in a loop.
 */
export const HONEY_KEY = "overbill:admin-session-token";
type StorageLike = { getItem(k: string): string | null; setItem(k: string, v: string): void };
interface Root { localStorage?: StorageLike; addEventListener?: (t: string, f: (e: { key: string | null }) => void) => void; dispatchEvent?: (e: Event) => boolean }

const fakeToken = () => { const b = crypto.getRandomValues(new Uint8Array(24)); return "ey" + Array.from(b, (x) => x.toString(16).padStart(2, "0")).join(""); };

export function seedHoneytoken(storage: StorageLike, force = false): void {
  try { if (force || storage.getItem(HONEY_KEY) === null) storage.setItem(HONEY_KEY, fakeToken()); } catch { /* storage blocked */ }
}

/** Returns true if the watcher was installed. `onTrip` should lock the vault. */
export function installHoneytoken(onTrip: (how: string) => void, root: Root = globalThis as unknown as Root): boolean {
  // React runs effects twice in development (and remounts on hot reload). A second install must not wrap the proxy in another
  // proxy or seed through it: reading the decoy through our own watcher is what used to set the alarm off by itself.
  const marker = Symbol.for("overbill.honeytoken");
  const mark = root as Root & { [k: symbol]: unknown };
  if (mark[marker]) { mark[marker] = onTrip; return true; }
  let real: StorageLike | undefined;
  try { real = root.localStorage; } catch { return false; }
  if (!real) return false;
  const target = real;
  seedHoneytoken(target);
  let lastTrip = 0;
  const trip = (how: string) => {
    if (Date.now() - lastTrip < 5_000) return; // one alarm per burst
    lastTrip = Date.now();
    try { root.dispatchEvent?.(new CustomEvent("overbill:security-event", { detail: { at: Date.now(), kind: "honeytoken", how } })); } catch { /* no DOM */ }
    seedHoneytoken(target, true); // a new decoy, so the alarm can fire again
    (mark[marker] as typeof onTrip)(how);
  };
  mark[marker] = onTrip;
  const proxy = new Proxy(target as object, {
    get(t, prop) {
      if (prop === HONEY_KEY) { trip("property read"); return Reflect.get(t, prop, t); }
      if (prop === "getItem") return (k: string) => { if (String(k) === HONEY_KEY) trip("getItem"); return target.getItem(k); };
      const v = Reflect.get(t, prop, t);
      return typeof v === "function" ? v.bind(t) : v;
    },
  });
  try { Object.defineProperty(root, "localStorage", { get: () => proxy, configurable: true }); } catch { return false; }
  // A "storage" event only reports a write, and our own re-seed in another tab is a write too: reacting to it made open tabs set each other off. Reads are what matter.
  return true;
}
