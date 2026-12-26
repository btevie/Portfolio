"use client";
import { useEffect, useRef } from "react";
import { Sparkles } from "lucide-react";
import { useCalm } from "@/lib/prefs";
import { cn } from "@/lib/cn";
import { owlAnimation, useWorkspace } from "@/lib/workspace";

type Mood = "idle" | "scan" | "alert" | "win" | "still";

/**
 * The Overbill owl, transparent sticker cut-out. Moods are only motion on the same artwork: idle and still do not move, scan tilts side to side,
 * alert gives a small wobble, win hops with sparkles. All motion is CSS and stops for reduced motion and Calm (see globals.css).
 */
/** Whole-character lean toward the pointer: at most 4° and 2px, fine pointers only, off for reduced motion and Calm. One shared listener, one frame at a time. */
const leaners = new Set<HTMLElement>();
let frame = 0, last: PointerEvent | null = null;
function onMove(e: PointerEvent) {
  last = e;
  if (frame) return;
  frame = requestAnimationFrame(() => {
    frame = 0;
    if (!last) return;
    for (const el of leaners) {
      const r = el.getBoundingClientRect();
      const dx = Math.max(-1, Math.min(1, (last.clientX - (r.left + r.width / 2)) / 400));
      const dy = Math.max(-1, Math.min(1, (last.clientY - (r.top + r.height / 2)) / 400));
      el.style.setProperty("--lean-r", `${(dx * 4).toFixed(2)}deg`);
      el.style.setProperty("--lean-x", `${(dx * 2).toFixed(2)}px`);
      el.style.setProperty("--lean-y", `${(dy * 1.5).toFixed(2)}px`);
    }
  });
}
function useLean(ref: React.RefObject<HTMLElement | null>, off: boolean) {
  useEffect(() => {
    const el = ref.current;
    if (!el || off || !matchMedia("(pointer: fine) and (hover: hover) and (prefers-reduced-motion: no-preference)").matches) return;
    if (!leaners.size) window.addEventListener("pointermove", onMove, { passive: true });
    leaners.add(el);
    return () => { leaners.delete(el); if (!leaners.size) window.removeEventListener("pointermove", onMove); };
  }, [ref, off]);
}

export function Owl({ size = 48, mood = "idle", className, sparkles = mood === "win" }: { size?: number; mood?: Mood; className?: string; sparkles?: boolean }) {
  // Only the resting owl follows the person's chosen mood; alert and win are signals about their bills and stay as they are.
  const chosen = owlAnimation(useWorkspace().mood);
  const ref = useRef<HTMLSpanElement>(null);
  useLean(ref, useCalm());
  const shown: Mood = mood === "idle" ? chosen : mood;
  return (
    <span ref={ref} aria-hidden className={cn("owl relative inline-block shrink-0 select-none", `owl-${shown}`, className)} style={{ width: size, height: size }}>
      {/* eslint-disable-next-line @next/next/no-img-element -- small local icon */}
      <img src="/owl.png" alt="" width={size} height={size} decoding="async" draggable={false} className="owl-img size-full object-contain" />
      {sparkles && <>
        <Sparkles className="owl-spark owl-spark-a absolute -top-1 -right-1 size-3.5 text-warn" />
        <Sparkles className="owl-spark owl-spark-b absolute top-1/3 -left-2 size-3 text-ok" />
      </>}
    </span>
  );
}
