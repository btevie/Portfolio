"use client";
import { useEffect } from "react";
import { hapticFromClick } from "@/lib/haptics";

/** One document-level listener: any element with data-haptic="light|medium|heavy|success|warning" gives that feedback when clicked. */
export function HapticsBridge() {
  useEffect(() => {
    const on = (e: MouseEvent) => hapticFromClick(e.target);
    document.addEventListener("click", on);
    return () => document.removeEventListener("click", on);
  }, []);
  return null;
}
