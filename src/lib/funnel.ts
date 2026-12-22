/**
 * Anonymous funnel step. Sends only the step's name, once per browser tab session, and only when the site's operator has switched it on
 * (NEXT_PUBLIC_OVERBILL_FUNNEL=1). Respects Do Not Track and Global Privacy Control. Nothing about the person or the bill is sent.
 */
export type FunnelStep = "landed" | "dropped" | "saw_findings" | "copied_note";
export function track(step: FunnelStep): void {
  if (process.env.NEXT_PUBLIC_OVERBILL_FUNNEL !== "1" || typeof window === "undefined") return;
  const nav = navigator as Navigator & { globalPrivacyControl?: boolean };
  if (nav.doNotTrack === "1" || nav.globalPrivacyControl) return;
  try {
    const k = `overbill:funnel:${step}`;
    if (window.sessionStorage.getItem(k)) return;
    window.sessionStorage.setItem(k, "1");
  } catch { /* no session storage: send anyway, at most once per call site */ }
  void fetch("/api/funnel", { method: "POST", keepalive: true, credentials: "omit", headers: { "content-type": "application/json", "x-overbill-csrf": "1" }, body: JSON.stringify({ step }) }).catch(() => undefined);
}
