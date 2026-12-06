/** Which invoice lines the person is looking at, so the document views can outline them. Hover is temporary; a selection stays. */
export interface Focus { invoiceId: string; lineIds: string[]; pinned: boolean }
const EVENT = "overbill:evidence";
let pinned: Focus | null = null;
export function focusEvidence(invoiceId: string, lineIds: string[], how: "hover" | "select" | "leave") {
  if (typeof window === "undefined") return;
  if (how === "select") pinned = lineIds.length ? { invoiceId, lineIds, pinned: true } : null;
  const next = how === "hover" && lineIds.length ? { invoiceId, lineIds, pinned: false } : pinned?.invoiceId === invoiceId ? pinned : null;
  window.dispatchEvent(new CustomEvent<Focus | null>(EVENT, { detail: next }));
}
export function onEvidenceFocus(fn: (f: Focus | null) => void) {
  const h = (e: Event) => fn((e as CustomEvent<Focus | null>).detail);
  window.addEventListener(EVENT, h);
  return () => window.removeEventListener(EVENT, h);
}
