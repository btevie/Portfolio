"use client";
/**
 * Overbill UI kit: thin, task-shaped wrappers over the shadcn/ui primitives in this folder.
 * Every screen imports from here so buttons, surfaces, status labels, forms and dialogs stay consistent.
 */
import { Owl } from "@/components/ui/owl";
import { InfoTip } from "@/components/ui/info-tip";
import Link from "next/link";
import { useId, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, CheckCircle2, ChevronDown, type LucideIcon } from "lucide-react";
import { OverchargeFlag as ShieldAlert } from "@/components/ui/domain-icons";
import { AnimatePresence, motion, useMotionValueEvent, useSpring } from "framer-motion";
import { useEffect, useRef } from "react";
import { cn } from "@/lib/cn";
import type { Classification, Confidence, Severity } from "@/lib/types";
import { Button as ShButton, buttonVariants } from "@/components/ui/button";
import { Card as ShCard } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { useStill } from "@/lib/use-still";
import { trackSpotlight } from "@/components/ui/fx";
import { Spinner } from "@/components/ui/spinner";

/* ---------- Buttons ---------- */
type Variant = "primary" | "secondary" | "ghost" | "danger";
/** sm = h-9 compact, md = h-10 default, lg = h-11 primary CTA. A primary button with no size is a CTA (h-11). */
type Size = "sm" | "md" | "lg";

const VARIANT = { primary: "default", secondary: "outline", ghost: "ghost", danger: "destructive" } as const;

const SIZE = { sm: "sm", md: "default", lg: "lg" } as const;
const sizeFor = (variant: Variant, size?: Size) => SIZE[size ?? (variant === "primary" ? "lg" : "md")];

export function buttonClass(variant: Variant = "secondary", size?: Size, extra?: string) {
  return cn(buttonVariants({ variant: VARIANT[variant], size: sizeFor(variant, size) }), extra);
}

/** `loading` shows a spinner, blocks repeat presses and says "busy" to assistive tech. `pulse` adds a soft attention ring for the one next step on a screen; use it once per screen. */
export function Button({ variant = "secondary", size, className, loading, pulse, children, onClick, ...p }: Omit<React.ComponentProps<typeof ShButton>, "variant" | "size"> & { variant?: Variant; size?: Size; loading?: boolean; pulse?: boolean }) {
  // A banner or the Control Centre can swallow the first tap, so people tap again. While an async action is still running, the second tap does nothing.
  const running = useRef(false);
  const guarded: typeof onClick = onClick && ((e) => {
    if (running.current) { e.preventDefault(); return; }
    const out = (onClick as (ev: typeof e) => unknown)(e);
    if (out && typeof (out as PromiseLike<unknown>).then === "function") { running.current = true; const done = () => { running.current = false; }; (out as PromiseLike<unknown>).then(done, done); }
  });
  return (
    <ShButton variant={VARIANT[variant]} size={sizeFor(variant, size)} className={cn("relative", pulse && !loading && !p.disabled && "btn-pulse", className)} aria-busy={loading || undefined} onClick={loading ? (e) => e.preventDefault() : guarded} {...p}>
      {/* The label keeps its space while the spinner sits on top, so the button never changes size. */}
      <span className={cn("inline-flex items-center gap-[inherit]", loading && "invisible")}>{children}</span>
      {loading && <span className="absolute inset-0 grid place-items-center"><Spinner label="Working" /></span>}
    </ShButton>
  );
}

export function LinkButton({ href, variant, size, className, children, onClick }: { href: string; variant?: Variant; size?: Size; className?: string; children: ReactNode; onClick?: () => void }) {
  return <Link href={href} onClick={onClick} data-detent className={cn("pointer-coarse:min-h-11", buttonClass(variant, size, className))}>{children}</Link>;
}

/* ---------- Layout ---------- */
const EASE = [0.23, 1, 0.32, 1] as const;
/** House spring: snappy, settles well under 220ms. */
export const SPRING = { type: "spring", stiffness: 380, damping: 30 } as const;
/** shadcn Card. It does not animate in: content should be there the moment the screen is. */
export function Card({ className, children, interactive, onPointerMove, ...p }: React.HTMLAttributes<HTMLDivElement> & { /** Use on cards that are clickable. */ interactive?: boolean }) {
  return <ShCard className={cn("gap-0 py-0", interactive && "squish spotlight cursor-pointer", className)} onPointerMove={interactive ? (e) => { trackSpotlight(e); onPointerMove?.(e); } : onPointerMove} {...p}>{children}</ShCard>;
}

/** Number that rolls to its value with a spring (useSpring) on mount and on every change. Tabular digits keep it from jittering; reduced motion jumps straight to the value. */
export function CountUp({ value, format = (n) => String(Math.round(n)), className }: { value: number; format?: (n: number) => string; className?: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const reduce = useStill();
  const spring = useSpring(value * 0.7, { stiffness: 140, damping: 24, restDelta: 0.001 }); // starts near the real value so a slow load never flashes a misleading 0
  useMotionValueEvent(spring, "change", (v) => { if (ref.current) ref.current.textContent = format(v); });
  useEffect(() => {
    if (reduce) { spring.jump(value); if (ref.current) ref.current.textContent = format(value); } else spring.set(value);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value, reduce]);
  return <span ref={ref} className={cn("inline-block tabular-nums", !reduce && "num-pop", className)}>{format(value)}</span>;
}

/** Dashboard-style KPI cell: eyebrow, count-up value, optional hint. */
export function Stat({ label, value, format, tone, hint, className, aside, compact }: { label: string; value: number; format?: (n: number) => string; tone?: "ok" | "warn" | "bad"; hint?: ReactNode; className?: string; aside?: ReactNode; compact?: boolean }) {
  return (
    <div className={cn(compact ? "px-3 py-2.5 sm:px-4" : "p-4 sm:p-6", className)}>
      <p className="eyebrow !text-xs">{label}</p>
      <div className={cn("flex items-center justify-between gap-3", compact ? "mt-0.5" : "mt-1.5")}>
        <p className={cn("num font-heading font-semibold tracking-tight", compact ? "text-lg" : "text-2xl sm:text-3xl", tone === "ok" && "text-ok", tone === "warn" && "text-warn", tone === "bad" && "text-bad")}><CountUp value={value} format={format} /></p>
        {aside}
      </div>
      {hint && <p className={cn("hidden text-xs text-muted-foreground sm:block", compact ? "mt-0.5 truncate" : "mt-1")} title={typeof hint === "string" ? hint : undefined}>{hint}</p>}
    </div>
  );
}

/** Small +/- change pill: direction + colour + sign, never colour alone. */
export function Delta({ pct, limit = 5 }: { pct: number | null; limit?: number }) {
  if (pct === null) return <span className="text-xs text-muted-foreground">—</span>;
  if (pct === 0) return <span className="text-xs text-muted-foreground">No change</span>;
  const up = pct >= limit, down = pct < 0;
  return <Pill tone={up ? "warn" : down ? "ok" : "neutral"} className="num px-1.5 text-xs">{up ? "▲" : down ? "▼" : "•"} {pct > 0 ? "+" : ""}{pct}%</Pill>;
}

/** Table row / list item that staggers in. `i` is the row index (capped so long lists don't lag). */
export function MotionRow({ className, children, onClick, href }: { i?: number; className?: string; children: ReactNode; onClick?: () => void; href?: string }) {
  const router = useRouter();
  const still = useStill();
  // A whole row is clickable, but it behaves like a link: Cmd/Ctrl/Shift-click and middle-click open a new tab, and clicks on the real
  // links and buttons inside the row are left to them. (The row's own <a> keeps keyboard, right-click "copy link" and hover previews working.)
  const open = (e: React.MouseEvent) => {
    if (!href || (e.target as HTMLElement).closest("a,button,input,select,textarea,label")) return;
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.button === 1) { window.open(href, "_blank", "noopener,noreferrer"); return; }
    router.push(href);
  };
  return (
    <motion.tr layout={still ? false : "position"} transition={SPRING} data-nav-row tabIndex={-1} onClick={href ? open : onClick} onAuxClick={href ? (e) => { if (e.button === 1) open(e); } : undefined} className={className}>{children}</motion.tr>
  );
}
export function MotionBlock({ className, children }: { i?: number; className?: string; children: ReactNode }) {
  return <div className={className}>{children}</div>;
}
export function MotionItem({ className, children }: { i?: number; className?: string; children: ReactNode }) {
  const still = useStill();
  return <motion.li layout={still ? false : "position"} transition={SPRING} data-nav-row tabIndex={-1} className={className}>{children}</motion.li>;
}

/** Filter tabs with a sliding active pill (shared layout animation). */
export function PillTabs<T extends string>({ value, onChange, items, label, id }: { value: T; onChange: (v: T) => void; items: { value: T; label: string; count?: number; icon?: LucideIcon }[]; label: string; id: string }) {
  const mobileTabsRef = useRef<HTMLDivElement>(null);
  const activeMobileTabRef = useRef<HTMLButtonElement>(null);
  const [mobileEdges, setMobileEdges] = useState({ left: false, right: false });
  useEffect(() => {
    const node = mobileTabsRef.current;
    if (!node) return;
    const updateEdges = () => setMobileEdges({ left: node.scrollLeft > 1, right: node.scrollLeft + node.clientWidth < node.scrollWidth - 1 });
    node.addEventListener("scroll", updateEdges, { passive: true });
    const resize = new ResizeObserver(updateEdges);
    resize.observe(node);
    updateEdges();
    return () => { node.removeEventListener("scroll", updateEdges); resize.disconnect(); };
  }, [items.length]);
  useEffect(() => {
    // Move the strip only, never the page: scrollIntoView also scrolled the whole screen down to the tabs on load.
    const strip = mobileTabsRef.current, tab = activeMobileTabRef.current;
    if (!strip || !tab) return;
    const s = strip.getBoundingClientRect(), t = tab.getBoundingClientRect();
    const by = t.left < s.left ? t.left - s.left - 4 : t.right > s.right ? t.right - s.right + 4 : 0;
    if (by) strip.scrollBy({ left: by, behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  }, [value]);
  return (
    <>
    <div className="relative mb-4 sm:hidden">
    <div ref={mobileTabsRef} role="group" aria-label={label} className="-m-1 flex gap-2 overflow-x-auto p-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
      {items.map((it) => {
        const active = it.value === value;
        return (
          <button key={it.value} ref={active ? activeMobileTabRef : undefined} type="button" data-haptic="medium" aria-pressed={active} onClick={() => onChange(it.value)}
            className={cn("inline-flex min-h-11 shrink-0 cursor-pointer items-center gap-1.5 rounded-full px-4 text-sm font-semibold outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring", active ? "bg-selected text-background" : "bg-card text-muted-foreground ring-1 ring-border")}>
            {it.icon && <it.icon className="size-4" aria-hidden />}{it.label}{it.count !== undefined && <span className="num text-xs opacity-70">{it.count}</span>}
          </button>
        );
      })}
    </div>
    {mobileEdges.left && <span aria-hidden className="pointer-events-none absolute inset-y-0 left-0 w-5 bg-gradient-to-r from-background to-transparent" />}
    {mobileEdges.right && <span aria-hidden className="pointer-events-none absolute inset-y-0 right-0 w-7 bg-gradient-to-l from-background to-transparent" />}
    </div>
    <div role="group" aria-label={label} className="hidden gap-2 overflow-x-auto border-b border-line sm:flex">
      {items.map((it) => {
        const active = it.value === value;
        return (
          <button key={it.value} type="button" data-haptic="medium" aria-pressed={active} onClick={() => onChange(it.value)}
            className={cn("squish relative inline-flex min-h-11 shrink-0 cursor-pointer items-center gap-2 rounded-full px-3 text-sm font-medium outline-none transition-colors focus-visible:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background", active ? "text-foreground" : "text-muted-foreground hover:text-foreground")}>
            {it.icon && <it.icon className="size-4" aria-hidden />}<span>{it.label}</span>
            {it.count !== undefined && <span className="num text-xs text-subtle">{it.count}</span>}
            {active && <motion.span layoutId={`pill-${id}`} className="absolute inset-x-0 -bottom-px h-0.5 rounded-full bg-selected" transition={SPRING} />}
          </button>
        );
      })}
    </div>
    </>
  );
}

export function SectionHeader({ title, description, action, icon: Icon }: { title: string; description?: string; action?: ReactNode; icon?: LucideIcon }) {
  return (
    <div className="flex items-start justify-between gap-4 border-b border-border/60 px-6 py-5 sm:px-8">
      <div>
        <h2 className="flex items-center gap-2 font-heading text-base font-semibold tracking-tight">{Icon && <span aria-hidden className="grid size-9 shrink-0 place-items-center rounded-full bg-accent text-primary"><Icon className="size-5" /></span>}{title}{description && <InfoTip label={title}>{description}</InfoTip>}</h2>
      </div>
      {action}
    </div>
  );
}

export function PageHeader({ title, description, actions, eyebrow }: { title: ReactNode; description?: string; actions?: ReactNode; eyebrow?: string }) {
  return (
    <header className="mb-5 flex flex-wrap items-end justify-between gap-4 sm:mb-7">
      <div className="min-w-0">
        {eyebrow && <p className="eyebrow mb-1.5">{eyebrow}</p>}
        <h1 className="font-heading text-2xl sm:text-3xl font-semibold tracking-tight text-balance">{title}</h1>
        {description && <p className="mt-1.5 hidden max-w-2xl text-sm text-muted-foreground sm:block">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </header>
  );
}

export function EmptyState({ title, children, action, compact }: { icon: LucideIcon; title: string; children: ReactNode; action?: ReactNode; compact?: boolean }) {
  return (
    <Empty className={cn("mx-auto max-w-[420px]", compact ? "py-8" : "py-14")}>
      <EmptyHeader>
        <EmptyMedia className="mb-3"><Owl size={72} mood="idle" /></EmptyMedia>
        <EmptyTitle>{title}</EmptyTitle>
        <EmptyDescription>{children}</EmptyDescription>
      </EmptyHeader>
      {action}
    </Empty>
  );
}

/* ---------- Status ----------
   Three distinct tiers, never blended:
   - Possible anomaly (Review needed): a signal the engine can't be sure about
   - Likely error: strong evidence, still unconfirmed until the user decides
   - Clear: nothing found
   Confirmed errors and recovered money are shown with <Pill tone="ok"> / the recovery status, not these badges. */
const CLASS_META: Record<Classification, { label: string; hint: string; cls: string; Icon: LucideIcon }> = {
  CLEAR: { label: "Nothing flagged", hint: "Our checks found nothing unusual. This is not a guarantee the invoice is correct", cls: "border-ok-line bg-ok-bg text-ok", Icon: CheckCircle2 },
  REVIEW_NEEDED: { label: "Review needed", hint: "Possible problem, not confirmed", cls: "border-warn-line bg-warn-bg text-warn", Icon: AlertTriangle },
  LIKELY_ERROR: { label: "Likely error", hint: "Strong evidence, but unconfirmed until you decide", cls: "border-bad-line bg-bad-bg text-bad", Icon: ShieldAlert },
};

export function ClassBadge({ value, size = "md" }: { value: Classification; size?: "sm" | "md" }) {
  const { label, hint, cls, Icon } = CLASS_META[value];
  return (
    <Badge variant="outline" title={hint} className={cn("h-auto gap-1.5 rounded-full font-semibold", size === "sm" ? "px-1.5 py-0.5 text-xs" : "px-2 py-1 text-xs", cls)}>
      <Icon aria-hidden />{label}
    </Badge>
  );
}

export function Pill({ children, tone = "neutral", className, title }: { children: ReactNode; tone?: "neutral" | "ok" | "warn" | "bad" | "primary" | "info"; className?: string; title?: string }) {
  return (
    <Badge variant="outline" title={title} className={cn("h-auto gap-1.5 rounded-full px-3 py-1 text-xs font-medium",
      tone === "neutral" && "bg-muted text-muted-foreground",
      tone === "ok" && "border-ok-line bg-ok-bg text-ok",
      tone === "warn" && "border-warn-line bg-warn-bg text-warn",
      tone === "bad" && "border-bad-line bg-bad-bg text-bad",
      (tone === "primary" || tone === "info") && "bg-muted text-muted-foreground", className)}>{children}</Badge>
  );
}

function Pips({ level }: { level: 1 | 2 | 3 }) {
  return <span className="inline-flex gap-0.5" aria-hidden>{[1, 2, 3].map((n) => <span key={n} className={cn("h-2.5 w-1 rounded-[1px] bg-current", n > level && "opacity-20")} />)}</span>;
}
const LEVEL = { low: 1, medium: 2, high: 3 } as const;
export const SeverityPill = ({ value }: { value: Severity }) => (
  <Pill tone={value === "high" ? "bad" : value === "medium" ? "warn" : "neutral"}><Pips level={LEVEL[value]} />{value[0].toUpperCase() + value.slice(1)} severity</Pill>
);
export const ConfidencePill = ({ value }: { value: Confidence }) => (
  <Pill tone="primary"><Pips level={LEVEL[value]} />{value[0].toUpperCase() + value.slice(1)} confidence</Pill>
);

/* ---------- Forms ---------- */
export const fieldClass = "h-10 w-full min-w-0 rounded-xl border border-input bg-card px-3 py-1 text-sm transition-colors outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:cursor-not-allowed disabled:bg-muted disabled:opacity-60";

export function Field({ label, htmlFor, hint, children, flagged }: { label: string; htmlFor: string; hint?: string; children: ReactNode; flagged?: boolean }) {
  return (
    <div>
      <label htmlFor={htmlFor} className="mb-1.5 block text-sm font-medium">{label}</label>
      {/* The flag sits under the box, so boxes side by side stay level. */}
      <div className={cn(flagged && "[&_input]:ring-2 [&_input]:ring-warn-line")}>{children}</div>
      {flagged && <p className="mt-1 text-xs font-semibold text-warn">Please confirm</p>}
      {hint && <p className="mt-1 text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}

export function Toggle({ checked, onChange, label, description, id, icon: Icon }: { checked: boolean; onChange: (v: boolean) => void; label: string; description?: string; id: string; icon?: LucideIcon }) {
  return (
    <div className="flex items-center gap-3 py-3.5">
      {Icon && <span aria-hidden className="grid size-11 shrink-0 place-items-center rounded-full bg-muted"><Icon className="size-5" /></span>}
      <div className="min-w-0 flex-1">
        <label htmlFor={id} className="block cursor-pointer text-[0.9375rem] font-semibold">{label}</label>
        {description && <p id={`${id}-about`} className="mt-0.5 text-sm text-muted-foreground">{description}</p>}
      </div>
      <Switch id={id} aria-describedby={description ? `${id}-about` : undefined} checked={checked} onCheckedChange={onChange} />
    </div>
  );
}

/* ---------- Modal (shadcn Dialog: focus trap, Esc, scroll lock) ---------- */
export function Modal({ open, onClose, title, children, wide }: { open: boolean; onClose: () => void; title: string; children: ReactNode; wide?: boolean }) {
  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className={cn("max-h-[90dvh] overflow-y-auto sm:max-w-md", wide && "sm:max-w-2xl")}>
        <DialogHeader><DialogTitle>{title}</DialogTitle><DialogDescription className="sr-only">{title}</DialogDescription></DialogHeader>
        {children}
      </DialogContent>
    </Dialog>
  );
}

/* ---------- Motion helpers (reduced motion is honoured globally by <MotionConfig reducedMotion="user">) ---------- */
export function Reveal({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <motion.div className={className} initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }} transition={{ ...SPRING, opacity: { duration: 0.15 } }} style={{ overflow: "hidden" }}>
      {children}
    </motion.div>
  );
}

/** Expanding section: a real button (aria-expanded) + Framer height/opacity reveal. */
export function Disclosure({ title, subtitle, aside, defaultOpen = false, keepMounted = false, lazy = false, open: controlledOpen, onOpenChange, children, className, flat }: { /** A plain row with a divider, for lists that already sit inside a card. */ flat?: boolean; title: ReactNode; subtitle?: ReactNode; aside?: ReactNode; defaultOpen?: boolean; keepMounted?: boolean; /** With keepMounted: build the content the first time it is opened, then keep it. */ lazy?: boolean; open?: boolean; onOpenChange?: (open: boolean) => void; children: ReactNode; className?: string }) {
  const [localOpen, setLocalOpen] = useState(defaultOpen);
  const open = controlledOpen ?? localOpen;
  const toggle = () => controlledOpen === undefined ? setLocalOpen((o) => !o) : onOpenChange?.(!open);
  const id = useId();
  const [opened, setOpened] = useState(open);
  if (open && !opened) setOpened(true); // adjusted while rendering, so the content is there for the first frame of the opening
  return (
    <section className={cn("overflow-hidden", flat ? "border-t border-line" : "rounded-xl bg-card", className)}>
      <button type="button" data-haptic="medium" aria-expanded={open} aria-controls={id} onClick={toggle}
        className={cn("flex w-full cursor-pointer items-start justify-between gap-3 text-left outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset", flat ? "min-h-12 py-3" : "min-h-14 px-5 py-4")}>
        <span><span className="block text-sm font-semibold">{title}</span>{subtitle && <span className="mt-0.5 block text-xs text-muted-foreground">{subtitle}</span>}</span>
        <span className="flex shrink-0 items-center gap-3 self-center">{aside}<ChevronDown className={cn("size-4 text-muted-foreground transition-transform duration-200", open && "rotate-180")} aria-hidden /></span>
      </button>
      {keepMounted ? <motion.div id={id} initial={false} animate={{ height: open ? "auto" : 0, opacity: open ? 1 : 0 }} transition={SPRING} style={{ overflow: "hidden" }} aria-hidden={!open} inert={!open}><div className={flat ? "pb-4" : "border-t p-4 sm:p-5"}>{(!lazy || opened) && children}</div></motion.div>
        : <AnimatePresence initial={false}>{open && <Reveal><div id={id} className={flat ? "pb-4" : "border-t p-4 sm:p-5"}>{children}</div></Reveal>}</AnimatePresence>}
    </section>
  );
}

/** Animated progress ring: a quick read of "how far along", with the percentage in the middle. */
export function ProgressRing({ pct, size = 52, label }: { pct: number; size?: number; label: string }) {
  const r = (size - 8) / 2, c = 2 * Math.PI * r, v = Math.max(0, Math.min(100, pct));
  return (
    <div role="img" aria-label={`${label}: ${Math.round(v)}%`} className="relative grid place-items-center" style={{ width: size, height: size }}>
      <svg width={size} height={size} className="-rotate-90" aria-hidden>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" strokeWidth={5} className="stroke-muted" />
        <motion.circle cx={size / 2} cy={size / 2} r={r} fill="none" strokeWidth={5} strokeLinecap="round" className="stroke-primary" strokeDasharray={c}
          initial={false} animate={{ strokeDashoffset: c * (1 - v / 100) }} transition={{ duration: 1, ease: EASE, delay: 0.2 }} />
      </svg>
      <span className="num absolute text-xs font-semibold">{Math.round(v)}%</span>
    </div>
  );
}
