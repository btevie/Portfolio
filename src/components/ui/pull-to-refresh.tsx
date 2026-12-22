"use client";
import { animate, motion, useMotionValue, useTransform } from "framer-motion";
import { ArrowDown } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Spinner } from "@/components/ui/spinner";
import { useStill } from "@/lib/use-still";
import { triggerHaptic } from "@/lib/haptics";

const THRESHOLD = 72, MAX = 120;

/**
 * Pull down from the top of the page on a touch screen to refresh. Does nothing with a mouse, when the page is scrolled,
 * or when the touch starts inside a dialog, a sideways scroller or a text field, so it never fights normal scrolling.
 */
export function PullToRefresh({ onRefresh, children }: { onRefresh: () => Promise<void> | void; children: ReactNode }) {
  const still = useStill();
  const pull = useMotionValue(0);
  const [busy, setBusy] = useState(false);
  const [ready, setReady] = useState(false);
  const refresh = useRef(onRefresh);
  useEffect(() => { refresh.current = onRefresh; });
  const rotate = useTransform(pull, [0, THRESHOLD], [0, 180]);
  const opacity = useTransform(pull, [0, 24, THRESHOLD], [0, 0.6, 1]);
  // The page itself is not moved: a transformed wrapper would break the fixed bottom bar and sticky headers.
  const busyRef = useRef(false);

  useEffect(() => {
    let startY = 0, tracking = false, armed = false;
    const blocked = (t: EventTarget | null) => {
      for (let el = t as HTMLElement | null; el && el !== document.body; el = el.parentElement) {
        if (el.matches?.('[role="dialog"], input, textarea, select, [contenteditable="true"], [data-no-pull]')) return true;
        if (el.scrollWidth > el.clientWidth + 1 && /(auto|scroll)/.test(getComputedStyle(el).overflowX)) return true;
        if (el.scrollTop > 0) return true;
      }
      return false;
    };
    const start = (e: TouchEvent) => {
      tracking = !busyRef.current && window.scrollY <= 0 && e.touches.length === 1 && !blocked(e.target);
      armed = false; startY = e.touches[0].clientY;
    };
    const move = (e: TouchEvent) => {
      if (!tracking) return;
      const dy = e.touches[0].clientY - startY;
      if (dy <= 0 || window.scrollY > 0) { if (pull.get() > 0) pull.set(0); return; }
      if (e.cancelable) e.preventDefault();
      pull.set(Math.min(MAX, dy * 0.5)); // resistance: the page follows at half speed
      const now = pull.get() >= THRESHOLD;
      if (now !== armed) { armed = now; setReady(now); if (now) triggerHaptic("light"); }
    };
    const end = async () => {
      if (!tracking) return;
      tracking = false;
      if (pull.get() < THRESHOLD) { animate(pull, 0, { duration: still ? 0 : 0.25 }); setReady(false); return; }
      busyRef.current = true; setBusy(true); setReady(false);
      animate(pull, 56, { duration: still ? 0 : 0.2 });
      try { await Promise.all([Promise.resolve(refresh.current()), new Promise((r) => setTimeout(r, 700))]); } catch { /* the caller reports its own failures */ }
      busyRef.current = false; setBusy(false);
      animate(pull, 0, { duration: still ? 0 : 0.25 });
    };
    document.addEventListener("touchstart", start, { passive: true });
    document.addEventListener("touchmove", move, { passive: false });
    document.addEventListener("touchend", end);
    document.addEventListener("touchcancel", end);
    return () => { document.removeEventListener("touchstart", start); document.removeEventListener("touchmove", move); document.removeEventListener("touchend", end); document.removeEventListener("touchcancel", end); };
  }, [pull, still]);

  return (
    <>
      <motion.div aria-hidden={!busy} data-no-print style={{ y: useTransform(pull, (v) => v - 44), opacity }} className="pointer-events-none fixed inset-x-0 top-[env(safe-area-inset-top)] z-[70] flex justify-center lg:hidden">
        <span className="grid size-10 place-items-center rounded-full border bg-card text-primary shadow-md">
          {busy ? <Spinner label="Refreshing" /> : <motion.span style={{ rotate }} className={ready ? "text-primary" : "text-muted-foreground"}><ArrowDown className="size-4" aria-hidden /></motion.span>}
        </span>
      </motion.div>
      {children}
    </>
  );
}
