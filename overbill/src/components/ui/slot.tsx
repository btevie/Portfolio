"use client";
import { AnimatePresence, motion } from "framer-motion";
import type { ReactNode } from "react";
import { useStill } from "@/lib/use-still";

/**
 * Space for something that may appear later (a banner, a notice). When it arrives the space opens smoothly and when it goes the space closes,
 * so nothing under a finger or cursor jumps in one frame. Pass `null` for "nothing to show".
 */
export function Slot({ children }: { children: ReactNode }) {
  const still = useStill();
  return (
    <AnimatePresence initial={false}>
      {children ? (
        <motion.div key="slot" initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }}
          transition={still ? { duration: 0 } : { duration: 0.28, ease: [0.23, 1, 0.32, 1] }} style={{ overflow: "hidden" }}>
          {children}
        </motion.div>
      ) : null}
    </AnimatePresence>
  );
}
