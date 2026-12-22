"use client";
import { AnimatePresence, motion } from "framer-motion";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { useStill } from "@/lib/use-still";

/**
 * Thin bar across the top that runs while a page change is in flight. Next gives no "navigation started" event,
 * so it starts on a click of a same-site link and finishes when the path changes (or after a safety timeout).
 */
export function RouteProgress() {
  const path = usePathname();
  const still = useStill();
  const [run, setRun] = useState<{ from: string; value: number; timedOut?: boolean } | null>(null);
  const done = run !== null && (run.from !== path || run.timedOut === true);

  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = (e.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (!a || (a.target && a.target !== "_self") || a.hasAttribute("download")) return;
      const url = new URL(a.href, location.href);
      if (url.origin !== location.origin || url.pathname === location.pathname) return;
      setRun({ from: location.pathname, value: 0.12 });
    };
    document.addEventListener("click", onClick);
    return () => document.removeEventListener("click", onClick);
  }, []);

  useEffect(() => {
    if (!run) return;
    if (done) { const t = setTimeout(() => setRun(null), 260); return () => clearTimeout(t); }
    // Trickle toward 90%: each step covers a fraction of what is left, so it never reaches the end on its own.
    const tick = setInterval(() => setRun((r) => (r ? { ...r, value: r.value + (0.9 - r.value) * 0.12 } : r)), 220);
    const stop = setTimeout(() => setRun((r) => (r ? { ...r, timedOut: true } : r)), 12000);
    return () => { clearInterval(tick); clearTimeout(stop); };
  }, [run?.from, done]); // eslint-disable-line react-hooks/exhaustive-deps

  const value = !run ? 0 : done ? 1 : run.value;
  return (
    <AnimatePresence>
      {run && (
        <motion.div key="bar" role="progressbar" aria-label="Loading page" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(value * 100)}
          initial={{ opacity: 1 }} exit={{ opacity: 0, transition: { duration: still ? 0 : 0.25 } }}
          className="pointer-events-none fixed inset-x-0 top-0 z-[90] h-0.5 bg-primary/15" data-no-print>
          <motion.div className="h-full origin-left bg-primary shadow-[0_0_8px_var(--primary)]" initial={{ scaleX: 0 }} animate={{ scaleX: value }} transition={still ? { duration: 0 } : { duration: 0.3, ease: "easeOut" }} />
        </motion.div>
      )}
    </AnimatePresence>
  );
}
