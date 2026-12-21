"use client";
/**
 * Monthly spend. Interaction adapted from 21st.dev "Bar Chart Interactive" (paceui): the two figures on top are tabs
 * that swap which series the bars show, and the bars spring to their new height. Drawn without a chart library so each
 * month is a real button: tap it on a phone, tab to it on a keyboard.
 */
import { motion } from "framer-motion";
import { useEffect, useState } from "react";
import { cn } from "@/lib/cn";
import { useStill } from "@/lib/use-still";

type Month = { label: string; total: number; flagged: number };
type Metric = "total" | "flagged";

const SPRING = { type: "spring", stiffness: 170, damping: 22 } as const;

export function SpendBars({ months: all, format, currency }: { months: Month[]; format: (n: number) => string; currency?: string }) {
  // Months before the first bill are not zero spend, only no history.
  const first = all.findIndex((m) => m.total !== 0);
  const known = first > 0 ? all.slice(first) : all;
  const [range, setRange] = useState<3 | 6>(6);
  const [metric, setMetric] = useState<Metric>("total");
  const [picked, setPicked] = useState<string | null>(null);
  const reduce = useStill();
  // The first growth waits for the headline figure to land; later changes (a tap on a tab) answer at once.
  const [entering, setEntering] = useState(true);
  useEffect(() => { const t = setTimeout(() => setEntering(false), 2800); return () => clearTimeout(t); }, []);
  const months = known.slice(-range);
  const sel = months.find((m) => m.label === picked) ?? months[months.length - 1];
  if (!sel) return null;
  const peak = Math.max(...months.map((m) => m[metric]), 1);

  return (
    <section aria-label="Spending" className="rounded-xl bg-card p-4 sm:p-4">
      <h2 className="text-base leading-6 font-semibold">Spending in {sel.label}{currency && <span className="ml-2 text-xs font-normal text-muted-foreground">{currency}</span>}</h2>

      <div role="group" aria-label="What the bars show" className="mt-2 grid grid-cols-2 gap-2 sm:mt-4">
        {([["total", "Invoiced", "bg-primary"], ["flagged", "On flagged bills", "hatched"]] as const).map(([key, label, swatch]) => (
          <button key={key} type="button" aria-pressed={metric === key} onClick={() => setMetric(key)}
            className={cn("min-h-14 cursor-pointer rounded-lg px-3 py-1.5 sm:min-h-16 sm:py-2 text-left transition-colors", metric === key ? "bg-muted ring-1 ring-primary/25" : "hover:bg-muted/60 active:bg-muted/60")}>
            <span className="flex items-center gap-1.5 text-xs text-muted-foreground"><span aria-hidden className={cn("size-2.5 rounded-sm", swatch === "hatched" ? "flag-fill" : swatch)} />{label}</span>
            <span className={cn("num mt-0.5 block font-heading text-lg font-semibold sm:text-xl", metric !== key && "text-muted-foreground")}>{format(sel[key])}</span>
          </button>
        ))}
      </div>

      <div className="mt-3 flex h-20 items-stretch gap-0 sm:h-24 sm:gap-1 lg:mt-4 lg:h-auto lg:min-h-32 lg:flex-1">
        {months.map((m) => {
          const on = m.label === sel.label;
          const height = `${m[metric] > 0 ? Math.max(4, (m[metric] / peak) * 100) : 0}%`;
          const flaggedShare = m.total > 0 ? Math.min(100, (m.flagged / m.total) * 100) : 0;
          return (
            <button key={m.label} type="button" aria-pressed={on} onClick={() => setPicked(m.label)}
              aria-label={`${m.label}: ${format(m.total)} invoiced, ${format(m.flagged)} on flagged bills`}
              className="group flex min-w-11 flex-1 cursor-pointer flex-col items-center gap-2 rounded-lg">
              <span className="flex w-full flex-1 items-end justify-center">
                <motion.span aria-hidden initial={reduce ? false : { height: 0 }} animate={{ height }} transition={reduce ? { duration: 0 } : { ...SPRING, delay: entering ? 1.8 : 0 }}
                  className={cn("flex w-full max-w-7 flex-col overflow-hidden rounded-t-lg transition-opacity", on ? "bar-gradient" : metric === "flagged" ? "flag-fill" : "bg-primary", !on && "opacity-40 group-hover:opacity-70")}>
                  {!on && metric === "total" && flaggedShare > 0 && <span className="flag-fill block w-full" style={{ height: `${flaggedShare}%` }} />}
                </motion.span>
              </span>
              <span className={cn("text-xs", on ? "font-semibold" : "text-muted-foreground")}>{m.label}</span>
            </button>
          );
        })}
      </div>
      {known.length > 3 && (
        <div role="group" aria-label="Period" className="mx-auto mt-3 flex w-fit rounded-full bg-muted p-0.5">
          {([3, 6] as const).map((n) => (
            <button key={n} type="button" aria-pressed={range === n} onClick={() => setRange(n)} className={cn("relative h-10 min-w-16 cursor-pointer rounded-full px-3 text-xs font-medium pointer-coarse:h-11", range === n ? "text-foreground" : "text-muted-foreground")}>
              {range === n && <motion.span layoutId="range-pill" className="absolute inset-0 rounded-full bg-card shadow-xs" transition={SPRING} />}
              <span className="relative">{n} mo</span>
            </button>
          ))}
        </div>
      )}
    </section>
  );
}
