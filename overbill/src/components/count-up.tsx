"use client";
import { useEffect, useRef, useState } from "react";
import { animate, useReducedMotion } from "framer-motion";
import { formatMoney } from "@/lib/audit/money";
import { useCalm } from "@/lib/prefs";
import { cn } from "@/lib/cn";

/** Money that ticks up when first shown and rolls to each new value, with a short accent pulse when it grows. Static when motion is reduced. */
export function CountUpMoney({ value, currency }: { value: string; currency: string }) {
  const system = useReducedMotion();
  const reduce = useCalm() || system;
  const target = Number(value);
  const [shown, setShown] = useState(0);
  const from = useRef(0);
  const previous = useRef<number | null>(null);
  const [grew, setGrew] = useState(0);
  useEffect(() => {
    if (previous.current !== null && target > previous.current) setGrew((n) => n + 1);
    previous.current = target;
    if (reduce || !Number.isFinite(target)) { from.current = target; return; }
    const c = animate(from.current, target, { duration: 0.7, ease: [0.23, 1, 0.32, 1], onUpdate: (v) => { from.current = v; setShown(v); } });
    return () => c.stop();
  }, [target, reduce]);
  return <span key={grew} className={cn("inline-block tabular-nums", grew > 0 && "gain-pulse")} aria-label={formatMoney(value, currency)}>{formatMoney((reduce || !Number.isFinite(target) ? target : shown).toFixed(2), currency)}</span>;
}
