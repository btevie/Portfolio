/** Optional interface sounds, synthesised with Web Audio. Off until the person turns them on; no audio files. */
import { pref } from "./prefs";

const sound = pref("overbill:sound");
export const setSound = (on: boolean) => sound.set(on ? "1" : "");
export const useSound = () => sound.use() === "1";

export type Cue = "tick" | "chime" | "stamp";
type Note = { freq: number; at: number; len: number; gain: number; type: OscillatorType; to?: number };
export const CUES: Record<Cue, Note[]> = {
  tick: [{ freq: 1400, at: 0, len: 0.035, gain: 0.04, type: "triangle" }],
  chime: [{ freq: 523.25, at: 0, len: 0.5, gain: 0.05, type: "sine" }, { freq: 659.25, at: 0.07, len: 0.5, gain: 0.04, type: "sine" }, { freq: 783.99, at: 0.14, len: 0.6, gain: 0.035, type: "sine" }],
  stamp: [{ freq: 140, to: 55, at: 0, len: 0.14, gain: 0.18, type: "sine" }],
};

let ctx: AudioContext | null = null;
export function play(cue: Cue) {
  if (typeof window === "undefined" || sound.get() !== "1" || typeof AudioContext === "undefined") return;
  try {
    ctx ??= new AudioContext();
    void ctx.resume();
    for (const n of CUES[cue]) {
      const t = ctx.currentTime + n.at, o = ctx.createOscillator(), g = ctx.createGain();
      o.type = n.type; o.frequency.setValueAtTime(n.freq, t);
      if (n.to) o.frequency.exponentialRampToValueAtTime(n.to, t + n.len);
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(n.gain, t + 0.008); g.gain.exponentialRampToValueAtTime(0.0001, t + n.len);
      o.connect(g).connect(ctx.destination); o.start(t); o.stop(t + n.len + 0.02);
    }
  } catch { /* audio unavailable: stay silent */ }
}
