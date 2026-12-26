"use client";
import { useEffect, useRef, useState } from "react";
import { animate } from "framer-motion";
import { formatMoney } from "@/lib/audit/money";
import { useStill } from "@/lib/use-still";
import { cn } from "@/lib/cn";

/** What each figure read the last time it was on screen. Kept in memory only: amounts are never written outside the saved data. */
const seen = new Map<string, number>();

/** Money that stands still, and rolls only when it differs from what was last shown under `seenKey`. A short accent pulse when it grew. */
export function CountUpMoney({ value, currency, seenKey }: { value: string; currency: string; seenKey: string }) {
  const reduce = useStill();
  const target = Number(value), key = `${seenKey}:${currency}`;
  const [start] = useState(() => seen.get(key) ?? target);
  const [shown, setShown] = useState(start);
  const from = useRef(start);
  const [grew, setGrew] = useState(0);
  useEffect(() => {
    if (!Number.isFinite(target)) return;
    const before = seen.get(key);
    seen.set(key, target);
    if (reduce) { from.current = target; return; }
    if (from.current === target) return; // unchanged: stand still
    const c = animate(from.current, target, { duration: 0.5, ease: [0.23, 1, 0.32, 1], onUpdate: (v) => { from.current = v; setShown(v); }, onComplete: () => { if (before !== undefined && target > before) setGrew((n) => n + 1); } });
    return () => c.stop();
  }, [target, key, reduce]);
  return <span key={grew} className={cn("inline-block tabular-nums", grew > 0 && "gain-pulse")} aria-label={formatMoney(value, currency)}>{formatMoney((reduce || !Number.isFinite(target) ? target : shown).toFixed(2), currency)}</span>;
}
