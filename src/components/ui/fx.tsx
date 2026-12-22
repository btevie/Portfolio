"use client";
import Link from "next/link";
import { AnimatePresence, motion } from "framer-motion";
import { ArrowRight, Heart, Star, type LucideIcon } from "lucide-react";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { cn } from "@/lib/cn";
import { triggerHaptic } from "@/lib/haptics";
import { useStill } from "@/lib/use-still";

/*
 * Small motion pieces. Every one is still when the device asks for reduced motion or Settings > Reduce motion is on,
 * and none of them carries meaning by motion alone (state is always in text, aria or an icon too).
 */

/** 3D tilt toward the pointer. Mouse only; touch and keyboard never tilt. Keep it off small body text: a tilted layer is resampled and softens it. */
export function Tilt({ children, className, max = 5 }: { children: ReactNode; className?: string; max?: number }) {
  const still = useStill();
  const ref = useRef<HTMLDivElement>(null);
  const move = (e: React.PointerEvent) => {
    const el = ref.current;
    if (!el || still || e.pointerType !== "mouse") return;
    const r = el.getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width - 0.5, y = (e.clientY - r.top) / r.height - 0.5;
    el.style.setProperty("--ry", `${(x * max * 2).toFixed(2)}deg`);
    el.style.setProperty("--rx", `${(-y * max * 2).toFixed(2)}deg`);
    el.style.setProperty("--gx", `${((x + 0.5) * 100).toFixed(0)}%`);
    el.style.setProperty("--gy", `${((y + 0.5) * 100).toFixed(0)}%`);
  };
  const leave = () => { const el = ref.current; if (el) for (const k of ["--rx", "--ry"]) el.style.removeProperty(k); };
  return <div ref={ref} onPointerMove={move} onPointerLeave={leave} className={cn("tilt", className)}>{children}</div>;
}

/** Text that slides out and the new text slides in (Copy proof → Copied). Screen readers get the new text through the parent's live region. */
export function SwapText({ children, className }: { children: string; className?: string }) {
  const still = useStill();
  if (still) return <span className={className}>{children}</span>;
  return (
    <span className={cn("relative inline-grid overflow-hidden align-bottom", className)}>
      <AnimatePresence mode="popLayout" initial={false}>
        <motion.span key={children} initial={{ y: "70%", opacity: 0, filter: "blur(3px)" }} animate={{ y: 0, opacity: 1, filter: "blur(0px)" }} exit={{ y: "-70%", opacity: 0, filter: "blur(3px)" }} transition={{ duration: 0.2, ease: [0.23, 1, 0.32, 1] }}>{children}</motion.span>
      </AnimatePresence>
    </span>
  );
}

/** Swaps one icon for another with a quick turn and blur. Change `k` when the icon changes. */
export function IconSwap({ k, children, className }: { k: string; children: ReactNode; className?: string }) {
  const still = useStill();
  if (still) return <span aria-hidden className={cn("inline-grid", className)}>{children}</span>;
  return (
    <span aria-hidden className={cn("relative inline-grid", className)}>
      <AnimatePresence mode="popLayout" initial={false}>
        <motion.span key={k} className="inline-grid" initial={{ opacity: 0, scale: 0.4, rotate: -70, filter: "blur(3px)" }} animate={{ opacity: 1, scale: 1, rotate: 0, filter: "blur(0px)" }} exit={{ opacity: 0, scale: 0.4, rotate: 70, filter: "blur(3px)" }} transition={{ type: "spring", stiffness: 520, damping: 28 }}>{children}</motion.span>
      </AnimatePresence>
    </span>
  );
}

/** A ring and a tick that draw themselves. Pair it with words; it never stands alone. */
export function SuccessCheck({ size = 20, className }: { size?: number; className?: string }) {
  return (
    <svg aria-hidden width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" className={cn("success-check", className)}>
      <circle cx="12" cy="12" r="10" pathLength={1} className="success-ring" />
      <path d="M7.5 12.5l3 3 6-6.5" pathLength={1} className="success-tick" />
    </svg>
  );
}

/** Overlapping avatars that spread apart on hover or focus. Pass the avatars as children; label says who they are. */
export function AvatarGroup({ children, label, className }: { children: ReactNode; label: string; className?: string }) {
  return <div role="group" aria-label={label} tabIndex={0} className={cn("avatar-group flex items-center rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring", className)}>{children}</div>;
}

/** Cards piled with a small offset that fan out on hover or focus. The top card is `children[0]`. */
export function CardStack({ children, label, className }: { children: ReactNode[]; label: string; className?: string }) {
  const items = children.slice(0, 4);
  return (
    <div role="group" aria-label={label} tabIndex={0} className={cn("card-stack relative outline-none focus-visible:ring-2 focus-visible:ring-ring", className)} style={{ ["--n" as string]: items.length }}>
      {items.map((c, i) => <div key={i} className="card-stack-item" style={{ ["--i" as string]: i }}>{c}</div>)}
    </div>
  );
}

/** Dissolve-on-clear: call `clear()` instead of emptying the field; render <DissolveGhost> inside the input's relative wrapper. */
export function useDissolveClear(value: string, onClear: () => void) {
  const still = useStill();
  const [ghost, setGhost] = useState("");
  useEffect(() => { if (!ghost) return; const t = setTimeout(() => setGhost(""), 480); return () => clearTimeout(t); }, [ghost]);
  return { ghost, clear: () => { if (!still && value) setGhost(value); onClear(); } };
}
export function DissolveGhost({ text, className }: { text: string; className?: string }) {
  if (!text) return null;
  return <span aria-hidden className={cn("dissolve pointer-events-none absolute inset-y-0 flex items-center overflow-hidden text-sm whitespace-pre", className)}>{text}</span>;
}

/** Heart-style toggle: a pop, a ring of sparks and a rolling count. State is aria-pressed and the filled icon, never colour alone. */
export function LikeButton({ pressed, onPressedChange, label, count, icon: Icon = Heart, className }: { pressed: boolean; onPressedChange: (v: boolean) => void; label: string; count?: number; icon?: LucideIcon; className?: string }) {
  const still = useStill();
  const [burst, setBurst] = useState(0);
  return (
    <button type="button" aria-pressed={pressed} aria-label={count !== undefined ? `${label}, ${count}` : label} data-pressed={pressed || undefined}
      onClick={() => { if (!pressed) { triggerHaptic("light"); setBurst((n) => n + 1); } onPressedChange(!pressed); }}
      className={cn("like-btn relative inline-flex min-h-10 cursor-pointer items-center gap-1.5 rounded-full px-3 text-sm font-medium outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-11", className)}>
      <span className="relative grid size-5 place-items-center">
        <Icon aria-hidden className={cn("like-icon size-[1.125rem] transition-colors", pressed ? "fill-[var(--color-bad)] text-[var(--color-bad)]" : "text-muted-foreground")} key={pressed && !still ? `on${burst}` : "off"} data-on={pressed && !still ? "" : undefined} />
        {!still && burst > 0 && pressed && (
          <span key={burst} aria-hidden className="like-sparks pointer-events-none absolute inset-0">
            {Array.from({ length: 6 }, (_, i) => <i key={i} style={{ ["--a" as string]: `${i * 60}deg` }} />)}
          </span>
        )}
      </span>
      {count !== undefined && <span className="num min-w-3 tabular-nums"><SwapText>{String(count)}</SwapText></span>}
    </button>
  );
}

/** "Learn more" link: the arrow slides in and the underline draws on hover or focus. */
export function LearnMore({ href, children = "Learn more", className }: { href: string; children?: ReactNode; className?: string }) {
  return (
    <Link href={href} className={cn("learn-more group inline-flex min-h-11 items-center gap-1 text-sm font-semibold text-primary outline-none focus-visible:ring-2 focus-visible:ring-ring", className)}>
      <span className="learn-more-text">{children}</span>
      <ArrowRight aria-hidden className="learn-more-arrow size-4" />
    </Link>
  );
}

/** A plus button that turns to an X and pours its actions out with a gooey merge. Escape or an outside tap closes it. */
export function GooeyPlus({ actions, label = "Add", className, direction = "up", step = 64 }: { actions: { href: string; label: string; icon: LucideIcon }[]; label?: string; className?: string; direction?: "up" | "down"; step?: number }) {
  const still = useStill();
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const id = useId().replace(/:/g, "");
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => { if (!root.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") { setOpen(false); toggle.current?.focus(); } };
    document.addEventListener("pointerdown", away); document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("pointerdown", away); document.removeEventListener("keydown", esc); };
  }, [open]);
  return (
    <div ref={root} data-no-print className={cn("relative size-14", open && "z-40", className)}>
      <svg width="0" height="0" aria-hidden className="absolute">
        <defs><filter id={`goo-${id}`}><feGaussianBlur in="SourceGraphic" stdDeviation="7" result="b" /><feColorMatrix in="b" values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 20 -9" /></filter></defs>
      </svg>
      {/* The goo layer is only shapes; real, focusable controls sit above it so the blur never touches text. */}
      <div aria-hidden className="absolute inset-0" style={still ? undefined : { filter: `url(#goo-${id})` }}>
        <span className="absolute inset-0 rounded-full bg-primary" />
        {actions.map((a, i) => (
          <span key={a.href} className="gooey-blob absolute inset-0 rounded-full bg-primary" style={{ transform: open ? `translateY(${(direction === "up" ? -1 : 1) * (i + 1) * step}px)` : "none", transition: still ? "none" : `transform 0.45s cubic-bezier(.34,1.4,.64,1) ${open ? i * 40 : 0}ms` }} />
        ))}
      </div>
      <button ref={toggle} type="button" aria-label={label} aria-expanded={open} onClick={() => setOpen(!open)}
        className="absolute inset-0 z-10 grid cursor-pointer place-items-center rounded-full text-primary-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2">
        <MorphIcon to={open ? "close" : "plus"} className="size-6" />
      </button>
      {actions.map((a, i) => (
        <Link key={a.href} href={a.href} tabIndex={open ? 0 : -1} aria-hidden={!open} onClick={() => setOpen(false)}
          className={cn("absolute inset-0 grid place-items-center rounded-full text-primary-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring", !open && "pointer-events-none opacity-0")}
          style={{ transform: open ? `translateY(${(direction === "up" ? -1 : 1) * (i + 1) * step}px)` : "none", transition: still ? "none" : `transform 0.45s cubic-bezier(.34,1.4,.64,1) ${open ? i * 40 : 0}ms, opacity 0.2s ${open ? 0.15 + i * 0.04 : 0}s` }}>
          <a.icon aria-hidden className="size-5" /><span className="sr-only">{a.label}</span>
          <span aria-hidden className="absolute right-full mr-3 rounded-full bg-foreground px-2.5 py-1 text-xs font-semibold whitespace-nowrap text-background">{a.label}</span>
        </Link>
      ))}
    </div>
  );
}

/** Words that rise in one after another when first shown. Read as one sentence by assistive tech. */
export function TextReveal({ text, className }: { text: string; className?: string }) {
  const still = useStill();
  if (still) return <span className={className}>{text}</span>;
  return (
    <span className={className}>
      <span className="sr-only">{text}</span>
      {text.split(" ").map((w, i) => (
        <span key={i} aria-hidden className="inline-block overflow-hidden align-bottom">
          <motion.span className="inline-block" initial={{ y: "100%", opacity: 0 }} animate={{ y: 0, opacity: 1 }} transition={{ duration: 0.4, delay: i * 0.045, ease: [0.23, 1, 0.32, 1] }}>{w}&nbsp;</motion.span>
        </span>
      ))}
    </span>
  );
}

/** Text with a light sweeping across it: for "working on it" labels. Plain text when motion is off. */
export function ShimmerText({ children, className }: { children: ReactNode; className?: string }) {
  return <span className={cn("shimmer-text", className)}>{children}</span>;
}

/** Shows a skeleton while loading, then fades the real content in over it. Height is held so nothing jumps. */
export function SkeletonReveal({ loading, skeleton, children, className }: { loading: boolean; skeleton: ReactNode; children: ReactNode; className?: string }) {
  const still = useStill();
  return (
    <div className={className} aria-busy={loading}>
      {loading ? skeleton : still ? children : <motion.div initial={{ opacity: 0, y: 6, filter: "blur(4px)" }} animate={{ opacity: 1, y: 0, filter: "blur(0px)" }} transition={{ duration: 0.35, ease: [0.23, 1, 0.32, 1] }}>{children}</motion.div>}
    </div>
  );
}

/** Pin star: same pop and sparks as the like button, in the pin colour, with the ring button the app already uses. */
export function PopStar({ on, className }: { on: boolean; className?: string }) {
  const still = useStill();
  const [n, setN] = useState(0);
  const was = useRef(on);
  useEffect(() => { if (on && !was.current) setN((x) => x + 1); was.current = on; }, [on]);
  return (
    <span className="relative grid place-items-center">
      <Star aria-hidden key={on && !still ? `on${n}` : "off"} data-on={on && !still ? "" : undefined} className={cn("like-icon size-4", on && "fill-[var(--chart-3)] text-[var(--chart-3)]", className)} />
      {!still && n > 0 && on && <span key={n} aria-hidden className="like-sparks pointer-events-none absolute inset-0 [--color-bad:var(--chart-3)]">{Array.from({ length: 6 }, (_, i) => <i key={i} style={{ ["--a" as string]: `${i * 60}deg` }} />)}</span>}
    </span>
  );
}

/** Pulls toward the pointer a little, then springs home. Mouse only; the button itself is unchanged and fully usable without it. */
export function Magnetic({ children, className, strength = 0.18 }: { children: ReactNode; className?: string; strength?: number }) {
  const still = useStill();
  const ref = useRef<HTMLDivElement>(null);
  const move = (e: React.PointerEvent) => {
    const el = ref.current;
    if (!el || still || e.pointerType !== "mouse") return;
    const r = el.getBoundingClientRect();
    const dx = (e.clientX - (r.left + r.width / 2)) * strength, dy = (e.clientY - (r.top + r.height / 2)) * strength;
    el.style.translate = `${Math.max(-10, Math.min(10, dx))}px ${Math.max(-8, Math.min(8, dy))}px`;
  };
  return <div ref={ref} onPointerMove={move} onPointerLeave={() => { if (ref.current) ref.current.style.translate = ""; }} className={cn("magnetic", className)}>{children}</div>;
}

/** Pointer handler for the spotlight glow on cards: sets --mx and --my on the element. Pair with the .spotlight class. */
export function trackSpotlight(e: React.PointerEvent<HTMLElement>) {
  if (e.pointerType !== "mouse") return;
  const el = e.currentTarget, r = el.getBoundingClientRect();
  el.style.setProperty("--mx", `${e.clientX - r.left}px`);
  el.style.setProperty("--my", `${e.clientY - r.top}px`);
}

/** One icon whose bars turn into another: plus, close, menu or check. Stays an svg, so size and colour come from the parent. */
export function MorphIcon({ to, className }: { to: "plus" | "close" | "menu" | "check"; className?: string }) {
  const bars = {
    plus: [{ r: 0, y: 0, x: 0, w: 14 }, { r: 90, y: 0, x: 0, w: 14 }, { r: 0, y: 0, x: 0, w: 0 }],
    close: [{ r: 45, y: 0, x: 0, w: 14 }, { r: -45, y: 0, x: 0, w: 14 }, { r: 0, y: 0, x: 0, w: 0 }],
    menu: [{ r: 0, y: -5, x: 0, w: 14 }, { r: 0, y: 0, x: 0, w: 14 }, { r: 0, y: 5, x: 0, w: 14 }],
    check: [{ r: 45, y: 2, x: 4, w: 14 }, { r: -45, y: 1, x: -3, w: 6 }, { r: 0, y: 0, x: 0, w: 0 }],
  }[to];
  return (
    <svg aria-hidden viewBox="-12 -12 24 24" className={cn("morph-icon", className)}>
      {bars.map((b, i) => <line key={i} x1={-b.w / 2} x2={b.w / 2} y1={0} y2={0} stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" style={{ transform: `translate(${b.x}px, ${b.y}px) rotate(${b.r}deg)`, transition: "transform 0.35s cubic-bezier(.34,1.5,.5,1), opacity 0.2s", opacity: b.w ? 1 : 0, transformOrigin: "center" }} />)}
    </svg>
  );
}
