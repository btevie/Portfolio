"use client";
import { Rows2, Rows3, Rows4 } from "lucide-react";
import { DENSITIES, setDensity, useDensity } from "@/lib/prefs";

export const DENSITY_OPTIONS = [
  { id: "compact", label: "Compact", desc: "Tighter rows, more on screen." },
  { id: "comfortable", label: "Comfortable", desc: "The standard spacing." },
  { id: "spacious", label: "Spacious", desc: "Extra room around each row." },
] as const;
const ICON = { compact: Rows4, comfortable: Rows3, spacious: Rows2 };

export function DensityToggle() {
  const d = useDensity();
  const next = DENSITIES[(DENSITIES.indexOf(d) + 1) % DENSITIES.length];
  const Icon = ICON[d];
  return (
    <button type="button" aria-label={`Row spacing: ${d}. Switch to ${next}`} title={`Row spacing: ${d}`} onClick={() => setDensity(next)}
      className="grid size-10 shrink-0 cursor-pointer place-items-center rounded-full outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"><Icon className="size-[18px]" aria-hidden /></button>
  );
}
