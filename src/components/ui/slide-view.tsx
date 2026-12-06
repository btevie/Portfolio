"use client";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useReducedMotion } from "framer-motion";
import { cn } from "@/lib/cn";
import { useCalm } from "@/lib/prefs";

const MS = 300; // slide-in/out duration in globals.css; the outgoing view unmounts just after

type Out<T> = { value: T; node: ReactNode; dir: "r" | "l"; n: number };

/**
 * Wraps the active view of a tab set. On a change the old view stays mounted and nudges out while the new one slides in from the side its tab sits on, over it like a card deck. Forward = old nudges left, new arrives from the right; backward reverses.
 * Plays by default; only reduced motion (system or Calm) swaps instantly.
 */
export function SlideView<T extends string>({ value, order, className, children }: { value: T; order: readonly T[]; className?: string; children: ReactNode }) {
  const system = useReducedMotion(), calm = useCalm();
  const reduce = !!system || calm;
  const last = useRef<{ value: T; node: ReactNode }>({ value, node: children });
  const [shown, setShown] = useState(value);
  const [out, setOut] = useState<Out<T> | null>(null);
  const [seq, setSeq] = useState(0);
  const [dir, setDir] = useState<"r" | "l" | null>(null);
  if (shown !== value) {
    const d = order.indexOf(value) >= order.indexOf(shown) ? "r" : "l";
    setShown(value); setDir(d); setSeq(seq + 1);
    // eslint-disable-next-line react-hooks/refs -- the last committed children of the old tab, read once at the switch
    setOut(reduce ? null : { value: shown, node: last.current.node, dir: d, n: seq });
  }
  useEffect(() => { last.current = { value, node: children }; });
  useEffect(() => {
    if (!out) return;
    const t = setTimeout(() => setOut(null), MS + 60);
    return () => clearTimeout(t);
  }, [out]);
  const slide = !!out && !reduce;
  return (
    <div className={cn("relative", slide && "slide-stage")}>
      {out && <div key={`out-${out.value}-${out.n}`} aria-hidden inert className={cn("slide-layer pointer-events-none absolute inset-x-0 top-0", out.dir === "r" ? "slide-out-l" : "slide-out-r", className)}>{out.node}</div>}
      <div key={value} className={cn(slide && "slide-layer", slide && dir === "r" && "slide-in-r", slide && dir === "l" && "slide-in-l", className)}>{children}</div>
    </div>
  );
}
