"use client";
import { AnimatePresence, motion, useMotionValue, useTransform, animate } from "framer-motion";
import { ArrowRight, Check, Copy, Loader2, X } from "lucide-react";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { buttonClass } from "@/components/ui";
import { IconSwap, SwapText } from "@/components/ui/fx";
import { copySensitive } from "@/lib/clipboard";
import { cn } from "@/lib/cn";
import { triggerHaptic } from "@/lib/haptics";
import { useStill } from "@/lib/use-still";

type Variant = "primary" | "secondary" | "danger";
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Press, it spins while the work runs, then turns into a check (or shakes and says what went wrong).
 * The label is always real text; the state is also announced, so nothing relies on the animation.
 */
export function SpinnerCheckButton({ label, doneLabel = "Done", onAct, variant = "primary", className }: { label: string; doneLabel?: string; onAct: () => Promise<void | { ok: boolean; message?: string }>; variant?: Variant; className?: string }) {
  const [phase, setPhase] = useState<"idle" | "busy" | "ok" | "bad">("idle");
  const [msg, setMsg] = useState("");
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const run = async () => {
    if (phase === "busy") return;
    setPhase("busy"); setMsg("");
    let failed = false;
    try {
      const r = await onAct();
      const ok = !r || r.ok;
      failed = !ok;
      if (!alive.current) return;
      if (ok) triggerHaptic("success"); else triggerHaptic("warning");
      setPhase(ok ? "ok" : "bad"); setMsg(ok ? doneLabel : r && "message" in r && r.message ? r.message : "Didn’t work");
    } catch (e) {
      failed = true;
      if (!alive.current) return;
      triggerHaptic("warning"); setPhase("bad"); setMsg(e instanceof Error && e.message ? e.message : "Didn’t work");
    }
    await wait(failed ? 2600 : 1800);
    if (alive.current) setPhase("idle");
  };
  return (
    <>
      <button type="button" aria-busy={phase === "busy"} aria-disabled={phase === "busy" || undefined} data-detent onClick={() => void run()}
        className={cn(buttonClass(variant, "md"), "min-h-11 gap-2", phase === "bad" && "shake border-bad text-bad", phase === "ok" && "text-ok", className)}>
        <IconSwap k={phase} className="size-4">
          {phase === "busy" ? <Loader2 className="size-4 animate-spin" /> : phase === "ok" ? <Check className="size-4" /> : phase === "bad" ? <X className="size-4" /> : <ArrowRight className="size-4" />}
        </IconSwap>
        <SwapText>{phase === "ok" ? doneLabel : phase === "bad" ? msg : label}</SwapText>
      </button>
      <span role="status" className="sr-only">{phase === "busy" ? "Working" : phase === "ok" ? doneLabel : phase === "bad" ? msg : ""}</span>
    </>
  );
}

/** Hold to fill: a fill climbs while pressed and the action fires when it is full. Releasing early drains it. Keyboard: hold Space or Enter. */
export function HoldButton({ label, holdLabel = "Keep holding", onConfirm, ms = 900, variant = "danger", className }: { label: string; holdLabel?: string; onConfirm: () => void; ms?: number; variant?: Variant; className?: string }) {
  const still = useStill();
  const p = useMotionValue(0);
  const clip = useTransform(p, (v) => `inset(0 ${100 - v * 100}% 0 0)`);
  const [holding, setHolding] = useState(false);
  const ctl = useRef<ReturnType<typeof animate> | null>(null);
  const fired = useRef(false);
  const reset = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { ctl.current?.stop(); if (reset.current) clearTimeout(reset.current); }, []);
  const start = () => {
    if (fired.current) return;
    setHolding(true); triggerHaptic("light");
    ctl.current?.stop();
    ctl.current = animate(p, 1, { duration: ms / 1000, ease: "linear", onComplete: () => { fired.current = true; setHolding(false); triggerHaptic("success"); onConfirm(); reset.current = setTimeout(() => { fired.current = false; p.set(0); }, 600); } });
  };
  const stop = () => { if (fired.current) return; setHolding(false); ctl.current?.stop(); ctl.current = animate(p, 0, { duration: still ? 0 : 0.25 }); };
  return (
    <button type="button" data-detent onPointerDown={(e) => { if (e.button === 0) start(); }} onPointerUp={stop} onPointerLeave={stop} onPointerCancel={stop} onContextMenu={(e) => e.preventDefault()}
      onKeyDown={(e) => { if ((e.key === " " || e.key === "Enter") && !e.repeat) { e.preventDefault(); start(); } }} onKeyUp={(e) => { if (e.key === " " || e.key === "Enter") stop(); }} onBlur={stop}
      className={cn(buttonClass(variant, "md"), "relative min-h-11 overflow-hidden select-none touch-none", className)}>
      <span className="relative z-0">{holding ? holdLabel : label}</span>
      <motion.span aria-hidden style={{ clipPath: clip }} className="absolute inset-0 z-10 grid place-items-center bg-foreground text-background"><span>{holdLabel}</span></motion.span>
      <span className="sr-only"> Press and hold for {(ms / 1000).toFixed(1)} seconds to confirm.</span>
    </button>
  );
}

/** Slide to confirm. Drag the knob to the end; a short drag springs back. Keyboard: focus the knob and press Right Arrow or End. */
export function SlideToConfirm({ label, onConfirm, className }: { label: string; onConfirm: () => void; className?: string }) {
  const track = useRef<HTMLDivElement>(null);
  const x = useMotionValue(0);
  const [max, setMax] = useState(200);
  const [done, setDone] = useState(false);
  const fill = useTransform(x, (v) => v + 28);
  const [pos, setPos] = useState(0);
  useEffect(() => x.on("change", (v) => setPos(v)), [x]);
  useEffect(() => { const m = () => setMax(Math.max(0, (track.current?.clientWidth ?? 240) - 56)); m(); window.addEventListener("resize", m); return () => window.removeEventListener("resize", m); }, []);
  const finish = () => { if (done) return; setDone(true); animate(x, max, { duration: 0.15 }); triggerHaptic("success"); onConfirm(); setTimeout(() => { setDone(false); animate(x, 0, { type: "spring", stiffness: 300, damping: 28 }); }, 1200); };
  return (
    <div ref={track} className={cn("relative h-14 w-full max-w-sm overflow-hidden rounded-full bg-muted select-none", className)}>
      <motion.div aria-hidden style={{ width: fill }} className="absolute inset-y-0 left-0 rounded-full bg-primary/25" />
      <span aria-hidden className="absolute inset-0 grid place-items-center text-sm font-semibold text-muted-foreground">{done ? "Done" : label}</span>
      <motion.button type="button" role="slider" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round((pos / (max || 1)) * 100)} aria-valuetext="Not confirmed. Press Right Arrow to confirm."
        drag="x" dragConstraints={{ left: 0, right: max }} dragElastic={0} dragMomentum={false} style={{ x }} touch-action="pan-y"
        onDragEnd={() => { if (x.get() > max * 0.9) finish(); else animate(x, 0, { type: "spring", stiffness: 420, damping: 30 }); }}
        onKeyDown={(e) => { if (e.key === "ArrowRight" || e.key === "End" || e.key === "Enter") { e.preventDefault(); finish(); } }}
        className="absolute top-1 left-1 grid size-12 cursor-grab touch-pan-y place-items-center rounded-full bg-primary text-primary-foreground shadow outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 active:cursor-grabbing">
        <IconSwap k={done ? "ok" : "go"}>{done ? <Check className="size-5" /> : <ArrowRight className="size-5" />}</IconSwap>
      </motion.button>
    </div>
  );
}

/** Copy button: the label turns into "Copied" with a tick, then back. Uses the app's clipboard helper, which clears sensitive text later. */
export function CopyButton({ text, label = "Copy", variant = "secondary", className }: { text: string; label?: string; variant?: Variant; className?: string }) {
  const [said, setSaid] = useState<"" | "Copied" | "Couldn’t copy">("");
  useEffect(() => { if (!said) return; const t = setTimeout(() => setSaid(""), 1800); return () => clearTimeout(t); }, [said]);
  return (
    <>
      <button type="button" data-detent onClick={() => copySensitive(text).then(() => setSaid("Copied"), () => setSaid("Couldn’t copy"))} className={cn(buttonClass(variant, "md"), "min-h-11 gap-2", said === "Couldn’t copy" && "shake", className)}>
        <IconSwap k={said === "Copied" ? "ok" : "copy"} className="size-4">{said === "Copied" ? <Check className="size-4" /> : <Copy className="size-4" />}</IconSwap>
        <SwapText>{said || label}</SwapText>
      </button>
      <span role="status" className="sr-only">{said}</span>
    </>
  );
}

/**
 * A button that looks gray when it can't be used, but still says why. It stays focusable (aria-disabled) so keyboard and
 * screen-reader users hear the reason too; clicking it does nothing except show the reason.
 */
export function DisabledWhyButton({ reason, blocked, onClick, children, variant = "secondary", className }: { reason: string; blocked: boolean; onClick: () => void; children: ReactNode; variant?: Variant; className?: string }) {
  const id = useId();
  const [nudge, setNudge] = useState(0);
  const [shaking, setShaking] = useState(false);
  return (
    <span className="group/why relative inline-flex">
      <button type="button" aria-disabled={blocked || undefined} aria-describedby={blocked ? id : undefined} data-detent
        onAnimationEnd={() => setShaking(false)}
        onClick={() => { if (blocked) { setNudge((n) => n + 1); setShaking(true); } else onClick(); }}
        className={cn(buttonClass(variant, "md"), "min-h-11", blocked && "cursor-not-allowed opacity-50 grayscale hover:translate-y-0 active:scale-100", blocked && shaking && "shake", className)}>{children}</button>
      {blocked && <span id={id} role="tooltip" className={cn("pointer-events-none absolute right-0 bottom-full z-30 mb-2 w-max max-w-64 rounded-xl bg-foreground px-3 py-2 text-left text-xs font-medium text-background opacity-0 shadow-lg transition-opacity group-focus-within/why:opacity-100 group-hover/why:opacity-100", nudge > 0 && "opacity-100")}>{reason}</span>}
    </span>
  );
}

/** Button that grows into a full-screen panel and shrinks back on close. Escape and the Close button both work. */
export function GrowToScreen({ label, title, children, className }: { label: ReactNode; title: string; children: ReactNode; className?: string }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const still = useStill();
  const back = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const opener = document.activeElement as HTMLElement | null;
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") { setOpen(false); return; }
      if (e.key !== "Tab") return;
      // Keep Tab inside the panel while it is open.
      const f = [...(panel.current?.querySelectorAll<HTMLElement>('a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])') ?? [])];
      if (!f.length) return;
      const first = f[0], last = f[f.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
      else if (!panel.current?.contains(document.activeElement)) { e.preventDefault(); first.focus(); }
    };
    const prev = document.body.style.overflow; document.body.style.overflow = "hidden";
    document.addEventListener("keydown", key);
    return () => { document.removeEventListener("keydown", key); document.body.style.overflow = prev; opener?.focus?.(); };
  }, [open]);
  const spring = still ? { duration: 0 } : { type: "spring" as const, stiffness: 320, damping: 32 };
  return (
    <>
      {!open && <motion.button type="button" layoutId={id} transition={spring} data-detent onClick={() => setOpen(true)} style={{ borderRadius: 9999 }} className={cn(buttonClass("primary", "md"), "min-h-11", className)}>{label}</motion.button>}
      {open && typeof document !== "undefined" && createPortal(
        <div className="fixed inset-0 z-[80]">
          <motion.div ref={panel} layoutId={id} transition={spring} role="dialog" aria-modal="true" aria-label={title} style={{ borderRadius: 0 }} className="absolute inset-0 overflow-y-auto bg-background p-6 sm:p-10">
            <div className="mx-auto max-w-3xl">
              <div className="mb-6 flex items-center justify-between gap-3"><h2 className="text-2xl font-semibold tracking-tight">{title}</h2>
                <button ref={back} type="button" autoFocus onClick={() => setOpen(false)} className={cn(buttonClass("secondary", "md"), "min-h-11")}><X className="size-4" aria-hidden />Close</button></div>
              <AnimatePresence>{children}</AnimatePresence>
            </div>
          </motion.div>
        </div>, document.body)}
    </>
  );
}

/** Liquid-glass button: a frosted, lightly refracting pill with a bright rim. Falls back to a solid pill when blur is unavailable or transparency is reduced. */
export function GlassButton({ children, className, ...p }: React.ComponentProps<"button">) {
  return <button type="button" data-detent {...p} className={cn("liquid-glass inline-flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-full px-5 text-sm font-semibold outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2", className)}>{children}</button>;
}
