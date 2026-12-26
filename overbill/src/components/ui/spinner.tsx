"use client";
import { Loader2 } from "lucide-react";
import { cn } from "@/lib/cn";

/** Spinning ring for work in progress. Always carries a text label for screen readers; the spin stops for reduced motion (see .spin in globals.css). */
export function Spinner({ label = "Loading", className }: { label?: string; className?: string }) {
  return (
    <span role="status" className="inline-flex">
      <Loader2 aria-hidden className={cn("spin size-4", className)} />
      <span className="sr-only">{label}</span>
    </span>
  );
}
