/**
 * Copies text that may contain bill details (vendor, amounts, medical notes) and, after `clearAfterMs`, replaces the clipboard
 * with an empty string if this page still has focus (browsers refuse the write otherwise). Best effort: other apps may have read it.
 */
let timer: ReturnType<typeof setTimeout> | null = null;
export const CLIPBOARD_CLEAR_MS = 60_000;
/** Set when the page was put away after the copy. The person may have copied something else meanwhile (a 2FA code from an authenticator, a password), and clearing now would wipe it. */
let leftSinceCopy = false;
if (typeof document !== "undefined") document.addEventListener("visibilitychange", () => { if (document.hidden && timer) leftSinceCopy = true; });

export async function copySensitive(text: string, clearAfterMs = CLIPBOARD_CLEAR_MS): Promise<void> {
  await navigator.clipboard.writeText(text);
  if (timer) clearTimeout(timer);
  leftSinceCopy = false;
  if (clearAfterMs > 0) timer = setTimeout(() => { timer = null; const left = leftSinceCopy; leftSinceCopy = false; if (!left && !document.hidden) void navigator.clipboard.writeText("").catch(() => { /* page not focused: nothing to do */ }); }, clearAfterMs);
}
