"use client";
import { useReducedMotion } from "framer-motion";
import { useSyncExternalStore } from "react";
import { useCalm } from "@/lib/prefs";

const never = () => () => {};

/** True when motion should be skipped: the device asks for it, or Settings > Reduce motion is on. */
export function useStill() {
  const system = useReducedMotion();
  const calm = useCalm();
  // The server cannot know either setting, so the first browser render must match it; the real answer follows at once.
  const hydrated = useSyncExternalStore(never, () => true, () => false);
  return hydrated && (calm || !!system);
}
