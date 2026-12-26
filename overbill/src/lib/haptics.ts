"use client";
import { pref } from "./prefs";

/** Tiered tactile feedback. Zero dependencies: navigator.vibrate where the browser has it (Android), plus an optional soft mechanical tick (Web Audio) for desktop and iOS Safari, which expose no vibration. */
export type HapticTier = "light" | "medium" | "heavy" | "success" | "warning";
export const HAPTIC_TIERS: readonly HapticTier[] = ["light", "medium", "heavy", "success", "warning"];

/** Milliseconds on, off, on, ... Light is a tap, medium a pulse, heavy a decisive thump, success a crisp double, warning a stuttering triple. */
export const HAPTIC_PATTERNS: Record<HapticTier, number | number[]> = {
  light: 8,
  medium: 16,
  heavy: 34,
  success: [12, 45, 22],
  warning: [38, 55, 38, 55, 70],
};

type Tick = { at: number; ms: number; gain: number }; // seconds, milliseconds, 0..1
/** The click that goes with each tier: a 3-5 ms burst, two for success, three for warning. Quiet by design. */
export const TICK_PLAN: Record<HapticTier, Tick[]> = {
  light: [{ at: 0, ms: 3, gain: 0.05 }],
  medium: [{ at: 0, ms: 4, gain: 0.08 }],
  heavy: [{ at: 0, ms: 5, gain: 0.13 }],
  success: [{ at: 0, ms: 3, gain: 0.07 }, { at: 0.07, ms: 4, gain: 0.1 }],
  warning: [{ at: 0, ms: 5, gain: 0.12 }, { at: 0.09, ms: 5, gain: 0.12 }, { at: 0.18, ms: 5, gain: 0.12 }],
};

const tactile = pref("overbill:tactile");
export const setTactile = (on: boolean) => tactile.set(on ? "1" : "");
export const useTactile = () => tactile.use() === "1";

const calmOn = () => typeof document !== "undefined" && document.documentElement.dataset.calm === "1";
const systemReduced = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

let ctx: AudioContext | null = null;
let noise: AudioBuffer | null = null;
function tick(tier: HapticTier) {
  if (tactile.get() !== "1" || systemReduced() || document.hidden || typeof AudioContext === "undefined") return;
  try {
    ctx ??= new AudioContext();
    void ctx.resume();
    noise ??= (() => { const b = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * 0.006), ctx.sampleRate), d = b.getChannelData(0); let x = 12345; for (let i = 0; i < d.length; i++) { x = (x * 1103515245 + 12345) & 0x7fffffff; d[i] = ((x / 0x3fffffff) - 1) * (1 - i / d.length) ** 2; } return b; /* fixed pseudo-noise: a click needs no randomness */ })();
    for (const t of TICK_PLAN[tier]) {
      const s = ctx.createBufferSource(), hp = ctx.createBiquadFilter(), g = ctx.createGain(), at = ctx.currentTime + t.at;
      s.buffer = noise; hp.type = "bandpass"; hp.frequency.value = 2400; hp.Q.value = 0.9;
      g.gain.setValueAtTime(t.gain, at); g.gain.exponentialRampToValueAtTime(0.0001, at + t.ms / 1000);
      s.connect(hp).connect(g).connect(ctx.destination); s.start(at); s.stop(at + t.ms / 1000 + 0.002);
    }
  } catch { /* audio unavailable: stay silent */ }
}

/** Fires the vibration pattern and, if the person turned it on, the tactile click. Does nothing under the Calm setting, on the server, or where vibration is missing. */
export function triggerHaptic(tier: HapticTier): void {
  if (typeof window === "undefined" || calmOn() || systemReduced()) return;
  if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
    try { navigator.vibrate(HAPTIC_PATTERNS[tier]); } catch { /* not supported */ }
  }
  tick(tier);
}

/** Lets markup ask for feedback without code: add data-haptic="medium" to any clickable element. */
export function hapticFromClick(target: EventTarget | null): void {
  const el = typeof Element !== "undefined" && target instanceof Element ? target.closest<HTMLElement>("[data-haptic]") : null;
  if (!el || el.matches(":disabled, [aria-disabled='true']")) return;
  const t = el.dataset.haptic as HapticTier;
  if (HAPTIC_TIERS.includes(t)) triggerHaptic(t);
}
