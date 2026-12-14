"use client";
import { motion } from "framer-motion";
import { SPRING } from "@/components/ui";

/** A block that rises into place, one after another by `i`. Reduced motion (system or the setting) keeps only the fade. */
export function Rise({ i = 0, className, children }: { i?: number; className?: string; children: React.ReactNode }) {
  return <motion.div className={className} initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ ...SPRING, delay: i * 0.06 }}>{children}</motion.div>;
}
