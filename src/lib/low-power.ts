/**
 * Low Power Mode (iPhone) and a nearly empty battery cut the screen to about 30 frames a second and slow timers. Nothing here depends on
 * timing for correctness, but decorative motion then stutters and costs battery. When the page can see it is running slow, it asks for the
 * calmer look. A phone that runs smoothly is never touched, and a person's own "Reduce motion" choice is separate and always wins.
 */
import { useSyncExternalStore } from "react";

/** Median gap between frames, in ms, above which the page is running slow. 60 fps is 16.7 ms, 30 fps is 33 ms. */
export const SLOW_FRAME_MS = 26;
export const median = (xs: number[]): number => { if (!xs.length) return 0; const s = [...xs].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
export const isSlow = (gaps: number[], limit = SLOW_FRAME_MS): boolean => gaps.length >= 20 && median(gaps) > limit;

let low = false;
const listeners = new Set<() => void>();
function set(next: boolean) {
  if (next === low) return;
  low = next;
  if (typeof document !== "undefined") { if (next) document.documentElement.dataset.lowpower = "1"; else delete document.documentElement.dataset.lowpower; }
  listeners.forEach((l) => l());
}
export const useLowPower = (): boolean => useSyncExternalStore((l) => { listeners.add(l); return () => { listeners.delete(l); }; }, () => low, () => false);

/** Samples frame gaps for about a second. Resolves with the gaps, or an empty list if the page was hidden (a hidden page draws no frames). */
function sample(frames = 40): Promise<number[]> {
  return new Promise((resolve) => {
    const gaps: number[] = []; let last = 0, n = 0;
    const tick = (t: number) => {
      if (document.hidden) return resolve([]);
      if (last) gaps.push(t - last);
      last = t;
      if (++n > frames) return resolve(gaps);
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
}

type Battery = { level: number; charging: boolean; addEventListener(t: string, cb: () => void): void };
let running = false, lowBattery = false;
/** Looks at the frame rate twice (one slow reading can be the page still starting up) and at the battery where the browser shares it. */
export async function checkLowPower(): Promise<void> {
  if (running || typeof document === "undefined" || document.hidden) return;
  running = true;
  try {
    const a = await sample();
    if (!a.length) return;
    if (!isSlow(a)) return set(lowBattery);
    await new Promise((r) => setTimeout(r, 400));
    const b = await sample();
    if (b.length) set(isSlow(b) || lowBattery);
  } finally { running = false; }
}

/** Chrome on Android and desktop report the battery; Safari does not, which is why the frame rate is the main signal. */
export function watchBattery(): void {
  const get = (navigator as unknown as { getBattery?: () => Promise<Battery> }).getBattery;
  if (!get) return;
  void get.call(navigator).then((b) => {
    const read = () => { lowBattery = !b.charging && b.level <= 0.2; if (lowBattery) set(true); else if (low) void checkLowPower(); };
    read(); b.addEventListener("levelchange", read); b.addEventListener("chargingchange", read);
  }).catch(() => {});
}
