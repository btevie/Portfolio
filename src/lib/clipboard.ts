/**
 * Copies text that may contain bill details (vendor, amounts, medical notes) and, after `clearAfterMs`, replaces the clipboard
 * with an empty string if this page still has focus (browsers refuse the write otherwise). Best effort: other apps may have read it.
 */
let timer: ReturnType<typeof setTimeout> | null = null;
export const CLIPBOARD_CLEAR_MS = 60_000;

export async function copySensitive(text: string, clearAfterMs = CLIPBOARD_CLEAR_MS): Promise<void> {
  await navigator.clipboard.writeText(text);
  if (timer) clearTimeout(timer);
  if (clearAfterMs > 0) timer = setTimeout(() => { timer = null; void navigator.clipboard.writeText("").catch(() => { /* page not focused: nothing to do */ }); }, clearAfterMs);
}
