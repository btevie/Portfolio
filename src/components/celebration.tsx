"use client";
import { Owl } from "@/components/ui/owl";
import { AnimatePresence, motion } from "framer-motion";
import { ShieldCheck } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { cn } from "@/lib/cn";
import type { Celebration } from "@/lib/celebrate";
import { useStill } from "@/lib/use-still";

const rnd = (i: number) => { const x = Math.sin(i * 12.9898 + 78.233) * 43758.5453; return x - Math.floor(x); };
const COLORS = ["#a3b8ff", "#c9d6ff", "#f3d77a", "#c9e48a", "#ffb4c8"];
const GLYPHS = ["♥", "✦", "●", "★", "♥"];

function Burst({ big }: { big: boolean }) {
  const parts = useMemo(() => Array.from({ length: big ? 36 : 16 }, (_, i) => {
    const a = (Math.PI * 2 * i) / (big ? 36 : 16) + rnd(i + 7) * 0.4;
    const d = (big ? 160 : 90) + rnd(i + 14) * (big ? 200 : 80);
    return { x: Math.cos(a) * d, y: Math.sin(a) * d - (big ? 60 : 20), r: rnd(i + 21) * 540 - 270, c: COLORS[i % COLORS.length], w: 6 + rnd(i + 28) * 6, h: 8 + rnd(i + 35) * 8 };
  }), [big]);
  return (
    <div aria-hidden className="pointer-events-none fixed inset-0 z-[60] grid place-items-center">
      {parts.map((p, i) => (
        <motion.span key={i} className="absolute grid place-items-center leading-none" style={{ color: p.c, fontSize: p.w * 2.2 }}
          initial={{ x: 0, y: 0, opacity: 1, scale: 0.4, rotate: 0 }}
          animate={{ x: p.x, y: [p.y, p.y + 140], opacity: [1, 1, 0], scale: 1, rotate: p.r }}
          transition={{ duration: big ? 1.3 : 0.9, ease: "easeOut" }}>{GLYPHS[i % GLYPHS.length]}</motion.span>
      ))}
    </div>
  );
}

export function Celebration() {
  const reduce = useStill();
  const [c, setC] = useState<(Celebration & { id: number }) | null>(null);
  useEffect(() => {
    let n = 0, t: ReturnType<typeof setTimeout>;
    const on = (e: Event) => {
      const d = (e as CustomEvent<Celebration>).detail;
      setC({ ...d, id: ++n });
      clearTimeout(t);
      t = setTimeout(() => setC(null), d.kind === "win" || d.kind === "catch" ? 2600 : d.kind === "alert" ? 4200 : 1800);
    };
    window.addEventListener("overbill:celebrate", on);
    return () => { window.removeEventListener("overbill:celebrate", on); clearTimeout(t); };
  }, []);
  return (
    <>
      {c && !reduce && c.kind === "win" && <Burst key={c.id} big={c.kind === "win"} />}
      <div role="status" aria-live="polite" className="pointer-events-none fixed inset-x-0 top-16 z-[70] flex justify-center px-4 lg:top-6">
        <AnimatePresence>
          {c?.message && (
            <motion.p key={c.id} initial={{ opacity: 0, y: -16, scale: 0.9 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: -10 }} transition={{ type: "spring", stiffness: 420, damping: 26 }}
              className={cn("inline-flex items-center gap-2 rounded-full border bg-card px-4 py-2.5 text-sm font-semibold shadow-lg shadow-primary/20", c.kind === "alert" ? "border-bad-line text-bad" : c.kind === "step" ? "border-border text-foreground" : "border-ok-line text-ok")}>
              {c.kind === "win" ? <Owl size={28} mood="win" /> : c.kind === "catch" ? <Owl size={28} mood="still" /> : c.kind === "alert" ? <Owl size={28} mood="alert" /> : <ShieldCheck className="size-4" aria-hidden />}<span className="num">{c.message}</span>
            </motion.p>
          )}
        </AnimatePresence>
      </div>
    </>
  );
}
