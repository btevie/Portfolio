"use client";

import { motion, useSpring } from "framer-motion";
import { Check } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState, type RefObject } from "react";
import { cn } from "@/lib/cn";
import { markCheckoutStarted } from "@/lib/license-store";
import { useStill } from "@/lib/use-still";

export interface PricingPlan {
  name: string;
  /** Already written with its currency, for example "€29". */
  price: string;
  period: string;
  description: string;
  features: string[];
  /** No address means the plan cannot be bought yet, and no button is shown. */
  href?: string;
  buttonText: string;
  isPopular?: boolean;
  /** A short label on the card's top edge, and a line of reassurance under its button. Only ever true things. */
  badge?: string;
  note?: string;
}

type Point = { x: number; y: number } | null;

/** A fixed scatter, so the server and the browser draw the same sky. */
const STARS = Array.from({ length: 60 }, (_, i) => {
  const at = (k: number) => ((i + 1) * k) % 1;
  return { left: at(0.618034) * 100, top: at(0.754878) * 100, size: 1 + at(0.569841) * 2, duration: 2 + at(0.437016) * 3, delay: at(0.305) * 5 };
});

function Star({ star, mouse, box }: { star: (typeof STARS)[number]; mouse: Point; box: RefObject<HTMLDivElement | null> }) {
  const spring = { stiffness: 100, damping: 15, mass: 0.1 };
  const x = useSpring(0, spring), y = useSpring(0, spring);
  useEffect(() => {
    const rect = box.current?.getBoundingClientRect();
    let dx = 0, dy = 0;
    if (mouse && rect) {
      const toX = mouse.x - (rect.left + (star.left / 100) * rect.width), toY = mouse.y - (rect.top + (star.top / 100) * rect.height);
      const pull = Math.max(0, 1 - Math.hypot(toX, toY) / 600) * 0.5;
      dx = toX * pull; dy = toY * pull;
    }
    x.set(dx); y.set(dy);
  }, [mouse, box, star, x, y]);
  return (
    <motion.span className="absolute rounded-full bg-foreground" style={{ left: `${star.left}%`, top: `${star.top}%`, width: star.size, height: star.size, x, y }}
      initial={{ opacity: 0 }} animate={{ opacity: [0, 0.6, 0] }} transition={{ duration: star.duration, delay: star.delay, repeat: Infinity }} />
  );
}

export function PricingSection({ plans }: { plans: PricingPlan[] }) {
  const still = useStill();
  const box = useRef<HTMLDivElement>(null);
  const [mouse, setMouse] = useState<Point>(null);
  return (
    <div ref={box} onMouseMove={still ? undefined : (e) => setMouse({ x: e.clientX, y: e.clientY })} onMouseLeave={() => setMouse(null)} className="relative mx-auto max-w-[44rem] pt-10 pb-4">
      {!still && <div aria-hidden className="pointer-events-none absolute inset-0 hidden overflow-hidden dark:block">{STARS.map((s, i) => <Star key={i} star={s} mouse={mouse} box={box} />)}</div>}
      <div className="relative grid grid-cols-1 items-stretch gap-4 sm:grid-cols-2">
        {plans.map((plan, i) => (
          <motion.section key={plan.name} aria-label={plan.name}
            initial={false} whileInView={still ? undefined : { y: [24, 0] }} viewport={{ once: true }} transition={{ duration: 0.5, delay: i * 0.12 }}
            className={cn("relative flex flex-col rounded-2xl bg-background/80 p-5 text-center backdrop-blur-sm", plan.isPopular ? "border-2 border-primary shadow-lg" : "border border-border", plan.badge && "max-sm:mt-7")}>
            {plan.badge && <p className="absolute bottom-full left-1/2 mb-2.5 -translate-x-1/2 rounded-full bg-primary px-3 py-1 text-xs font-semibold whitespace-nowrap text-primary-foreground">{plan.badge}</p>}
            <h2 className="text-lg font-semibold">{plan.name}</h2>
            <p className="mt-1 text-sm text-muted-foreground">{plan.description}</p>
            <p className="mt-2 flex items-baseline justify-center gap-x-1.5">
              <span className="text-4xl font-bold tracking-tight tabular-nums">{plan.price}</span>
              <span className="text-xs font-semibold text-muted-foreground">{plan.period}</span>
            </p>
            <ul className="mt-4 space-y-1.5 text-left text-sm leading-6 text-muted-foreground">
              {plan.features.map((f) => <li key={f} className="flex gap-x-2"><Check className="h-6 w-4 flex-none text-primary" aria-hidden />{f}</li>)}
            </ul>
            <div className="mt-auto pt-4">
              {plan.note && <p className="mb-2 text-xs text-muted-foreground">{plan.note}</p>}
              {plan.href
                ? <Link href={plan.href} onClick={plan.isPopular ? () => markCheckoutStarted() : undefined} className={cn("inline-flex h-11 w-full items-center justify-center rounded-full px-4 text-sm font-semibold", plan.isPopular ? "bg-primary text-primary-foreground hover:bg-primary-hover" : "border border-primary/50 text-primary hover:bg-muted")}>{plan.buttonText}</Link>
                : <p className="flex h-11 items-center justify-center text-sm text-muted-foreground">Not on sale yet.</p>}
            </div>
          </motion.section>
        ))}
      </div>
    </div>
  );
}
