/** Optional interface sounds, synthesised with Web Audio. Off until the person turns them on; no audio files. */
import { pref } from "./prefs";

const sound = pref("overbill:sound");
export const setSound = (on: boolean) => sound.set(on ? "1" : "");
export const useSound = () => sound.use() === "1";

export type Cue = "tick" | "chime" | "stamp" | "approve" | "dispute" | "snooze" | "undo" | "zero";
type Note = { freq: number; at: number; len: number; gain: number; type: OscillatorType; to?: number };
export const CUES: Record<Cue, Note[]> = {
  tick: [{ freq: 1400, at: 0, len: 0.035, gain: 0.04, type: "triangle" }],
  chime: [{ freq: 523.25, at: 0, len: 0.5, gain: 0.05, type: "sine" }, { freq: 659.25, at: 0.07, len: 0.5, gain: 0.04, type: "sine" }, { freq: 783.99, at: 0.14, len: 0.6, gain: 0.035, type: "sine" }],
  stamp: [{ freq: 140, to: 55, at: 0, len: 0.14, gain: 0.18, type: "sine" }],
  approve: [],
  dispute: [{ freq: 196, at: 0, len: 0.16, gain: 0.05, type: "sine" }, { freq: 392, at: 0, len: 0.12, gain: 0.02, type: "sine" }, { freq: 246.94, at: 0.05, len: 0.2, gain: 0.04, type: "sine" }],
  snooze: [{ freq: 440, to: 330, at: 0, len: 0.12, gain: 0.03, type: "sine" }],
  undo: [{ freq: 600, to: 400, at: 0, len: 0.08, gain: 0.03, type: "triangle" }],
  zero: [261.63, 329.63, 392, 523.25].flatMap((f, i) => [{ freq: f, at: i * 0.07, len: 0.7, gain: 0.04, type: "sine" as const }, { freq: f * 2, at: i * 0.07, len: 0.5, gain: 0.012, type: "sine" as const }]),
};

/** A soft major-pentatonic note per bill cleared in a row, with a quiet octave and fifth above it: the streak is heard as the pitch climbs. */
const PENTATONIC = [0, 2, 4, 7, 9];
export function streakNotes(streak: number): Note[] {
  const n = Math.max(0, streak - 1), semis = PENTATONIC[n % 5] + 12 * Math.min(2, Math.floor(n / 5)), f = 392 * 2 ** (semis / 12);
  return [{ freq: f, at: 0, len: 0.18, gain: 0.05, type: "sine" }, { freq: f * 2, at: 0, len: 0.14, gain: 0.015, type: "sine" }, { freq: f * 3, at: 0, len: 0.1, gain: 0.006, type: "sine" }];
}

/** Sound is quiet when the person asked for calm or the system asks for reduced motion, even if the sound switch is on. */
export const soundAllowed = () => typeof document !== "undefined" && document.documentElement.dataset.calm !== "1" && !(typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches);

let ctx: AudioContext | null = null;
export function play(cue: Cue, streak?: number) {
  if (typeof window === "undefined" || sound.get() !== "1" || !soundAllowed() || typeof AudioContext === "undefined") return;
  try {
    // A call, an alarm, unplugging headphones or the lock screen can leave the context "interrupted" (iOS) or closed. Make a new one when it is closed, and ask the old one to resume.
    if (!ctx || ctx.state === "closed") ctx = new AudioContext();
    if (ctx.state !== "running") void ctx.resume().catch(() => { try { void ctx?.close(); } catch { /* already gone */ } ctx = null; });
    for (const n of cue === "approve" ? streakNotes(streak ?? 1) : CUES[cue]) {
      const t = ctx.currentTime + n.at, o = ctx.createOscillator(), g = ctx.createGain();
      o.type = n.type; o.frequency.setValueAtTime(n.freq, t);
      if (n.to) o.frequency.exponentialRampToValueAtTime(n.to, t + n.len);
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(n.gain, t + 0.008); g.gain.exponentialRampToValueAtTime(0.0001, t + n.len);
      o.connect(g).connect(ctx.destination); o.start(t); o.stop(t + n.len + 0.02);
    }
  } catch { /* audio unavailable: stay silent */ }
}
