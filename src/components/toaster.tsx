"use client";
import Link from "next/link";
import { AnimatePresence, motion } from "framer-motion";
import { Undo2, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/cn";
import { SuccessCheck } from "@/components/ui/fx";
import { markChanged } from "@/lib/row-return";
import { takePending, TOAST_EVENT, type Toast } from "@/lib/toast";

type Shown = Toast & { id: number; undone?: boolean };

/** Bottom-right messages: what happened, with Undo or a link where there is one. Shows the latest only; waits while hovered or focused. */
export function Toaster() {
  const [t, setT] = useState<Shown | null>(null);
  const [held, setHeld] = useState(false);
  const n = useRef(0);
  useEffect(() => {
    const show = (toast: Toast) => { setHeld(false); setT({ ...toast, id: ++n.current }); };
    const onToast = (e: Event) => { takePending(); show((e as CustomEvent<Toast>).detail); };
    const onUndo = (e: Event) => { const d = (e as CustomEvent<{ label: string; restore: () => void }>).detail; show({ message: d.label, actionLabel: "Undo", restore: d.restore }); };
    // A later change makes an offered Undo unsafe. A link stays useful.
    const stale = () => setT((x) => (!x?.restore ? x : x.href ? { ...x, restore: undefined } : null));
    window.addEventListener(TOAST_EVENT, onToast);
    window.addEventListener("overbill:undo", onUndo);
    window.addEventListener("overbill:undo-stale", stale);
    const late = takePending();
    const first = late ? setTimeout(() => show(late), 0) : undefined;
    return () => { clearTimeout(first); window.removeEventListener(TOAST_EVENT, onToast); window.removeEventListener("overbill:undo", onUndo); window.removeEventListener("overbill:undo-stale", stale); };
  }, []);
  const life = t?.tone === "bad" ? 9000 : 6000;
  useEffect(() => {
    if (!t || held) return;
    const timer = setTimeout(() => setT(null), t.undone ? 1100 : life);
    return () => clearTimeout(timer);
  }, [t, held, life]);
  const pill = "inline-flex min-h-8 cursor-pointer items-center gap-1.5 rounded-full bg-background/15 px-3 text-xs font-semibold outline-none hover:bg-background/25 focus-visible:ring-2 focus-visible:ring-background pointer-coarse:min-h-11";
  return (
    <div data-no-print className="pointer-events-none fixed right-3 bottom-24 left-3 z-[70] flex justify-end lg:right-6 lg:bottom-6 lg:left-auto">
      <div role="status" aria-live="polite">
        <AnimatePresence mode="wait">
          {t && (
            <motion.div key={t.id} initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 8 }} transition={{ duration: 0.16 }}
              onPointerEnter={() => setHeld(true)} onPointerLeave={() => setHeld(false)} onFocus={() => setHeld(true)} onBlur={() => setHeld(false)}
              onKeyDown={(e) => { if (e.key === "Escape") setT(null); }}
              className={cn("pointer-events-auto relative flex max-w-md items-center gap-2 rounded-3xl bg-foreground py-1.5 pr-1.5 pl-4 text-sm text-background shadow-lg", t.tone === "bad" && "ring-2 ring-bad")}>
              {t.tone === "ok" && <SuccessCheck size={18} className="shrink-0 text-background" />}
              <span className="min-w-0">{t.message}</span>
              {t.href && <Link href={t.href} onClick={() => setT(null)} className={pill}>{t.hrefLabel ?? "View"}</Link>}
              {t.restore && !t.undone && <button type="button" onClick={() => { const run = t.restore; setT({ ...t, restore: undefined, href: undefined, undone: true, message: "Restored", tone: "ok" }); if (run) markChanged(run); }} className={pill}><Undo2 className="undo-spin size-3.5" aria-hidden />{t.actionLabel ?? "Undo"}</button>}
              {!t.undone && (t.restore || t.href) && <span aria-hidden className="toast-timer absolute inset-x-4 bottom-0 h-0.5 rounded-full bg-background/40" style={{ animationDuration: `${life}ms`, animationPlayState: held ? "paused" : "running" }} />}
              <button type="button" aria-label="Dismiss message" onClick={() => setT(null)} className="grid size-8 shrink-0 cursor-pointer place-items-center rounded-full outline-none hover:bg-background/15 focus-visible:ring-2 focus-visible:ring-background"><X className="size-3.5" aria-hidden /></button>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
}
