"use client";
import { useEffect, useRef, useState } from "react";
import { animate, useReducedMotion } from "framer-motion";
import { formatMoney } from "@/lib/audit/money";

/** Money that ticks up to its value when first shown, and again whenever it grows. Static for reduced-motion users. */
export function CountUpMoney({ value, currency }: { value: string; currency: string }) {
  const reduce = useReducedMotion();
  const target = Number(value);
  const [shown, setShown] = useState(0);
  const from = useRef(0);
  useEffect(() => {
    if (reduce || !Number.isFinite(target)) return;
    const c = animate(from.current, target, { duration: 0.9, ease: [0.23, 1, 0.32, 1], onUpdate: (v) => setShown(v), onComplete: () => { from.current = target; } });
    return () => c.stop();
  }, [target, reduce]);
  return <span aria-label={formatMoney(value, currency)}>{formatMoney((reduce || !Number.isFinite(target) ? target : shown).toFixed(2), currency)}</span>;
}
