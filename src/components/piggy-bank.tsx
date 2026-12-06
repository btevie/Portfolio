"use client";
import Link from "next/link";
import { useMemo, useSyncExternalStore } from "react";
import { motion, useReducedMotion } from "framer-motion";
import { ArrowRight, Settings2 } from "lucide-react";
import { Owl } from "@/components/ui/owl";
import { useVendorStats } from "@/lib/data/hooks";
import { nextActions } from "@/lib/data/selectors";
import { useMoneyStore } from "@/lib/money/store";
import { summarisePiggy, setupLines, sinceLabel } from "@/lib/piggy-bank";
import { NO_VIEWS, readViews, subscribeViews } from "@/lib/saved-views";
import { useWorkspace } from "@/lib/workspace";
import { cn } from "@/lib/cn";

const SPRING = { type: "spring", stiffness: 420, damping: 22 } as const;

/**
 * Home: what this device remembers for the person. Counts only, all read from data already on this device (bills, cases, saved views, savings
 * jars and the workspace). Nothing is uploaded and no names, amounts or wording are shown, so it is as private as the page it sits on.
 */
export function PiggyBank({ compact = false }: { compact?: boolean }) {
  const { state, audits } = useVendorStats();
  const ws = useWorkspace();
  const views = useSyncExternalStore(subscribeViews, readViews, () => NO_VIEWS).length;
  const goals = useMoneyStore().goals.length;
  const calm = useReducedMotion();
  const s = useMemo(() => summarisePiggy(state, ws, { views, goals }), [state, ws, views, goals]);
  const waiting = useMemo(() => nextActions(state, audits).length, [state, audits]);
  if (s.isEmpty) return null;

  const { savings: v } = s;
  const lines = setupLines(s.setup, ws);
  const since = sinceLabel(v.since);
  const name = ws.owlName || "Your owl";
  const tiles = [
    { label: v.bills === 1 ? "Bill audited" : "Bills audited", value: v.bills },
    { label: v.merchants === 1 ? "Merchant tracked" : "Merchants tracked", value: v.merchants },
    { label: v.charges === 1 ? "Charge tracked" : "Charges tracked", value: v.charges },
    { label: v.disputes === 1 ? "Dispute opened" : "Disputes opened", value: v.disputes },
  ];
  const cta = waiting > 0
    ? { href: "/todo", text: `Pick up where you left off: ${waiting} ${waiting === 1 ? "thing" : "things"} waiting` }
    : v.bills === 0 ? { href: "/invoices/new", text: "Check your first bill" } : { href: "/invoices/new", text: "Add another bill" };

  return (
    // No outline anywhere: a soft lavender blob, a filled pig and gold coins. (The odd radius keeps the global card border rules off it.)
    <section aria-labelledby="piggy-h" data-testid="piggy-bank" className="relative min-w-0 overflow-hidden rounded-[2rem] px-4 py-3 sm:px-5" style={{ background: "color-mix(in oklch, var(--primary) 9%, var(--card))" }}>
      <div className="flex items-center gap-3">
        <div className="relative shrink-0 pt-4">
          <Owl size={compact ? 28 : 32} mood={waiting > 0 ? "scan" : "idle"} className="absolute top-0 left-4 z-10" />
          <Pig calm={!!calm} className={compact ? "w-20" : "w-24 sm:w-28"} />
        </div>
        <div className="min-w-0">
          <h2 id="piggy-h" className="font-heading text-base font-semibold tracking-tight">Your piggy bank</h2>
          <p className="mt-0.5 text-xs leading-snug text-muted-foreground">{name} kept this safe on your device{since ? <>, since <span className="num">{since}</span></> : ""}. Nothing has left it.</p>
        </div>
      </div>

      {s.hasHistory && (
        <ul aria-label="What you have built up" className="mt-2 flex flex-wrap justify-center gap-x-3 gap-y-2 sm:justify-start">
          {tiles.map((t, i) => (
            <motion.li key={t.label} initial={calm ? false : { opacity: 0, y: 10, scale: 0.9 }} animate={{ opacity: 1, y: 0, scale: 1 }} transition={{ ...SPRING, delay: calm ? 0 : i * 0.07 }} className="flex w-16 flex-col items-center text-center">
              <span className="num grid size-11 place-items-center rounded-full font-heading text-lg font-bold text-[oklch(0.3_0.06_80)] shadow-[0_6px_14px_-6px_rgb(120_80_10/0.45)]" style={{ background: "radial-gradient(circle at 32% 26%, color-mix(in oklch, var(--chart-3) 45%, white), var(--chart-3) 70%)" }}>{t.value}</span>
              <span className="mt-1 text-[10px] leading-tight text-muted-foreground">{t.label}</span>
            </motion.li>
          ))}
        </ul>
      )}

      <div className="mt-1 flex flex-wrap items-center gap-x-3 text-xs">
        {lines.length > 0 ? (
          <p className="min-w-0 text-muted-foreground"><span className="font-medium text-foreground">Saved setup:</span> {lines.join(" · ")}</p>
        ) : (
          <p className="text-muted-foreground">Name your owl or add your own dispute wording and it will be kept here.</p>
        )}
        <Link href="/settings" className="inline-flex min-h-10 items-center gap-1.5 font-medium text-primary hover:underline"><Settings2 className="size-3.5" aria-hidden />{lines.length > 0 ? "Adjust" : "Make it yours"}</Link>
      </div>

      <Link href={cta.href} className="flex min-h-10 items-center justify-between gap-3 rounded-full bg-primary px-4 text-xs font-semibold text-primary-foreground transition-transform active:scale-[0.98] hover:opacity-90">
        <span className="min-w-0 truncate">{cta.text}</span><ArrowRight className="size-4 shrink-0" aria-hidden />
      </Link>
    </section>
  );
}

/** A filled piggy bank: no outlines, just soft shapes in the Overbill lavender, with a gold coin that drops into the slot. */
function Pig({ className, calm }: { className?: string; calm: boolean }) {
  const body = "color-mix(in oklch, var(--primary) 34%, var(--card))";
  const dark = "color-mix(in oklch, var(--primary) 52%, var(--card))";
  const light = "color-mix(in oklch, var(--primary) 18%, var(--card))";
  const blush = "color-mix(in oklch, var(--chart-3) 55%, var(--card))";
  return (
    <svg aria-hidden viewBox="0 0 130 92" className={cn("h-auto", className)}>
      <path d="M18 50c-12 2-15-12-6-13 6 0 6 7 1 7" fill="none" stroke={dark} strokeWidth="4" strokeLinecap="round" />
      <rect x="32" y="64" width="18" height="22" rx="9" fill={dark} />
      <rect x="76" y="64" width="18" height="22" rx="9" fill={dark} />
      <ellipse cx="63" cy="47" rx="47" ry="35" fill={body} />
      <path d="M78 20c2-13 15-14 19-7 3 5 0 11-5 15z" fill={dark} /><path d="M83 20c1-6 6-7 9-4 1 3 0 6-3 8z" fill={blush} />
      <ellipse cx="108" cy="55" rx="14" ry="12" fill={light} />
      <ellipse cx="104" cy="55" rx="2.4" ry="3.2" fill={dark} /><ellipse cx="112" cy="55" rx="2.4" ry="3.2" fill={dark} />
      <circle cx="92" cy="40" r="5" fill="var(--foreground)" /><circle cx="93.8" cy="38.2" r="1.7" fill="white" />
      <path d="M99 65c4 3 9 3 13-1" fill="none" stroke={dark} strokeWidth="2.2" strokeLinecap="round" />
      <circle cx="84" cy="54" r="6.5" fill={blush} opacity="0.85" />
      <path d="M44 38c4-3 9-3 13 0" fill="none" stroke="white" strokeWidth="3" strokeLinecap="round" opacity="0.45" />
      <rect x="46" y="14" width="28" height="6.5" rx="3.25" fill="var(--foreground)" opacity="0.5" />
      <motion.circle cx="60" r="7" fill="var(--chart-3)" initial={false} animate={calm ? { cy: 8 } : { cy: [-8, 6, 6], opacity: [0, 1, 0] }} transition={calm ? { duration: 0 } : { duration: 2.4, repeat: Infinity, repeatDelay: 1.6, ease: "easeIn" }} />
    </svg>
  );
}
