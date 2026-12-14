"use client";
import { useReducedMotion } from "framer-motion";
import { useCalm } from "@/lib/prefs";

/** True when motion should be skipped: the device asks for it, or Settings > Reduce motion is on. */
export function useStill() {
  const system = useReducedMotion();
  return useCalm() || !!system;
}
