"use client";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { motion, useReducedMotion } from "framer-motion";
import { ArrowUp, Check } from "lucide-react";
import { Button } from "@/components/ui";
import { cn } from "@/lib/cn";
import { useCalm } from "@/lib/prefs";
import { triggerHaptic } from "@/lib/haptics";

const HOLD_MS = 2200; // the check, wash and pill all hold this long before the button resets
const EASE = [0.22, 1, 0.36, 1] as const;
const PILL = { type: "spring", stiffness: 420, damping: 17, delay: 0.14 } as const; // overshoots, lands by ~460ms

type Result = { ok: boolean; message: string };
type Wash = { x: number; y: number; r: number; box: { left: number; top: number; width: number; height: number; radius: string } };

/**
 * Action button with a chained confirmation:
 * 1. 0-260ms: the arrow rotates and shrinks away while a check springs in (0.4 > 1.18 > 1) on an emerald badge.
 * 2. 40-420ms: an emerald wash grows from the press point until it covers the whole row or action bar.
 * 3. 140-460ms: a bold status pill slides up and springs in (translateY 8 + scale 0.92 > 0 + 1).
 * Everything holds for 2.2s, then the arrow returns. A failure only shows its message. Plays by default; only reduced motion (system or Calm) shows the end state at once.
 */
export function ConfirmButton({ label, onAct, variant, className }: { label: string; onAct: () => Promise<Result>; variant?: "primary" | "secondary"; className?: string }) {
  const system = useReducedMotion(), calm = useCalm();
  const reduce = !!system || calm;
  const [res, setRes] = useState<Result | null>(null);
  const [wash, setWash] = useState<Wash | null>(null);
  const [n, setN] = useState(0);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const bar = useRef<HTMLSpanElement>(null);
  useEffect(() => () => clearTimeout(timer.current), []);
  const [done, setDone] = useState(false);
  const ok = res?.ok === true;
  return (
    <span ref={bar} className="flex flex-wrap items-center gap-2">
      <Button size="sm" variant={variant} className={cn("relative min-h-11", className)} onClick={async (e) => {
        const b = e.currentTarget.getBoundingClientRect();
        const px = e.clientX ? e.clientX : b.left + b.width / 2, py = e.clientY ? e.clientY : b.top + b.height / 2; // keyboard click: from the centre
        const row = e.currentTarget.closest<HTMLElement>("[data-wash-row], li") ?? bar.current ?? e.currentTarget;
        const rr = row.getBoundingClientRect();
        const x = px - rr.left, y = py - rr.top;
        const r = await onAct();
        if (r.ok) triggerHaptic("success");
        setWash({ x, y, r: Math.hypot(Math.max(x, rr.width - x), Math.max(y, rr.height - y)), box: { left: rr.left, top: rr.top, width: rr.width, height: rr.height, radius: getComputedStyle(row).borderRadius } });
        setRes(r); setDone(r.ok); setN((v) => v + 1);
        clearTimeout(timer.current);
        if (r.ok) timer.current = setTimeout(() => { setDone(false); setWash(null); }, HOLD_MS);
      }}>
        <span aria-hidden className={cn("relative grid size-5 place-items-center rounded-full transition-colors duration-200", done && "bg-ok text-white")}>
          <motion.span className="absolute" initial={false} animate={done ? { rotate: 90, scale: 0, opacity: 0 } : { rotate: 0, scale: 1, opacity: 1 }} transition={reduce ? { duration: 0 } : { duration: 0.26, ease: EASE }}><ArrowUp className="size-4" /></motion.span>
          <motion.span className="absolute" initial={false} animate={done ? { scale: [0.4, 1.18, 1], opacity: 1 } : { scale: 0.4, opacity: 0 }} transition={reduce ? { duration: 0 } : { duration: done ? 0.26 : 0.12, times: done ? [0, 0.6, 1] : undefined, ease: "easeOut" }}><Check className="size-3.5" strokeWidth={3} /></motion.span>
        </span>
        <span className="relative">{label}</span>
      </Button>
      {done && wash && !reduce && typeof document !== "undefined" && createPortal(
        <span key={n} aria-hidden className="pointer-events-none fixed z-30 overflow-hidden" style={{ ...wash.box, borderRadius: wash.box.radius }}>
          <motion.span className="absolute rounded-full bg-ok" style={{ left: wash.x - wash.r, top: wash.y - wash.r, width: wash.r * 2, height: wash.r * 2 }}
            initial={{ scale: 0, opacity: 0.3 }} animate={{ scale: 1, opacity: [0.3, 0.3, 0] }}
            transition={{ scale: { duration: 0.38, delay: 0.04, ease: EASE }, opacity: { duration: HOLD_MS / 1000, times: [0, 0.35, 1], ease: "easeOut" } }} />
        </span>, document.body)}
      <span role="status" className="text-xs">
        {res && <motion.span key={n} className={cn("inline-block rounded-full px-3 py-1 transition-colors duration-300", ok ? (done ? "bg-ok/15 font-semibold text-ok" : "font-medium text-muted-foreground") : "font-medium text-bad")} initial={reduce ? false : { opacity: 0, y: 8, scale: 0.92 }} animate={{ opacity: 1, y: 0, scale: 1 }} transition={reduce ? { duration: 0 } : { ...PILL, delay: ok ? 0.14 : 0 }}>{res.message}</motion.span>}
      </span>
    </span>
  );
}
