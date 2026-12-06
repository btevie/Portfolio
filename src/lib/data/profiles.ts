/**
 * Isolated sample and stress profiles. The choice and everything changed inside it live in sessionStorage (this tab only),
 * so the person's own saved data is never read into, or written from, a sandbox. Switching reloads the page, which drops
 * every in-memory copy and undo history.
 */
export type ProfileId = "sample" | "stress";
export const PROFILES: { id: ProfileId; label: string; hint: string }[] = [
  { id: "sample", label: "Sample cases", hint: "Several currencies, a part refund and an overdue dispute" },
  { id: "stress", label: "Stress test", hint: "The sample cases plus hundreds of bills" },
];
const CHOICE = "overbill:profile";
export const sandboxKey = (id: ProfileId) => `overbill:sandbox:${id}`;

/** Null means the person's own data. Never a sandbox while the lock is on: unlocking would copy real data into it. */
export function activeProfile(): ProfileId | null {
  try {
    if (typeof window === "undefined" || window.localStorage.getItem("overbill:vault") !== null) return null;
    const v = window.sessionStorage.getItem(CHOICE);
    return v === "sample" || v === "stress" ? v : null;
  } catch { return null; }
}
export const inSandbox = () => activeProfile() !== null;

/** Returns false when the browser would not remember the choice; nothing changes then. Reload after a true result. */
export function chooseProfile(id: ProfileId | null): boolean {
  try {
    if (id === null) window.sessionStorage.removeItem(CHOICE);
    else { if (window.localStorage.getItem("overbill:vault") !== null) return false; window.sessionStorage.setItem(CHOICE, id); }
    return true;
  } catch { return false; }
}
/** Forget the changes made inside one sandbox, so it opens fresh. */
export function resetProfile(id: ProfileId) { try { window.sessionStorage.removeItem(sandboxKey(id)); } catch { /* nothing stored */ } }
