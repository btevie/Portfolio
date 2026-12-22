/**
 * Keeps the screen on while something the person is watching or pointing at runs (the camera reading a code). The system releases the lock
 * whenever the page is hidden, so it is asked for again when the page comes back. Where the browser has no wake lock this does nothing.
 */
type Sentinel = { release(): Promise<void>; addEventListener?(t: string, cb: () => void): void };
type WakeNav = { wakeLock?: { request(type: "screen"): Promise<Sentinel> } };
type VisDoc = { visibilityState: string; addEventListener(t: "visibilitychange", cb: () => void): void; removeEventListener(t: "visibilitychange", cb: () => void): void };

export function keepAwake(nav: WakeNav | undefined = typeof navigator === "undefined" ? undefined : (navigator as unknown as WakeNav), doc: VisDoc | undefined = typeof document === "undefined" ? undefined : document): () => void {
  if (!nav?.wakeLock || !doc) return () => {};
  let held: Sentinel | null = null, stopped = false;
  const take = async () => { if (stopped || held || doc.visibilityState !== "visible") return; try { const s = await nav.wakeLock!.request("screen"); if (stopped) { void s.release().catch(() => {}); return; } held = s; s.addEventListener?.("release", () => { if (held === s) held = null; }); } catch { /* low power mode or a denied request: the screen may dim, nothing breaks */ } };
  const back = () => { if (doc.visibilityState === "visible") void take(); else held = null; /* the system lets go of it when the page is hidden */ };
  doc.addEventListener("visibilitychange", back);
  void take();
  return () => { stopped = true; doc.removeEventListener("visibilitychange", back); const s = held; held = null; if (s) void s.release().catch(() => {}); };
}
