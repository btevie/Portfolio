import { triggerHaptic } from "@/lib/haptics";

/** Tiny reward moments: a haptic tap on phones and, for big wins, confetti plus a message. */
export type Celebration = { kind: "win" | "clear" | "step" | "catch" | "alert"; message?: string };

export function haptic(ms: number | number[] = 10) {
  if (typeof navigator !== "undefined" && "vibrate" in navigator) {
    try { navigator.vibrate(ms); } catch { /* not supported */ }
  }
}

export function celebrate(c: Celebration) {
  if (typeof window === "undefined") return;
  // A "nothing flagged" result is not a guarantee, so it gets no reward moment. Only real progress does.
  if (c.kind === "clear") return;
  // A catch is a real finding: a crisp double tap. An alert (changed payee, large price rise) is a firm, calm warning, never a cheer.
  triggerHaptic(c.kind === "win" || c.kind === "catch" ? "success" : c.kind === "alert" ? "warning" : "light");
  window.dispatchEvent(new CustomEvent<Celebration>("overbill:celebrate", { detail: c }));
}
