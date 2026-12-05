/** One way to tell the person something happened. The last message is held briefly so a toaster that mounts late still shows it. */
export interface Toast { message: string; tone?: "ok" | "bad"; href?: string; hrefLabel?: string; actionLabel?: string; restore?: () => void }
export const TOAST_EVENT = "overbill:toast";
let pending: { toast: Toast; at: number } | null = null;

export function notify(toast: Toast) {
  if (typeof window === "undefined") return;
  pending = { toast, at: Date.now() };
  window.dispatchEvent(new CustomEvent<Toast>(TOAST_EVENT, { detail: toast }));
}
export const takePending = (): Toast | null => { const p = pending; pending = null; return p && Date.now() - p.at < 3000 ? p.toast : null; };
